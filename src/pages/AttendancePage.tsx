import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { CompanyLogo } from '@/src/components/CompanyLogo';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import {
  fetchServerTime,
  fetchSettings,
  lookupEmployeeAttendance,
  submitEmployeeAttendance,
  type CoordinatesPayload,
  type LookupResult,
} from '@/src/services/attendanceService';
import {
  formatCairoTime,
  formatDurationMinutes,
  isValidEmailFormat,
} from '@/src/lib/utils';
import {
  DEFAULT_SETTINGS,
  type AttendanceRecord,
  type AttendanceSettings,
  type ServerTimeResponse,
} from '@/src/types/attendance';

interface AttendancePageProps {
  onNavigate: (path: string) => void;
}

type SubmissionBanner = {
  action: 'checkin' | 'checkout';
  record: AttendanceRecord;
  serverTime: ServerTimeResponse;
  accuracy: number | null;
};

function requestBrowserLocation(): Promise<CoordinatesPayload> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new Error('المتصفح الحالي لا يدعم خدمة تحديد الموقع الجغرافي (GPS).'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          !Number.isFinite(accuracy)
        ) {
          reject(new Error('تعذر قراءة إحداثيات الموقع الجغرافي بشكل صحيح.'));
          return;
        }
        resolve({ latitude, longitude, accuracy });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'تم رفض إذن الوصول إلى الموقع الجغرافي. يرجى تفعيل الموقع (GPS) من إعدادات المتصفح والمحاولة مرة أخرى.'
            )
          );
          return;
        }
        if (err.code === err.POSITION_UNAVAILABLE) {
          reject(
            new Error(
              'تعذر تحديد موقعك الجغرافي حالياً. يرجى التأكد من تفعيل خدمة الموقع (GPS) على جهازك.'
            )
          );
          return;
        }
        if (err.code === err.TIMEOUT) {
          reject(new Error('انتهت مهلة تحديد الموقع الجغرافي. يرجى المحاولة مرة أخرى.'));
          return;
        }
        reject(new Error('حدث خطأ أثناء الحصول على الموقع الجغرافي.'));
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  });
}

