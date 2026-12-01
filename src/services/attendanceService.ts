import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import { getRuntimeConfig, getSupabaseBrowserClient } from '@/src/lib/supabase';
import { isValidEmailFormat, parseTimeToMinutes, sha256Hex } from '@/src/lib/utils';
import {
  DEFAULT_SETTINGS,
  type AttendanceRecord,
  type AttendanceSettings,
  type AttendanceStatus,
  type AuditLog,
  type Employee,
  type EmployeeDirectoryEntry,
  type ServerTimeResponse,
} from '@/src/types/attendance';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'hr.kmlco@gmail.com';

export interface CoordinatesPayload {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface LookupResult {
  found: boolean;
  active: boolean;
  employeeId?: string;
  displayName?: string;
  emailHash?: string;
  todayRecord?: AttendanceRecord | null;
  serverTime?: ServerTimeResponse;
}

function isoToTimestampLike(iso: string | null | undefined): Timestamp | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return Timestamp.fromDate(d);
}

function mapSupabaseEmployee(row: Record<string, unknown>): Employee {
  return {
    id: String(row.id),
    fullName: String(row.full_name || ''),
    email: String(row.email || ''),
    emailHash: '',
    department: String(row.department || 'عام'),
    isActive: Boolean(row.is_active),
    createdAt: isoToTimestampLike(row.created_at as string | null),
    updatedAt: isoToTimestampLike(row.updated_at as string | null),
  };
}

function mapSupabaseAttendance(
  row: Record<string, unknown>,
  employeeName = 'موظف'
): AttendanceRecord {
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    emailHash: '',
    employeeName,
    attendanceDate: String(row.attendance_date),
    checkIn: isoToTimestampLike(row.check_in as string | null),
    checkOut: isoToTimestampLike(row.check_out as string | null),
    checkInLatitude: (row.check_in_latitude as number | null) ?? null,
    checkInLongitude: (row.check_in_longitude as number | null) ?? null,
    checkInAccuracy: (row.check_in_accuracy as number | null) ?? null,
    checkOutLatitude: (row.check_out_latitude as number | null) ?? null,
    checkOutLongitude: (row.check_out_longitude as number | null) ?? null,
    checkOutAccuracy: (row.check_out_accuracy as number | null) ?? null,
    workingMinutes: (row.working_minutes as number | null) ?? null,
    status: (row.status as AttendanceStatus) || 'present',
    correctedByAdmin: Boolean(row.corrected_by_admin),
    correctionNote: (row.correction_note as string | null) ?? null,
    createdAt: isoToTimestampLike(row.created_at as string | null),
    updatedAt: isoToTimestampLike(row.updated_at as string | null),
  };
}

function mapSupabaseAuditLog(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    attendanceId: String(row.attendance_id),
    employeeId: String(row.employee_id),
    employeeName: String(row.employee_name || ''),
    attendanceDate: String(row.attendance_date || ''),
    adminEmail: String(row.admin_email || ''),
    adminUid: String(row.admin_user_id || ''),
    reason: String(row.reason || ''),
    previousValues: (row.previous_values as Record<string, unknown>) || {},
    newValues: (row.new_values as Record<string, unknown>) || {},
    createdAt: isoToTimestampLike(row.created_at as string | null),
  };
}

function mapSupabaseSettings(row: Record<string, unknown>): AttendanceSettings {
  return {
    companyName: String(row.company_name || DEFAULT_SETTINGS.companyName),
    workStartTime: String(row.work_start_time || DEFAULT_SETTINGS.workStartTime),
    workEndTime: String(row.work_end_time || DEFAULT_SETTINGS.workEndTime),
    gracePeriodMinutes: Number(row.grace_period_minutes ?? DEFAULT_SETTINGS.gracePeriodMinutes),
    timezone: String(row.timezone || DEFAULT_SETTINGS.timezone),
    requireLocation: Boolean(row.require_location ?? DEFAULT_SETTINGS.requireLocation),
    maxAccuracyMeters: Number(row.max_accuracy_meters ?? DEFAULT_SETTINGS.maxAccuracyMeters),
  };
}

