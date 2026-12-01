import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Link2, Loader2, Save, ShieldAlert } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Switch } from '@/src/components/ui/switch';
import { saveSettings } from '@/src/services/attendanceService';
import type { AttendanceSettings } from '@/src/types/attendance';

interface SettingsPanelProps {
  settings: AttendanceSettings;
  onSettingsUpdated: (next: AttendanceSettings) => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  onSettingsUpdated,
}) => {
  const [form, setForm] = useState<AttendanceSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const attendanceUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/attendance`
      : '/attendance';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(attendanceUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedToast(false);
    setSaveError(null);
    try {
      await saveSettings(form);
      onSettingsUpdated(form);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 3000);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Dedicated Public Attendance URL Card (No QR Generator per spec) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4 text-[#0F2744]" />
            رابط صفحة تسجيل الحضور للموظفين
          </CardTitle>
          <CardDescription>
            استخدم هذا الرابط المباشر لإنشاء رمز QR خارجي للموظفين بعد النشر.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              readOnly
              dir="ltr"
              value={attendanceUrl}
              className="font-mono-tabular text-xs bg-slate-50"
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleCopyUrl}
              className="shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" />
                  تم النسخ
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  نسخ الرابط
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Work Schedule & GPS Policy Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">إعدادات الدوام والموقع الجغرافي</CardTitle>
          <CardDescription>
            تحديد ساعات العمل الرسمية وفترة السماح ومتطلبات التحقق من GPS.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="set-company">اسم الشركة</Label>
              <Input
                id="set-company"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="set-start">بداية الدوام</Label>
                <Input
                  id="set-start"
                  type="time"
                  dir="ltr"
                  value={form.workStartTime}
                  onChange={(e) => setForm({ ...form, workStartTime: e.target.value })}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="set-end">نهاية الدوام</Label>
                <Input
                  id="set-end"
                  type="time"
                  dir="ltr"
                  value={form.workEndTime}
                  onChange={(e) => setForm({ ...form, workEndTime: e.target.value })}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="set-grace">فترة السماح (دقيقة)</Label>
                <Input
                  id="set-grace"
                  type="number"
                  dir="ltr"
                  min={0}
                  max={180}
                  value={form.gracePeriodMinutes}
                  onChange={(e) =>
                    setForm({ ...form, gracePeriodMinutes: Number(e.target.value) })
                  }
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="set-tz">المنطقة الزمنية</Label>
                <Input
                  id="set-tz"
                  dir="ltr"
                  value={form.timezone}
                  onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="set-acc">أقصى هامش دقة GPS مسموح (متر)</Label>
                <Input
                  id="set-acc"
                  type="number"
                  dir="ltr"
                  min={10}
                  max={50000}
                  value={form.maxAccuracyMeters}
                  onChange={(e) =>
                    setForm({ ...form, maxAccuracyMeters: Number(e.target.value) })
                  }
                  required
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  إلزامية تحديد الموقع الجغرافي (GPS)
                </p>
                <p className="text-xs text-slate-500">
                  يرفض التسجيل إذا رفض الموظف إذن الموقع في المتصفح
                </p>
              </div>
              <Switch
                checked={form.requireLocation}
                onCheckedChange={(checked) => setForm({ ...form, requireLocation: checked })}
              />
            </div>

            <div className="flex items-center gap-3">
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    جاري الحفظ...
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    حفظ الإعدادات
                  </>
                )}
              </Button>
              {savedToast && (
                <span className="text-sm font-semibold text-emerald-700">
                  تم حفظ الإعدادات بنجاح
                </span>
              )}
              {saveError && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {saveError}
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Explicit Security Limitations Disclosure */}
      <Card className="border-amber-200 bg-amber-50/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-amber-900">
            <ShieldAlert className="h-4 w-4 text-amber-700" />
            ملاحظات أمنية موثقة (النسخة المبسطة)
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-amber-900/90 space-y-2 leading-relaxed">
          <p>
            1. تعتمد هذه النسخة على البريد الإلكتروني كمعرّف للموظف دون كلمة مرور، مما يعني إمكانية إدخال بريد زميل من جهاز آخر. يمكن ترقية النظام مستقبلاً لإرسال رمز تحقق مؤقت (Email OTP) أو رقم سري (PIN) لكل موظف.
          </p>
          <p>
            2. إحداثيات GPS المرسلة من المتصفح تُعد مؤشراً موقعياً وليست إثباتاً مطلقاً للتواجد الفعلي في حال استخدام أدوات تزييف الموقع على مستوى الجهاز.
          </p>
        </CardContent>
      </Card>
    </div>
  );
};