export const AttendancePage: React.FC<AttendancePageProps> = ({ onNavigate }) => {
  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  const [serverTime, setServerTime] = useState<ServerTimeResponse | null>(null);
  const [email, setEmail] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [checkingLookup, setCheckingLookup] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<SubmissionBanner | null>(null);

  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      try {
        const [timeRes, settingsRes] = await Promise.all([
          fetchServerTime(),
          fetchSettings().catch(() => DEFAULT_SETTINGS),
        ]);
        if (!active) return;
        setServerTime(timeRes);
        setSettings(settingsRes);
      } catch {
        // Fallback only for initial clock display until action validates against server
      }
    };
    void loadInitial();

    const interval = setInterval(() => {
      void fetchServerTime()
        .then((t) => {
          if (active) setServerTime(t);
        })
        .catch(() => {});
    }, 30_000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setConfirmed(null);

    const trimmed = email.trim().toLowerCase();
    if (!isValidEmailFormat(trimmed)) {
      setErrorMsg('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }

    setCheckingLookup(true);
    try {
      const result = await lookupEmployeeAttendance(trimmed);
      if (result.serverTime) setServerTime(result.serverTime);

      if (!result.found) {
        setLookup(null);
        setErrorMsg('البريد الإلكتروني غير مسجل في النظام. يرجى مراجعة إدارة الموارد البشرية.');
        return;
      }
      if (!result.active) {
        setLookup(null);
        setErrorMsg('حساب هذا الموظف غير نشط حالياً. يرجى التواصل مع الإدارة.');
        return;
      }
      setLookup(result);
    } catch (err) {
      setLookup(null);
      setErrorMsg(err instanceof Error ? err.message : 'تعذر التحقق من البريد الإلكتروني.');
    } finally {
      setCheckingLookup(false);
    }
  };

  const handleAttendanceSubmit = async (action: 'checkin' | 'checkout') => {
    if (!lookup || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      let coords: CoordinatesPayload | null = null;
      if (settings.requireLocation) {
        setStatusMessage('جاري تحديد موقعك الجغرافي (GPS)...');
        coords = await requestBrowserLocation();
      } else {
        // Attempt optional location only if permitted? Better to respect setting cleanly
        coords = null;
      }

      setStatusMessage(
        action === 'checkin' ? 'جاري تسجيل الحضور...' : 'جاري تسجيل الانصراف...'
      );

      const res = await submitEmployeeAttendance({
        email: email.trim().toLowerCase(),
        action,
        coords,
      });

      setServerTime(res.serverTime);
      setLookup((prev) => (prev ? { ...prev, todayRecord: res.record } : prev));
      setConfirmed({
        action,
        record: res.record,
        serverTime: res.serverTime,
        accuracy: coords ? Math.round(coords.accuracy) : null,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إتمام التسجيل. يرجى المحاولة مرة أخرى.');
    } finally {
      setStatusMessage(null);
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setEmail('');
    setLookup(null);
    setErrorMsg(null);
    setConfirmed(null);
    setStatusMessage(null);
  };

  const todayRecord = lookup?.todayRecord ?? null;
  const hasCheckedIn = Boolean(todayRecord?.checkIn);
  const hasCheckedOut = Boolean(todayRecord?.checkOut);

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 flex flex-col">
      {/* Subtle Corporate Header */}
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <CompanyLogo companyName={settings.companyName} size="sm" />
          <div className="text-left text-xs text-slate-500">
            <span className="font-mono-tabular">
              {serverTime ? serverTime.arabicTime : 'توقيت القاهرة'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Centered Attendance Workspace */}
      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md space-y-6">
          {/* Welcome & Authoritative Server Date */}
          <div className="text-center space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0F2744] leading-snug">
              أهلاً بك، سجل حضورك الآن
            </h1>
            <p className="text-sm sm:text-base text-slate-600 font-medium">
              {serverTime ? serverTime.arabicDate : 'جاري تحميل التاريخ الرسمي...'}
            </p>
          </div>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="p-6 sm:p-8 space-y-6">
              {/* Step 1: Email Input Form */}
              {!lookup && (
                <form onSubmit={handleLookup} className="space-y-5" noValidate>
                  <div className="space-y-2.5">
                    <Label htmlFor="employee-email" className="text-base text-slate-800 block">
                      البريد الإلكتروني الوظيفي
                    </Label>
                    <Input
                      id="employee-email"
                      type="email"
                      dir="ltr"
                      autoComplete="email"
                      inputMode="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="أدخل البريد الإلكتروني الخاص بك"
                      className="h-14 text-base text-center sm:text-left placeholder:text-right placeholder:text-slate-400 border-slate-300"
                      disabled={checkingLookup}
                      required
                    />
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800"
                    >
                      <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <Button
                    type="submit"
                    size="xl"
                    className="w-full h-14 text-base sm:text-lg"
                    disabled={checkingLookup || !email.trim()}
                  >
                    {checkingLookup ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        جاري التحقق...
                      </>
                    ) : (
                      'تسجيل الحضور / الانصراف'
                    )}
                  </Button>

                  <div className="flex items-center justify-center gap-2 text-xs text-slate-500 pt-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>
                      {settings.requireLocation
                        ? 'يتطلب التسجيل تفعيل خدمة الموقع الجغرافي (GPS)'
                        : 'تسجيل الحضور وفق التوقيت الرسمي للخادم'}
                    </span>
                  </div>
                </form>
              )}

              {/* Step 2: Verified Employee Action Panel */}
              {lookup && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                      <p className="text-xs text-slate-500">الموظف المسجل</p>
                      <h2 className="text-lg font-bold text-[#0F2744] mt-0.5">
                        {lookup.displayName}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={resetForm}
                      disabled={submitting}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F2744] py-2 px-2.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      تغيير البريد
                    </button>
                  </div>

                  {/* Confirmation Banner after check-in / check-out */}
                  {confirmed && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-emerald-900 font-bold text-base">
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                        <span>
                          {confirmed.action === 'checkin'
                            ? 'تم تسجيل حضورك بنجاح'
                            : 'تم تسجيل انصرافك بنجاح'}
                        </span>
                      </div>
                      <div className="text-sm text-emerald-800 space-y-1 pr-7">
                        <p>
                          الوقت المسجل:{' '}
                          <span className="font-bold font-mono-tabular">
                            {confirmed.action === 'checkin'
                              ? formatCairoTime(confirmed.record.checkIn, settings.timezone)
                              : formatCairoTime(confirmed.record.checkOut, settings.timezone)}
                          </span>
                        </p>
                        {confirmed.action === 'checkout' &&
                          confirmed.record.workingMinutes !== null && (
                            <p>
                              إجمالي ساعات العمل:{' '}
                              <span className="font-bold">
                                {formatDurationMinutes(confirmed.record.workingMinutes)}
                              </span>
                            </p>
                          )}
                        {confirmed.accuracy !== null && (
                          <p className="text-xs text-emerald-700">
                            تم توثيق الموقع الجغرافي بدقة ±{confirmed.accuracy} متر
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {errorMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800"
                    >
                      <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  {/* Case A: Not checked in today */}
                  {!hasCheckedIn && (
                    <div className="space-y-4">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 flex items-center justify-between text-sm">
                        <span className="text-slate-600">حالة اليوم</span>
                        <span className="font-semibold text-slate-900">لم يتم تسجيل الحضور بعد</span>
                      </div>
                      <Button
                        type="button"
                        size="xl"
                        className="w-full h-14 text-lg"
                        onClick={() => handleAttendanceSubmit('checkin')}
                        disabled={submitting}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="h-5 w-5 animate-spin" />
                            {statusMessage || 'جاري التسجيل...'}
                          </>
                        ) : (
                          <>
                            <LogIn className="h-5 w-5" />
                            تسجيل الحضور
                          </>
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Case B: Checked in, not yet checked out */}
                  {hasCheckedIn && !hasCheckedOut && (
                    <div className="space-y-4">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-2 text-sm">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600">وقت الحضور المسجل</span>
                          <span className="font-bold text-[#0F2744] font-mono-tabular">
                            {formatCairoTime(todayRecord?.checkIn, settings.timezone)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600">حالة الدوام</span>
                          <span className="font-semibold text-emerald-700">
                            {todayRecord?.status === 'late' ? 'متأخر (قيد العمل)' : 'حاضر (قيد العمل)'}
                          </span>
                        </div>
                      </div>

                      <Button
                        type="button"
                        size="xl"
                        className="w-full h-14 text-lg bg-[#0F2744] hover:bg-[#173A63]"
                        onClick={() => handleAttendanceSubmit('checkout')}
                        disabled={submitting}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="h-5 w-5 animate-spin" />
                            {statusMessage || 'جاري التسجيل...'}
                          </>
                        ) : (
                          <>
                            <LogOut className="h-5 w-5" />
                            تسجيل الانصراف
                          </>
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Case C: Already checked in and checked out today */}
                  {hasCheckedIn && hasCheckedOut && (
                    <div className="space-y-4">
                      {!confirmed && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-start gap-3">
                          <ShieldCheck className="h-5 w-5 text-[#0F2744] shrink-0 mt-0.5" />
                          <div className="text-sm text-slate-700 space-y-1">
                            <p className="font-bold text-slate-900">
                              تم إكمال تسجيل الحضور والانصراف لهذا اليوم
                            </p>
                            <p className="text-xs text-slate-500">
                              لا يمكن إرسال تسجيل إضافي لنفس يوم العمل.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div className="rounded-lg border border-slate-200 p-3">
                          <p className="text-xs text-slate-500">وقت الحضور</p>
                          <p className="font-bold text-slate-900 font-mono-tabular mt-1">
                            {formatCairoTime(todayRecord?.checkIn, settings.timezone)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-3">
                          <p className="text-xs text-slate-500">وقت الانصراف</p>
                          <p className="font-bold text-slate-900 font-mono-tabular mt-1">
                            {formatCairoTime(todayRecord?.checkOut, settings.timezone)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm">
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <Clock className="h-4 w-4 text-slate-400" />
                          مدة العمل المسجلة
                        </span>
                        <span className="font-bold text-[#0F2744]">
                          {formatDurationMinutes(todayRecord?.workingMinutes)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-4 px-4 sm:px-6">
        <div className="mx-auto flex max-w-4xl items-center justify-between text-xs text-slate-500">
          <span>© {new Date().getFullYear()} {settings.companyName}</span>
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="font-medium text-slate-600 hover:text-[#0F2744] hover:underline cursor-pointer"
          >
            لوحة تحكم الإدارة
          </button>
        </div>
      </footer>
    </div>
  );
};
