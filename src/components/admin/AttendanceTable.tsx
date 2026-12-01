import React from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Search,
  UserX,
  XCircle,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/src/components/ui/select';
import {
  downloadCsv,
  formatCairoTime,
  formatDurationMinutes,
  getGoogleMapsUrl,
} from '@/src/lib/utils';
import type {
  AttendanceRecord,
  DashboardDisplayStatus,
  Employee,
} from '@/src/types/attendance';

export interface UnifiedAttendanceRow {
  rowKey: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  department: string;
  attendanceDate: string;
  record: AttendanceRecord | null;
  displayStatus: DashboardDisplayStatus;
  missingCheckOut: boolean;
}

interface AttendanceTableProps {
  rows: UnifiedAttendanceRow[];
  todayStr: string;
  timezone: string;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  dateFilter: string;
  onDateFilterChange: (val: string) => void;
  statusFilter: string;
  onStatusFilterChange: (val: string) => void;
  onEditRecord: (record: AttendanceRecord) => void;
  employeesMap: Map<string, Employee>;
}

const STATUS_META: Record<
  DashboardDisplayStatus,
  { label: string; colorClass: string; Icon: React.FC<{ className?: string }> }
> = {
  present: {
    label: 'حاضر',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  late: {
    label: 'متأخر',
    colorClass: 'text-amber-700',
    Icon: Clock,
  },
  completed: {
    label: 'مكتمل',
    colorClass: 'text-[#0F2744]',
    Icon: CheckCircle2,
  },
  absent: {
    label: 'غائب',
    colorClass: 'text-red-700',
    Icon: XCircle,
  },
};

function toDateObj(
  val: Date | { toDate: () => Date } | null | undefined
): Date | null {
  if (!val) return null;
  const d =
    typeof (val as { toDate?: () => Date }).toDate === 'function'
      ? (val as { toDate: () => Date }).toDate()
      : (val as Date);
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
}

function formatHoursDecimal(minutes: number): string {
  const hours = minutes / 60;
  return `${hours.toFixed(2)} ساعة`;
}

export const AttendanceTable: React.FC<AttendanceTableProps> = ({
  rows,
  todayStr,
  timezone,
  searchQuery,
  onSearchChange,
  dateFilter,
  onDateFilterChange,
  statusFilter,
  onStatusFilterChange,
  onEditRecord,
}) => {
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);
  const handleExportCsv = () => {
    const headers = [
      'اسم الموظف',
      'البريد الإلكتروني',
      'القسم',
      'التاريخ',
      'وقت الحضور',
      'وقت الانصراف',
      'مدة العمل (دقائق)',
      'رابط موقع الحضور',
      'دقة موقع الحضور (متر)',
      'رابط موقع الانصراف',
      'دقة موقع الانصراف (متر)',
      'الحالة',
      'تعديل إداري',
    ];

    const csvRows = rows.map((row) => {
      const rec = row.record;
      const inMap = rec ? getGoogleMapsUrl(rec.checkInLatitude, rec.checkInLongitude) : null;
      const outMap = rec ? getGoogleMapsUrl(rec.checkOutLatitude, rec.checkOutLongitude) : null;
      return [
        row.employeeName,
        row.employeeEmail,
        row.department,
        row.attendanceDate,
        rec ? formatCairoTime(rec.checkIn, timezone) : '—',
        rec ? formatCairoTime(rec.checkOut, timezone) : '—',
        rec?.workingMinutes != null ? String(rec.workingMinutes) : '—',
        inMap || '—',
        rec?.checkInAccuracy != null ? String(Math.round(rec.checkInAccuracy)) : '—',
        outMap || '—',
        rec?.checkOutAccuracy != null ? String(Math.round(rec.checkOutAccuracy)) : '—',
        STATUS_META[row.displayStatus].label,
        rec?.correctedByAdmin ? rec.correctionNote || 'نعم' : 'لا',
      ];
    });

    const fileSuffix = dateFilter || 'all-dates';
    downloadCsv(`safari-attendance-${fileSuffix}.csv`, headers, csvRows);
  };

  return (
    <div className="space-y-4">
      {/* Filter & Export Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="بحث بالاسم أو البريد الإلكتروني..."
              className="pr-9 h-10"
            />
          </div>

          <div className="flex items-center gap-2">
            <Input
              type="date"
              dir="ltr"
              value={dateFilter}
              onChange={(e) => onDateFilterChange(e.target.value)}
              className="h-10 font-mono-tabular"
              aria-label="تصفية بالتاريخ"
            />
            {dateFilter ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDateFilterChange('')}
                className="h-10 px-3"
              >
                كل التواريخ
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDateFilterChange(todayStr)}
                className="h-10 px-3"
              >
                اليوم
              </Button>
            )}
          </div>

          <Select value={statusFilter} onValueChange={onStatusFilterChange}>
            <SelectTrigger className="h-10">
              <SelectValue placeholder="تصفية بالحالة" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">جميع الحالات</SelectItem>
              <SelectItem value="present">حاضر</SelectItem>
              <SelectItem value="late">متأخر</SelectItem>
              <SelectItem value="completed">مكتمل</SelectItem>
              <SelectItem value="absent">غائب</SelectItem>
              <SelectItem value="missing_checkout">لم يسجل انصراف</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={handleExportCsv}
          disabled={rows.length === 0}
          className="h-10 shrink-0"
        >
          <Download className="h-4 w-4" />
          تصدير CSV / Excel
        </Button>
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                <th className="py-3.5 px-4 whitespace-nowrap">اسم الموظف</th>
                <th className="py-3.5 px-4 whitespace-nowrap">البريد الإلكتروني</th>
                <th className="py-3.5 px-4 whitespace-nowrap">التاريخ</th>
                <th className="py-3.5 px-4 whitespace-nowrap">الحضور</th>
                <th className="py-3.5 px-4 whitespace-nowrap">الانصراف</th>
                <th className="py-3.5 px-4 whitespace-nowrap">موقع الحضور</th>
                <th className="py-3.5 px-4 whitespace-nowrap">موقع الانصراف</th>
                <th className="py-3.5 px-4 whitespace-nowrap">عدد ساعات العمل</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-left">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 px-4 text-center text-slate-500">
                    <div className="flex flex-col items-center gap-2">
                      <UserX className="h-7 w-7 text-slate-300" />
                      <p className="font-medium text-slate-700">لا توجد سجلات مطابقة لمعايير البحث</p>
                      <p className="text-xs text-slate-400">
                        جرّب تغيير التاريخ أو مسح فلتر الحالة لعرض السجلات التاريخية.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const rec = row.record;
                  const meta = STATUS_META[row.displayStatus];
                  const inUrl = rec
                    ? getGoogleMapsUrl(rec.checkInLatitude, rec.checkInLongitude)
                    : null;
                  const outUrl = rec
                    ? getGoogleMapsUrl(rec.checkOutLatitude, rec.checkOutLongitude)
                    : null;

                  return (
                    <tr
                      key={row.rowKey}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{row.employeeName}</div>
                        <div className="text-xs text-slate-500">{row.department}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-600 font-mono-tabular text-xs" dir="ltr">
                        {row.employeeEmail}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-mono-tabular text-xs">
                        {row.attendanceDate}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono-tabular text-slate-900">
                        {rec ? formatCairoTime(rec.checkIn, timezone) : '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono-tabular text-slate-900">
                        <div>{rec ? formatCairoTime(rec.checkOut, timezone) : '—'}</div>
                        {rec?.workingMinutes != null && (
                          <div className="text-[11px] text-slate-500">
                            {formatDurationMinutes(rec.workingMinutes)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {inUrl ? (
                          <a
                            href={inUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2744] hover:underline"
                          >
                            <span>فتح الخريطة</span>
                            <ExternalLink className="h-3 w-3" />
                            {rec?.checkInAccuracy != null && (
                              <span className="text-slate-400 font-mono-tabular font-normal">
                                (±{Math.round(rec.checkInAccuracy)}م)
                              </span>
                            )}
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {outUrl ? (
                          <a
                            href={outUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2744] hover:underline"
                          >
                            <span>فتح الخريطة</span>
                            <ExternalLink className="h-3 w-3" />
                            {rec?.checkOutAccuracy != null && (
                              <span className="text-slate-400 font-mono-tabular font-normal">
                                (±{Math.round(rec.checkOutAccuracy)}م)
                              </span>
                            )}
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {(() => {
                          if (!rec) {
                            return (
                              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                                <XCircle className="h-3.5 w-3.5 shrink-0" />
                                <span>0.00 ساعة (غائب)</span>
                              </div>
                            );
                          }

                          const checkInDate = toDateObj(rec.checkIn);
                          const checkOutDate = toDateObj(rec.checkOut);
                          let workedMinutes: number | null = null;
                          const isLiveActive = Boolean(checkInDate && !checkOutDate);

                          if (checkInDate && checkOutDate) {
                            workedMinutes =
                              rec.workingMinutes ??
                              Math.max(0, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60_000));
                          } else if (checkInDate) {
                            workedMinutes = Math.max(
                              0,
                              Math.floor((nowMs - checkInDate.getTime()) / 60_000)
                            );
                          }

                          return (
                            <>
                              <div
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold font-mono-tabular ${
                                  isLiveActive ? 'text-emerald-700' : 'text-[#0F2744]'
                                }`}
                              >
                                <Clock className="h-3.5 w-3.5 shrink-0" />
                                <span>
                                  {workedMinutes != null
                                    ? `${formatDurationMinutes(workedMinutes)} (${formatHoursDecimal(workedMinutes)})`
                                    : '—'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {isLiveActive
                                  ? row.missingCheckOut
                                    ? 'مستمر حتى الآن (بدون انصراف)'
                                    : 'من بداية الحضور حتى الآن'
                                  : meta.label}
                              </div>
                              {rec.correctedByAdmin && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  معدّل إدارياً
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-left">
                        {rec ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => onEditRecord(rec)}
                            className="h-8 px-2.5 text-slate-600 hover:text-[#0F2744]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            تعديل
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
