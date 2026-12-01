import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/src/components/ui/select';
import { correctAttendanceRecord } from '@/src/services/attendanceService';
import type { AttendanceRecord, AttendanceStatus } from '@/src/types/attendance';

interface CorrectionDialogProps {
  record: AttendanceRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminEmail: string;
  adminUid: string;
  timezone: string;
  onSaved?: () => void;
}

function toCairoHHmm(ts: AttendanceRecord['checkIn'], timezone: string): string {
  if (!ts) return '';
  const date =
    typeof (ts as { toDate?: () => Date }).toDate === 'function'
      ? (ts as { toDate: () => Date }).toDate()
      : (ts as unknown as Date);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.hour === '24' ? '00' : map.hour}:${map.minute}`;
}

function combineCairoDateAndTime(dateStr: string, hhmm: string): Date {
  // Africa/Cairo is UTC+2 (or UTC+3 during DST); using Intl offset estimation for exact UTC instant
  const naive = new Date(`${dateStr}T${hhmm}:00Z`);
  const cairoStr = naive.toLocaleString('en-US', { timeZone: 'Africa/Cairo' });
  const utcStr = naive.toLocaleString('en-US', { timeZone: 'UTC' });
  const offsetMs = new Date(cairoStr).getTime() - new Date(utcStr).getTime();
  return new Date(naive.getTime() - offsetMs);
}

export const CorrectionDialog: React.FC<CorrectionDialogProps> = ({
  record,
  open,
  onOpenChange,
  adminEmail,
  adminUid,
  timezone,
  onSaved,
}) => {
  const [checkInTime, setCheckInTime] = useState('09:00');
  const [checkOutTime, setCheckOutTime] = useState('');
  const [status, setStatus] = useState<AttendanceStatus>('present');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (record) {
      setCheckInTime(toCairoHHmm(record.checkIn, timezone) || '09:00');
      setCheckOutTime(toCairoHHmm(record.checkOut, timezone));
      setStatus(record.status);
      setReason('');
      setError(null);
    }
  }, [record, timezone]);

  if (!record) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const checkInDate = combineCairoDateAndTime(record.attendanceDate, checkInTime);
      const checkOutDate = checkOutTime.trim()
        ? combineCairoDateAndTime(record.attendanceDate, checkOutTime)
        : null;

      await correctAttendanceRecord({
        record,
        checkInDate,
        checkOutDate,
        status,
        reason,
        adminEmail,
        adminUid,
      });
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التعديل.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl">
        <DialogHeader>
          <DialogTitle>تعديل سجل الحضور (مع التوثيق)</DialogTitle>
          <DialogDescription>
            {record.employeeName} — {record.attendanceDate}. يتم تسجيل جميع التعديلات في سجل التدقيق الدائم.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="corr-in">وقت الحضور</Label>
              <Input
                id="corr-in"
                type="time"
                dir="ltr"
                value={checkInTime}
                onChange={(e) => setCheckInTime(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="corr-out">وقت الانصراف (اختياري)</Label>
              <Input
                id="corr-out"
                type="time"
                dir="ltr"
                value={checkOutTime}
                onChange={(e) => setCheckOutTime(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>حالة السجل</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as AttendanceStatus)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="present">حاضر</SelectItem>
                <SelectItem value="late">متأخر</SelectItem>
                <SelectItem value="completed">مكتمل</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="corr-reason">سبب التعديل (إلزامي للتدقيق)</Label>
            <Input
              id="corr-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: نسي الموظف تسجيل الانصراف وتم التحقق مع المدير"
              required
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  جاري الحفظ...
                </>
              ) : (
                'اعتماد التعديل وحفظ التدقيق'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
