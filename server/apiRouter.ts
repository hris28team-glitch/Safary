import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const TIMEZONE = 'Africa/Cairo';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'hr.kmlco@gmail.com';
const SERVER_HMAC_SECRET =
  process.env.ATTENDANCE_HMAC_SECRET || crypto.randomBytes(32).toString('hex');

interface RateBucket {
  timestamps: number[];
  lastSubmitAt: number;
}

const ipRateStore = new Map<string, RateBucket>();
const emailRateStore = new Map<string, RateBucket>();

const cleanupInterval = setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, bucket] of ipRateStore.entries()) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0 && bucket.lastSubmitAt < cutoff) {
      ipRateStore.delete(key);
    }
  }
  for (const [key, bucket] of emailRateStore.entries()) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0 && bucket.lastSubmitAt < cutoff) {
      emailRateStore.delete(key);
    }
  }
}, 60_000);
if (typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

export function normalizeSupabaseUrl(raw?: string): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  if (!/^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function getSupabaseConfig() {
  const candidates = [
    process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  ];
  const url = candidates.map(normalizeSupabaseUrl).find((u) => u.length > 0) || '';
  const publishableKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const secretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  return {
    url,
    publishableKey,
    secretKey,
    enabled: Boolean(url && secretKey),
  };
}

let cachedSupabaseAdmin: SupabaseClient | null = null;
let cachedSupabaseKeySignature = '';

export function getSupabaseAdmin(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) return null;
  const sig = `${cfg.url}|${cfg.secretKey}`;
  if (!cachedSupabaseAdmin || cachedSupabaseKeySignature !== sig) {
    cachedSupabaseAdmin = createClient(cfg.url, cfg.secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedSupabaseKeySignature = sig;
  }
  return cachedSupabaseAdmin;
}

export async function checkSupabaseTablesReady(
  sb: SupabaseClient
): Promise<{ ready: boolean; error?: string }> {
  const { error } = await sb.from('attendance_settings').select('id').limit(1);
  if (!error) return { ready: true };
  return { ready: false, error: `${error.code || 'ERR'}: ${error.message}` };
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getCairoDateParts(now: Date): {
  dateStr: string;
  timeStr: string;
  minutesSinceMidnight: number;
  arabicDate: string;
  arabicTime: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute);
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  const arabicDate = new Intl.DateTimeFormat('ar-EG', {
    timeZone: TIMEZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const arabicTime = new Intl.DateTimeFormat('ar-EG', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);

  return {
    dateStr,
    timeStr,
    minutesSinceMidnight: hour * 60 + minute,
    arabicDate,
    arabicTime,
  };
}

function isValidEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 540;
  return h * 60 + m;
}

function validateCoordinates(
  latitude: unknown,
  longitude: unknown,
  accuracy: unknown
): { valid: boolean; reason?: string } {
  if (latitude === null || latitude === undefined) {
    return { valid: true };
  }
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    typeof accuracy !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(accuracy)
  ) {
    return { valid: false, reason: 'إحداثيات الموقع الجغرافي غير صالحة.' };
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { valid: false, reason: 'إحداثيات خطوط الطول أو العرض خارج النطاق الصحيح.' };
  }
  if (accuracy < 0 || accuracy > 50000) {
    return { valid: false, reason: 'قيمة دقة الموقع الجغرافي غير مقبولة.' };
  }
  return { valid: true };
}

function checkRateLimit(
  ip: string,
  emailHash: string,
  isSubmission: boolean
): { allowed: boolean; error?: string } {
  const nowMs = Date.now();
  const ipBucket = ipRateStore.get(ip) ?? { timestamps: [], lastSubmitAt: 0 };
  ipBucket.timestamps = ipBucket.timestamps.filter((t) => nowMs - t < 60_000);
  if (ipBucket.timestamps.length >= 25) {
    return {
      allowed: false,
      error: 'تم تجاوز الحد المسموح من المحاولات. يرجى الانتظار دقيقة ثم المحاولة مجدداً.',
    };
  }
  ipBucket.timestamps.push(nowMs);
  ipRateStore.set(ip, ipBucket);

  const emailBucket = emailRateStore.get(emailHash) ?? { timestamps: [], lastSubmitAt: 0 };
  emailBucket.timestamps = emailBucket.timestamps.filter((t) => nowMs - t < 60_000);

  if (isSubmission) {
    if (nowMs - emailBucket.lastSubmitAt < 4_000) {
      return {
        allowed: false,
        error: 'تم إرسال طلب مكرر خلال ثوانٍ. يرجى الانتظار قليلاً.',
      };
    }
    if (emailBucket.timestamps.length >= 10) {
      return {
        allowed: false,
        error: 'محاولات متكررة كثيرة لهذا البريد الإلكتروني. يرجى المحاولة بعد دقيقة.',
      };
    }
    emailBucket.lastSubmitAt = nowMs;
  }

  emailBucket.timestamps.push(nowMs);
  emailRateStore.set(emailHash, emailBucket);
  return { allowed: true };
}

interface SupabaseAdminRequest extends Request {
  adminUser?: User;
}

async function requireSupabaseAdmin(
  req: SupabaseAdminRequest,
  res: Response,
  next: NextFunction
) {
  const sb = getSupabaseAdmin();
  if (!sb) {
    return res.status(503).json({ error: 'Supabase backend is not configured.' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'غير مصرح: مفقود رمز الجلسة.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user || !data.user.email) {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة أو الرمز غير صالح.' });
  }

  const isConfirmed = Boolean(
    data.user.email_confirmed_at ||
      (data.user as { confirmed_at?: string | null }).confirmed_at
  );
  if (!isConfirmed) {
    return res.status(403).json({ error: 'يرجى تأكيد البريد الإلكتروني لحساب الإدارة أولاً.' });
  }

  const userEmail = data.user.email.trim().toLowerCase();
  let isAdmin = userEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  if (!isAdmin) {
    const { data: byUid } = await sb
      .from('admins')
      .select('id')
      .eq('auth_user_id', data.user.id)
      .maybeSingle();

    if (byUid) {
      isAdmin = true;
    } else {
      const { data: byEmail } = await sb
        .from('admins')
        .select('id')
        .ilike('email', userEmail)
        .maybeSingle();
      isAdmin = Boolean(byEmail);
    }
  }

  if (!isAdmin) {
    return res.status(403).json({ error: 'هذا الحساب غير مصرح له بصلاحيات الإدارة.' });
  }

  req.adminUser = data.user;
  return next();
}

export interface HealthDiagnosticsProvider {
  getExtraHealth?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export function createApiApp(options?: HealthDiagnosticsProvider): Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', async (_req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    const sb = getSupabaseAdmin();
    const tableCheck = sb ? await checkSupabaseTablesReady(sb) : { ready: false };
    const extra = options?.getExtraHealth ? await options.getExtraHealth() : {};
    res.json({
      ok: true,
      timezone: TIMEZONE,
      provider: cfg.enabled ? 'supabase' : 'firebase',
      tablesReady: tableCheck.ready,
      tablesError: tableCheck.ready ? undefined : tableCheck.error,
      ...extra,
    });
  });

  // Public runtime backend mode & non-secret client config
  app.get('/api/config', (_req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    if (cfg.enabled && cfg.publishableKey) {
      return res.json({
        provider: 'supabase',
        supabaseUrl: cfg.url,
        supabasePublishableKey: cfg.publishableKey,
      });
    }
    return res.json({
      provider: 'firebase',
    });
  });

  app.get('/api/time', (_req: Request, res: Response) => {
    const now = new Date();
    const cairo = getCairoDateParts(now);
    res.json({
      serverIso: now.toISOString(),
      serverMs: now.getTime(),
      timezone: TIMEZONE,
      ...cairo,
    });
  });

  // Legacy/Firebase pre-validation endpoint (rate limit + server clock + coords)
  app.post('/api/attendance/validate', (req: Request, res: Response) => {
    const nowMs = Date.now();
    const ip = getClientIp(req);
    const { email, action, latitude, longitude, accuracy } = req.body ?? {};

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    }
    if (action !== 'lookup' && action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'نوع العملية غير مدعوم.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex');

    const rate = checkRateLimit(ip, emailHash, action === 'checkin' || action === 'checkout');
    if (!rate.allowed) {
      return res.status(429).json({ error: rate.error });
    }

    if (action === 'checkin' || action === 'checkout') {
      const coordCheck = validateCoordinates(latitude, longitude, accuracy);
      if (!coordCheck.valid) {
        return res.status(400).json({ error: coordCheck.reason });
      }
    }

    const now = new Date(nowMs);
    const cairo = getCairoDateParts(now);
    const signature = crypto
      .createHmac('sha256', SERVER_HMAC_SECRET)
      .update(`${emailHash}:${cairo.dateStr}:${action}:${nowMs}`)
      .digest('hex');

    return res.json({
      ok: true,
      emailHash,
      serverIso: now.toISOString(),
      serverMs: nowMs,
      timezone: TIMEZONE,
      ...cairo,
      signature,
    });
  });

  // --------------------------------------------------------------------------
  // Supabase Server-Side Endpoints (Never exposes secret key or employee PII)
  // --------------------------------------------------------------------------

  app.get('/api/supabase/settings', async (_req: Request, res: Response) => {
    const sb = getSupabaseAdmin();
    if (!sb) return res.status(503).json({ error: 'Supabase not configured' });

    const { data, error } = await sb
      .from('attendance_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (error) {
      return res.status(500).json({ error: 'تعذر قراءة إعدادات الحضور.' });
    }

    return res.json(
      data || {
        company_name: 'شركة سفاري لحلول الاعمال',
        work_start_time: '09:00',
        work_end_time: '17:00',
        grace_period_minutes: 15,
        timezone: TIMEZONE,
        require_location: true,
        max_accuracy_meters: 500,
      }
    );
  });

  app.post('/api/supabase/attendance/lookup', async (req: Request, res: Response) => {
    const sb = getSupabaseAdmin();
    if (!sb) return res.status(503).json({ error: 'Supabase not configured' });

    const { email } = req.body ?? {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex');
    const rate = checkRateLimit(getClientIp(req), emailHash, false);
    if (!rate.allowed) {
      return res.status(429).json({ error: rate.error });
    }

    const now = new Date();
    const cairo = getCairoDateParts(now);

    const { data: emp, error: empErr } = await sb
      .from('employees')
      .select('id, full_name, is_active')
      .ilike('email', normalizedEmail)
      .maybeSingle();

    if (empErr) {
      return res.status(500).json({ error: 'تعذر التحقق من قاعدة البيانات.' });
    }
    if (!emp) {
      return res.json({
        found: false,
        active: false,
        serverTime: {
          serverIso: now.toISOString(),
          serverMs: now.getTime(),
          timezone: TIMEZONE,
          ...cairo,
        },
      });
    }
    if (!emp.is_active) {
      return res.json({
        found: true,
        active: false,
        displayName: emp.full_name,
        serverTime: {
          serverIso: now.toISOString(),
          serverMs: now.getTime(),
          timezone: TIMEZONE,
          ...cairo,
        },
      });
    }

    const { data: att } = await sb
      .from('attendance')
      .select('*')
      .eq('employee_id', emp.id)
      .eq('attendance_date', cairo.dateStr)
      .maybeSingle();

    return res.json({
      found: true,
      active: true,
      employeeId: emp.id,
      displayName: emp.full_name,
      emailHash,
      todayRecord: att || null,
      serverTime: {
        serverIso: now.toISOString(),
        serverMs: now.getTime(),
        timezone: TIMEZONE,
        ...cairo,
      },
    });
  });

  app.post('/api/supabase/attendance/submit', async (req: Request, res: Response) => {
    const sb = getSupabaseAdmin();
    if (!sb) return res.status(503).json({ error: 'Supabase not configured' });

    const { email, action, latitude, longitude, accuracy } = req.body ?? {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    }
    if (action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'نوع العملية غير صحيح.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex');
    const rate = checkRateLimit(getClientIp(req), emailHash, true);
    if (!rate.allowed) {
      return res.status(429).json({ error: rate.error });
    }

    const coordCheck = validateCoordinates(latitude, longitude, accuracy);
    if (!coordCheck.valid) {
      return res.status(400).json({ error: coordCheck.reason });
    }

    const { data: settingsData } = await sb
      .from('attendance_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    const requireLocation = settingsData?.require_location ?? true;
    const maxAccuracy = settingsData?.max_accuracy_meters ?? 500;
    const workStartTime = settingsData?.work_start_time ?? '09:00';
    const graceMinutes = settingsData?.grace_period_minutes ?? 15;

    if (requireLocation && (latitude === null || latitude === undefined)) {
      return res.status(400).json({
        error: 'يجب السماح بالوصول إلى الموقع الجغرافي (GPS) لتسجيل الحضور والانصراف.',
      });
    }
    if (requireLocation && typeof accuracy === 'number' && accuracy > maxAccuracy) {
      return res.status(400).json({
        error: `دقة تحديد الموقع الحالية (${Math.round(accuracy)} متر) أقل من الحد المطلوب (${maxAccuracy} متر).`,
      });
    }

    const { data: emp, error: empErr } = await sb
      .from('employees')
      .select('id, full_name, is_active')
      .ilike('email', normalizedEmail)
      .maybeSingle();

    if (empErr || !emp) {
      return res.status(404).json({ error: 'البريد الإلكتروني غير مسجل في قاعدة بيانات الموظفين.' });
    }
    if (!emp.is_active) {
      return res.status(403).json({ error: 'حساب هذا الموظف غير نشط حالياً.' });
    }

    const now = new Date();
    const cairo = getCairoDateParts(now);

    const { data: existing } = await sb
      .from('attendance')
      .select('*')
      .eq('employee_id', emp.id)
      .eq('attendance_date', cairo.dateStr)
      .maybeSingle();

    if (action === 'checkin') {
      if (existing) {
        return res.status(409).json({ error: 'تم تسجيل حضورك مسبقاً لهذا اليوم.' });
      }
      const lateThreshold = parseTimeToMinutes(workStartTime) + Number(graceMinutes || 0);
      const status = cairo.minutesSinceMidnight > lateThreshold ? 'late' : 'present';

      const { data: created, error: insertErr } = await sb
        .from('attendance')
        .insert({
          employee_id: emp.id,
          attendance_date: cairo.dateStr,
          check_in: now.toISOString(),
          check_in_latitude: latitude ?? null,
          check_in_longitude: longitude ?? null,
          check_in_accuracy: accuracy ?? null,
          status,
        })
        .select('*')
        .single();

      if (insertErr) {
        return res.status(500).json({ error: 'تعذر حفظ سجل الحضور.' });
      }

      return res.json({
        record: created,
        employeeName: emp.full_name,
        serverTime: {
          serverIso: now.toISOString(),
          serverMs: now.getTime(),
          timezone: TIMEZONE,
          ...cairo,
        },
      });
    } else {
      if (!existing) {
        return res.status(400).json({ error: 'لم يتم تسجيل الحضور اليوم بعد.' });
      }
      if (existing.check_out) {
        return res.status(409).json({ error: 'تم تسجيل الانصراف مسبقاً لهذا اليوم.' });
      }

      const checkInMs = new Date(existing.check_in).getTime();
      const workingMinutes = Math.max(
        0,
        Math.min(1440, Math.round((now.getTime() - checkInMs) / 60000))
      );

      const { data: updated, error: updateErr } = await sb
        .from('attendance')
        .update({
          check_out: now.toISOString(),
          check_out_latitude: latitude ?? null,
          check_out_longitude: longitude ?? null,
          check_out_accuracy: accuracy ?? null,
          working_minutes: workingMinutes,
          status: 'completed',
        })
        .eq('id', existing.id)
        .select('*')
        .single();

      if (updateErr) {
        return res.status(500).json({ error: 'تعذر حفظ سجل الانصراف.' });
      }

      return res.json({
        record: updated,
        employeeName: emp.full_name,
        serverTime: {
          serverIso: now.toISOString(),
          serverMs: now.getTime(),
          timezone: TIMEZONE,
          ...cairo,
        },
      });
    }
  });

  app.get(
    '/api/supabase/admin/verify',
    requireSupabaseAdmin,
    (req: SupabaseAdminRequest, res: Response) => {
      res.json({ ok: true, email: req.adminUser?.email, uid: req.adminUser?.id });
    }
  );

  app.get(
    '/api/supabase/admin/dashboard',
    requireSupabaseAdmin,
    async (_req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const [empRes, attRes, logRes, setRes] = await Promise.all([
        sb.from('employees').select('*').order('created_at', { ascending: false }),
        sb.from('attendance').select('*').order('attendance_date', { ascending: false }),
        sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('attendance_settings').select('*').eq('id', 'default').maybeSingle(),
      ]);

      if (empRes.error || attRes.error || logRes.error) {
        return res.status(500).json({ error: 'تعذر جلب بيانات لوحة التحكم من Supabase.' });
      }

      return res.json({
        employees: empRes.data || [],
        attendance: attRes.data || [],
        auditLogs: logRes.data || [],
        settings: setRes.data || null,
        serverTime: getCairoDateParts(new Date()),
      });
    }
  );

  app.post(
    '/api/supabase/admin/employees',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { fullName, email, department, isActive } = req.body ?? {};
      if (!isValidEmail(email) || typeof fullName !== 'string' || fullName.trim().length < 2) {
        return res.status(400).json({ error: 'البيانات المدخلة للموظف غير صالحة.' });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const { data, error } = await sb
        .from('employees')
        .insert({
          full_name: fullName.trim().slice(0, 120),
          email: normalizedEmail,
          department:
            typeof department === 'string' && department.trim()
              ? department.trim().slice(0, 100)
              : 'عام',
          is_active: Boolean(isActive ?? true),
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل لموظف آخر بالفعل.' });
        }
        return res.status(500).json({ error: 'تعذر إضافة الموظف.' });
      }
      return res.json(data);
    }
  );

  app.patch(
    '/api/supabase/admin/employees/:id',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { id } = req.params;
      const { fullName, email, department, isActive } = req.body ?? {};

      const updates: Record<string, unknown> = {};
      if (typeof fullName === 'string' && fullName.trim().length >= 2) {
        updates.full_name = fullName.trim().slice(0, 120);
      }
      if (typeof email === 'string') {
        if (!isValidEmail(email)) {
          return res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
        }
        updates.email = email.trim().toLowerCase();
      }
      if (typeof department === 'string' && department.trim()) {
        updates.department = department.trim().slice(0, 100);
      }
      if (typeof isActive === 'boolean') {
        updates.is_active = isActive;
      }

      const { data, error } = await sb
        .from('employees')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'البريد الإلكتروني الجديد مستخدم لموظف آخر.' });
        }
        return res.status(500).json({ error: 'تعذر تحديث بيانات الموظف.' });
      }
      return res.json(data);
    }
  );

  app.patch(
    '/api/supabase/admin/attendance/:id',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { id } = req.params;
      const { checkInIso, checkOutIso, status, reason } = req.body ?? {};

      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return res.status(400).json({ error: 'يرجى كتابة سبب التعديل لحفظه في سجل التدقيق.' });
      }
      if (!['present', 'late', 'completed'].includes(status)) {
        return res.status(400).json({ error: 'حالة السجل غير صالحة.' });
      }

      const { data: existing, error: fetchErr } = await sb
        .from('attendance')
        .select('*, employees(full_name)')
        .eq('id', id)
        .single();

      if (fetchErr || !existing) {
        return res.status(404).json({ error: 'سجل الحضور غير موجود.' });
      }

      const checkInDate = new Date(checkInIso);
      const checkOutDate = checkOutIso ? new Date(checkOutIso) : null;
      if (Number.isNaN(checkInDate.getTime())) {
        return res.status(400).json({ error: 'وقت الحضور غير صالح.' });
      }
      if (checkOutDate && (Number.isNaN(checkOutDate.getTime()) || checkOutDate < checkInDate)) {
        return res.status(400).json({ error: 'لا يمكن أن يكون وقت الانصراف قبل وقت الحضور.' });
      }

      const workingMinutes = checkOutDate
        ? Math.max(0, Math.min(1440, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000)))
        : null;

      const { data: updated, error: updErr } = await sb
        .from('attendance')
        .update({
          check_in: checkInDate.toISOString(),
          check_out: checkOutDate ? checkOutDate.toISOString() : null,
          working_minutes: workingMinutes,
          status,
          corrected_by_admin: true,
          correction_note: reason.trim().slice(0, 500),
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr) {
        return res.status(500).json({ error: 'تعذر تحديث سجل الحضور.' });
      }

      const empName =
        (existing.employees as { full_name?: string } | null)?.full_name || 'موظف';

      await sb.from('audit_logs').insert({
        attendance_id: id,
        employee_id: existing.employee_id,
        employee_name: empName,
        attendance_date: existing.attendance_date,
        admin_email: req.adminUser?.email || '',
        admin_user_id: req.adminUser?.id || null,
        reason: reason.trim().slice(0, 500),
        previous_values: {
          check_in: existing.check_in,
          check_out: existing.check_out,
          status: existing.status,
          working_minutes: existing.working_minutes,
        },
        new_values: {
          check_in: updated.check_in,
          check_out: updated.check_out,
          status: updated.status,
          working_minutes: updated.working_minutes,
        },
      });

      return res.json(updated);
    }
  );

  app.put(
    '/api/supabase/admin/settings',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const body = req.body ?? {};
      const { data, error } = await sb
        .from('attendance_settings')
        .upsert({
          id: 'default',
          company_name: String(body.companyName || 'شركة سفاري لحلول الاعمال').trim().slice(0, 120),
          work_start_time: String(body.workStartTime || '09:00'),
          work_end_time: String(body.workEndTime || '17:00'),
          grace_period_minutes: Math.max(0, Math.min(180, Number(body.gracePeriodMinutes) || 0)),
          timezone: String(body.timezone || TIMEZONE),
          require_location: Boolean(body.requireLocation),
          max_accuracy_meters: Math.max(10, Math.min(50000, Number(body.maxAccuracyMeters) || 500)),
        })
        .select('*')
        .single();

      if (error) {
        return res.status(500).json({ error: 'تعذر حفظ الإعدادات في Supabase.' });
      }
      return res.json(data);
    }
  );

  return app;
}
