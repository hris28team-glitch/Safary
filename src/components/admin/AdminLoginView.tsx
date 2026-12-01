import React, { useState } from 'react';
import {
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MailCheck,
} from 'lucide-react';
import { auth } from '@/src/lib/firebase';
import { getRuntimeConfig, getSupabaseBrowserClient } from '@/src/lib/supabase';
import { verifyAdminAccess } from '@/src/services/attendanceService';
import { isValidEmailFormat } from '@/src/lib/utils';
import { CompanyLogo } from '@/src/components/CompanyLogo';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';

interface AdminLoginViewProps {
  companyName: string;
  onNavigate: (path: string) => void;
  initialError?: string | null;
  unverifiedUser?: User | null;
  onVerifiedRefresh?: () => Promise<void>;
  onSupabaseAuthenticated?: () => Promise<void>;
}

export const AdminLoginView: React.FC<AdminLoginViewProps> = ({
  companyName,
  onNavigate,
  initialError = null,
  unverifiedUser = null,
  onVerifiedRefresh,
  onSupabaseAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [verifySending, setVerifySending] = useState(false);
  const [refreshingVerify, setRefreshingVerify] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail)) {
      setError('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }
    if (password.length < 6) {
      setError('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.');
      return;
    }

    setLoading(true);
    try {
      const cfg = await getRuntimeConfig();
      if (cfg.provider === 'supabase') {
        const sb = await getSupabaseBrowserClient();
        if (!sb) throw new Error('تعذر تهيئة اتصال Supabase.');

        const { data, error: sbErr } = await sb.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

        if (sbErr || !data.user) {
          const msg = sbErr?.message?.toLowerCase() || '';
          if (msg.includes('email not confirmed')) {
            setError('يرجى تأكيد البريد الإلكتروني لحساب الإدارة من Supabase Auth أولاً.');
          } else {
            setError('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
          }
          return;
        }

        const isAuthorized = await verifyAdminAccess(data.user.id, data.user.email || null);
        if (!isAuthorized) {
          await sb.auth.signOut();
          setError(`الحساب (${data.user.email || 'غير معروف'}) غير مخول بصلاحيات الإدارة.`);
          return;
        }

        if (onSupabaseAuthenticated) {
          await onSupabaseAuthenticated();
        }
        return;
      }

      const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      const isAuthorized = await verifyAdminAccess(cred.user.uid, cred.user.email);
      if (!isAuthorized) {
        await signOut(auth);
        setError(
          `الحساب (${cred.user.email || 'غير معروف'}) غير مخول بصلاحيات الإدارة.`
        );
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setError('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      } else if (code === 'auth/too-many-requests') {
        setError('تم حظر المحاولات مؤقتاً بسبب كثرة المحاولات الخاطئة. يرجى المحاولة لاحقاً.');
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل بعد في Firebase Console. يرجى تفعيله من Authentication -> Sign-in method -> Email/Password وإضافة حساب المسؤول من Users.'
        );
      } else if (code === 'auth/user-disabled') {
        setError('تم تعطيل حساب المسؤول هذا في إعدادات المصادقة.');
      } else {
        setError('تعذر تسجيل الدخول. يرجى التحقق من البيانات والمحاولة مرة أخرى.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMsg(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail)) {
      setError('أدخل البريد الإلكتروني للمسؤول أولاً لإرسال رابط إعادة تعيين كلمة المرور.');
      return;
    }

    setResetSending(true);
    try {
      const cfg = await getRuntimeConfig();
      if (cfg.provider === 'supabase') {
        const sb = await getSupabaseBrowserClient();
        if (sb) {
          await sb.auth.resetPasswordForEmail(normalizedEmail, {
            redirectTo: `${window.location.origin}/admin`,
          });
        }
      } else {
        await sendPasswordResetEmail(auth, normalizedEmail);
      }
      setInfoMsg('إذا كان البريد مسجلاً، فقد تم إرسال رابط إعادة تعيين كلمة المرور إليه.');
    } catch {
      setError('تعذر إرسال رابط إعادة تعيين كلمة المرور حالياً.');
    } finally {
      setResetSending(false);
    }
  };

  const handleSendVerification = async () => {
    if (!unverifiedUser) return;
    setError(null);
    setInfoMsg(null);
    setVerifySending(true);
    try {
      await sendEmailVerification(unverifiedUser);
      setInfoMsg(
        `تم إرسال رابط التحقق إلى (${unverifiedUser.email}). افتح الرسالة ثم اضغط "تم التحقق".`
      );
    } catch {
      setError('تعذر إرسال رسالة التحقق حالياً. يرجى المحاولة بعد قليل.');
    } finally {
      setVerifySending(false);
    }
  };

  const handleCheckVerified = async () => {
    if (!onVerifiedRefresh) return;
    setError(null);
    setRefreshingVerify(true);
    try {
      await onVerifiedRefresh();
    } catch {
      setError('لم يتم تأكيد تفعيل البريد الإلكتروني بعد.');
    } finally {
      setRefreshingVerify(false);
    }
  };

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <CompanyLogo companyName={companyName} size="sm" />
          <button
            type="button"
            onClick={() => onNavigate('/attendance')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F2744] cursor-pointer"
          >
            <ArrowRight className="h-4 w-4" />
            صفحة تسجيل الحضور
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#0F2744] text-white">
              <Lock className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold text-[#0F2744]">تسجيل دخول الإدارة</h1>
            <p className="text-sm text-slate-600">
              الدخول مقتصر على المسؤول المعتمد عبر البريد الإلكتروني وكلمة المرور الخاصة به.
            </p>
          </div>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="p-6 sm:p-8 space-y-5">
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 leading-relaxed"
                >
                  <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {infoMsg && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800 leading-relaxed"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {unverifiedUser ? (
                <div className="space-y-4">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-1.5 text-sm text-amber-900">
                    <div className="flex items-center gap-2 font-bold">
                      <MailCheck className="h-4 w-4 text-amber-700" />
                      <span>يلزم تأكيد البريد الإلكتروني أولاً</span>
                    </div>
                    <p className="text-xs leading-relaxed">
                      تم تسجيل الدخول بالحساب (
                      <span dir="ltr" className="font-mono-tabular">
                        {unverifiedUser.email}
                      </span>
                      )، لكن يجب تأكيد ملكية البريد الإلكتروني لحماية صلاحيات الإدارة.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <Button
                      type="button"
                      className="w-full"
                      onClick={handleSendVerification}
                      disabled={verifySending}
                    >
                      {verifySending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          جاري الإرسال...
                        </>
                      ) : (
                        'إرسال رابط التفعيل إلى البريد'
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={handleCheckVerified}
                      disabled={refreshingVerify}
                    >
                      {refreshingVerify ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          جاري التحقق...
                        </>
                      ) : (
                        'تم التحقق، متابعة الدخول'
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full text-slate-600"
                      onClick={() => void signOut(auth)}
                    >
                      تسجيل الخروج واستخدام حساب آخر
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleEmailPasswordLogin} className="space-y-4" noValidate>
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-email">البريد الإلكتروني للمسؤول</Label>
                    <Input
                      id="admin-email"
                      type="email"
                      dir="ltr"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="hr.kmlco@gmail.com"
                      disabled={loading}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="admin-password">كلمة المرور</Label>
                      <button
                        type="button"
                        onClick={handlePasswordReset}
                        disabled={resetSending || loading}
                        className="text-xs font-semibold text-[#0F2744] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {resetSending ? 'جاري الإرسال...' : 'نسيت كلمة المرور؟'}
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="admin-password"
                        type={showPassword ? 'text' : 'password'}
                        dir="ltr"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="••••••••"
                        className="pl-10"
                        disabled={loading}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    size="lg"
                    className="w-full h-12 text-base"
                    disabled={loading}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        جاري التحقق من البيانات...
                      </>
                    ) : (
                      <>
                        <KeyRound className="h-4 w-4" />
                        تسجيل الدخول
                      </>
                    )}
                  </Button>
                </form>
              )}

              <p className="text-xs text-center text-slate-500 leading-relaxed pt-1">
                لا يتوفر إنشاء حسابات إدارية من هذه الصفحة؛ يتم إنشاء وتحديد بيانات المسؤول من إعدادات النظام فقط.
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
};