async function getSupabaseAuthHeader(): Promise<Record<string, string>> {
  const sb = await getSupabaseBrowserClient();
  if (!sb) throw new Error('Supabase client unavailable');
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('انتهت جلسة المسؤول، يرجى تسجيل الدخول مجدداً.');
  return { Authorization: `Bearer ${token}` };
}

export async function fetchServerTime(): Promise<ServerTimeResponse> {
  const res = await fetch('/api/time', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('تعذر جلب التوقيت الرسمي من الخادم.');
  }
  return res.json();
}

async function validateWithServer(payload: {
  email: string;
  action: 'lookup' | 'checkin' | 'checkout';
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
}): Promise<ServerTimeResponse & { emailHash: string }> {
  const res = await fetch('/api/attendance/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'تعذر التحقق من صحة الطلب.');
  }
  return data;
}

export async function fetchSettings(): Promise<AttendanceSettings> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const res = await fetch('/api/supabase/settings', { cache: 'no-store' });
    if (!res.ok) return DEFAULT_SETTINGS;
    return mapSupabaseSettings(await res.json());
  }

  const path = 'attendance_settings/default';
  try {
    const snap = await getDoc(doc(db, 'attendance_settings', 'default'));
    if (!snap.exists()) {
      return DEFAULT_SETTINGS;
    }
    return {
      ...DEFAULT_SETTINGS,
      ...(snap.data() as Partial<AttendanceSettings>),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveSettings(settings: AttendanceSettings): Promise<void> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch('/api/supabase/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(settings),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات.');
    return;
  }

  const path = 'attendance_settings/default';
  try {
    await setDoc(doc(db, 'attendance_settings', 'default'), {
      companyName: settings.companyName.trim().slice(0, 120),
      workStartTime: settings.workStartTime,
      workEndTime: settings.workEndTime,
      gracePeriodMinutes: Math.max(0, Math.min(180, Number(settings.gracePeriodMinutes) || 0)),
      timezone: settings.timezone || 'Africa/Cairo',
      requireLocation: Boolean(settings.requireLocation),
      maxAccuracyMeters: Math.max(10, Math.min(50000, Number(settings.maxAccuracyMeters) || 500)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function lookupEmployeeAttendance(email: string): Promise<LookupResult> {
  if (!isValidEmailFormat(email)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const res = await fetch('/api/supabase/attendance/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر التحقق من البريد الإلكتروني.');
    return {
      found: Boolean(data.found),
      active: Boolean(data.active),
      employeeId: data.employeeId,
      displayName: data.displayName,
      emailHash: data.emailHash,
      todayRecord: data.todayRecord
        ? mapSupabaseAttendance(data.todayRecord, data.displayName)
        : null,
      serverTime: data.serverTime,
    };
  }

  const serverInfo = await validateWithServer({ email, action: 'lookup' });
  const dirPath = `employee_directory/${serverInfo.emailHash}`;

  let dirSnap;
  try {
    dirSnap = await getDoc(doc(db, 'employee_directory', serverInfo.emailHash));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, dirPath);
  }

  if (!dirSnap.exists()) {
    return { found: false, active: false, serverTime: serverInfo };
  }

  const dirData = dirSnap.data() as EmployeeDirectoryEntry;
  if (!dirData.isActive) {
    return {
      found: true,
      active: false,
      displayName: dirData.displayName,
      serverTime: serverInfo,
    };
  }

  const recordId = `${dirData.employeeId}_${serverInfo.dateStr}`;
  const attPath = `attendance/${recordId}`;
  let attSnap;
  try {
    attSnap = await getDoc(doc(db, 'attendance', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, attPath);
  }

  return {
    found: true,
    active: true,
    employeeId: dirData.employeeId,
    displayName: dirData.displayName,
    emailHash: serverInfo.emailHash,
    todayRecord: attSnap.exists() ? ({ id: attSnap.id, ...attSnap.data() } as AttendanceRecord) : null,
    serverTime: serverInfo,
  };
}

export async function submitEmployeeAttendance(params: {
  email: string;
  action: 'checkin' | 'checkout';
  coords: CoordinatesPayload | null;
}): Promise<{ record: AttendanceRecord; serverTime: ServerTimeResponse }> {
  const { email, action, coords } = params;

  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const res = await fetch('/api/supabase/attendance/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        action,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        accuracy: coords?.accuracy ?? null,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر إتمام التسجيل.');
    return {
      record: mapSupabaseAttendance(data.record, data.employeeName),
      serverTime: data.serverTime,
    };
  }

  const settings = await fetchSettings();
  if (settings.requireLocation && !coords) {
    throw new Error('يجب السماح بالوصول إلى الموقع الجغرافي (GPS) لتسجيل الحضور والانصراف.');
  }
  if (
    settings.requireLocation &&
    coords &&
    coords.accuracy > settings.maxAccuracyMeters
  ) {
    throw new Error(
      `دقة تحديد الموقع الحالية (${Math.round(coords.accuracy)} متر) أقل من الحد المطلوب (${settings.maxAccuracyMeters} متر). يرجى تفعيل GPS عالي الدقة والمحاولة مجدداً.`
    );
  }

  const serverInfo = await validateWithServer({
    email,
    action,
    latitude: coords?.latitude ?? null,
    longitude: coords?.longitude ?? null,
    accuracy: coords?.accuracy ?? null,
  });

  const dirPath = `employee_directory/${serverInfo.emailHash}`;
  let dirSnap;
  try {
    dirSnap = await getDoc(doc(db, 'employee_directory', serverInfo.emailHash));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, dirPath);
  }

  if (!dirSnap.exists()) {
    throw new Error('البريد الإلكتروني غير مسجل في قاعدة بيانات الموظفين.');
  }

  const dirData = dirSnap.data() as EmployeeDirectoryEntry;
  if (!dirData.isActive) {
    throw new Error('حساب هذا الموظف غير نشط حالياً. يرجى مراجعة الإدارة.');
  }

  const recordId = `${dirData.employeeId}_${serverInfo.dateStr}`;
  const attRef = doc(db, 'attendance', recordId);
  const attPath = `attendance/${recordId}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(attRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, attPath);
  }

  if (action === 'checkin') {
    if (existingSnap.exists()) {
      throw new Error('تم تسجيل حضورك مسبقاً لهذا اليوم.');
    }

    const startMinutes = parseTimeToMinutes(settings.workStartTime);
    const lateThreshold = startMinutes + (settings.gracePeriodMinutes || 0);
    const status: AttendanceStatus =
      serverInfo.minutesSinceMidnight > lateThreshold ? 'late' : 'present';

    try {
      await setDoc(attRef, {
        employeeId: dirData.employeeId,
        emailHash: serverInfo.emailHash,
        employeeName: dirData.displayName,
        attendanceDate: serverInfo.dateStr,
        checkIn: serverTimestamp(),
        checkOut: null,
        checkInLatitude: coords?.latitude ?? null,
        checkInLongitude: coords?.longitude ?? null,
        checkInAccuracy: coords?.accuracy ?? null,
        checkOutLatitude: null,
        checkOutLongitude: null,
        checkOutAccuracy: null,
        workingMinutes: null,
        status,
        correctedByAdmin: false,
        correctionNote: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, attPath);
    }
  } else {
    if (!existingSnap.exists()) {
      throw new Error('لم يتم تسجيل الحضور اليوم بعد، لا يمكن تسجيل الانصراف قبل الحضور.');
    }
    const existingData = existingSnap.data() as Omit<AttendanceRecord, 'id'>;
    if (existingData.checkOut !== null) {
      throw new Error('تم تسجيل الانصراف مسبقاً لهذا اليوم.');
    }

    const checkInMs = existingData.checkIn ? existingData.checkIn.toMillis() : serverInfo.serverMs;
    const workingMinutes = Math.max(0, Math.min(1440, Math.round((serverInfo.serverMs - checkInMs) / 60000)));

    try {
      await updateDoc(attRef, {
        checkOut: serverTimestamp(),
        checkOutLatitude: coords?.latitude ?? null,
        checkOutLongitude: coords?.longitude ?? null,
        checkOutAccuracy: coords?.accuracy ?? null,
        workingMinutes,
        status: 'completed',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, attPath);
    }
  }

  let updatedSnap;
  try {
    updatedSnap = await getDoc(attRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, attPath);
  }

  return {
    record: { id: updatedSnap.id, ...(updatedSnap.data() as Omit<AttendanceRecord, 'id'>) },
    serverTime: serverInfo,
  };
}

export async function verifyAdminAccess(uid: string, email: string | null): Promise<boolean> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    try {
      const headers = await getSupabaseAuthHeader();
      const res = await fetch('/api/supabase/admin/verify', { headers });
      return res.ok;
    } catch {
      return false;
    }
  }

  if (email && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function bootstrapAdminAndSettings(uid: string, email: string): Promise<void> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') return;

  try {
    const settingsRef = doc(db, 'attendance_settings', 'default');
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        ...DEFAULT_SETTINGS,
        updatedAt: serverTimestamp(),
      });
    }

    if (email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          email: email.toLowerCase(),
          role: 'super_admin',
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    console.warn('Non-fatal bootstrap check:', error);
  }
}

export async function fetchSupabaseAdminDashboard(): Promise<{
  employees: Employee[];
  attendance: AttendanceRecord[];
  auditLogs: AuditLog[];
  settings: AttendanceSettings;
  todayStr: string;
}> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch('/api/supabase/admin/dashboard', { headers, cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'تعذر تحميل بيانات لوحة التحكم.');

  const employees = (data.employees || []).map(mapSupabaseEmployee);
  const empNameMap = new Map<string, string>();
  for (const e of employees) empNameMap.set(e.id, e.fullName);

  const attendance = (data.attendance || []).map((row: Record<string, unknown>) =>
    mapSupabaseAttendance(row, empNameMap.get(String(row.employee_id)) || 'موظف')
  );
  const auditLogs = (data.auditLogs || []).map(mapSupabaseAuditLog);
  const settings = data.settings ? mapSupabaseSettings(data.settings) : DEFAULT_SETTINGS;

  return {
    employees,
    attendance,
    auditLogs,
    settings,
    todayStr: data.serverTime?.dateStr || '',
  };
}

export function subscribeEmployees(
  onData: (employees: Employee[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'employees';
  const q = query(collection(db, 'employees'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Employee, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeAttendance(
  onData: (records: AttendanceRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'attendance';
  const q = query(collection(db, 'attendance'), orderBy('attendanceDate', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AttendanceRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeAuditLogs(
  onData: (logs: AuditLog[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'audit_logs';
  const q = query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AuditLog, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createEmployee(input: {
  fullName: string;
  email: string;
  department: string;
  isActive: boolean;
}): Promise<void> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch('/api/supabase/admin/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر إضافة الموظف.');
    return;
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new Error('صيغة البريد الإلكتروني غير صحيحة.');
  }

  const emailHash = await sha256Hex(normalizedEmail);
  const existingDir = await getDoc(doc(db, 'employee_directory', emailHash));
  if (existingDir.exists()) {
    throw new Error('هذا البريد الإلكتروني مسجل لموظف آخر بالفعل.');
  }

  const employeeId = crypto.randomUUID().replace(/-/g, '');
  const batch = writeBatch(db);

  batch.set(doc(db, 'employees', employeeId), {
    fullName: input.fullName.trim().slice(0, 120),
    email: normalizedEmail,
    emailHash,
    department: input.department.trim().slice(0, 100) || 'عام',
    isActive: Boolean(input.isActive),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'employee_directory', emailHash), {
    employeeId,
    displayName: input.fullName.trim().slice(0, 120),
    isActive: Boolean(input.isActive),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `employees/${employeeId}`);
  }
}

export async function updateEmployee(
  employee: Employee,
  updates: {
    fullName: string;
    email: string;
    department: string;
    isActive: boolean;
  }
): Promise<void> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch(`/api/supabase/admin/employees/${employee.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر تحديث بيانات الموظف.');
    return;
  }

  const normalizedEmail = updates.email.trim().toLowerCase();
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new Error('صيغة البريد الإلكتروني غير صحيحة.');
  }

  const newHash = await sha256Hex(normalizedEmail);
  const batch = writeBatch(db);

  if (newHash !== employee.emailHash) {
    const conflictSnap = await getDoc(doc(db, 'employee_directory', newHash));
    if (conflictSnap.exists()) {
      throw new Error('البريد الإلكتروني الجديد مستخدم بالفعل لموظف آخر.');
    }
    batch.delete(doc(db, 'employee_directory', employee.emailHash));
  }

  batch.update(doc(db, 'employees', employee.id), {
    fullName: updates.fullName.trim().slice(0, 120),
    email: normalizedEmail,
    emailHash: newHash,
    department: updates.department.trim().slice(0, 100) || 'عام',
    isActive: Boolean(updates.isActive),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'employee_directory', newHash), {
    employeeId: employee.id,
    displayName: updates.fullName.trim().slice(0, 120),
    isActive: Boolean(updates.isActive),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employees/${employee.id}`);
  }
}

export async function toggleEmployeeActive(employee: Employee, isActive: boolean): Promise<void> {
  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch(`/api/supabase/admin/employees/${employee.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ isActive }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر تغيير حالة الموظف.');
    return;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'employees', employee.id), {
    isActive,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'employee_directory', employee.emailHash), {
    isActive,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employees/${employee.id}`);
  }
}

export async function correctAttendanceRecord(params: {
  record: AttendanceRecord;
  checkInDate: Date;
  checkOutDate: Date | null;
  status: AttendanceStatus;
  reason: string;
  adminEmail: string;
  adminUid: string;
}): Promise<void> {
  const { record, checkInDate, checkOutDate, status, reason, adminEmail, adminUid } = params;

  const cfg = await getRuntimeConfig();
  if (cfg.provider === 'supabase') {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch(`/api/supabase/admin/attendance/${record.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        checkInIso: checkInDate.toISOString(),
        checkOutIso: checkOutDate ? checkOutDate.toISOString() : null,
        status,
        reason,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر حفظ التعديل.');
    return;
  }

  if (!reason || reason.trim().length < 3) {
    throw new Error('يرجى كتابة سبب التعديل لحفظه في سجل التدقيق.');
  }
  if (checkOutDate && checkOutDate.getTime() < checkInDate.getTime()) {
    throw new Error('لا يمكن أن يكون وقت الانصراف قبل وقت الحضور.');
  }

  const workingMinutes = checkOutDate
    ? Math.max(0, Math.min(1440, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000)))
    : null;

  const batch = writeBatch(db);
  const attRef = doc(db, 'attendance', record.id);
  const logId = crypto.randomUUID().replace(/-/g, '');
  const logRef = doc(db, 'audit_logs', logId);

  batch.update(attRef, {
    checkIn: Timestamp.fromDate(checkInDate),
    checkOut: checkOutDate ? Timestamp.fromDate(checkOutDate) : null,
    workingMinutes,
    status,
    correctedByAdmin: true,
    correctionNote: reason.trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  });

  batch.set(logRef, {
    attendanceId: record.id,
    employeeId: record.employeeId,
    employeeName: record.employeeName,
    attendanceDate: record.attendanceDate,
    adminEmail,
    adminUid,
    reason: reason.trim().slice(0, 500),
    previousValues: {
      checkIn: record.checkIn ? record.checkIn.toDate().toISOString() : null,
      checkOut: record.checkOut ? record.checkOut.toDate().toISOString() : null,
      status: record.status,
      workingMinutes: record.workingMinutes,
    },
    newValues: {
      checkIn: checkInDate.toISOString(),
      checkOut: checkOutDate ? checkOutDate.toISOString() : null,
      status,
      workingMinutes,
    },
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attendance/${record.id}`);
  }
}
