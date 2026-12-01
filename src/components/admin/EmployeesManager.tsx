import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Edit2,
  Loader2,
  Plus,
  Search,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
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
import { Switch } from '@/src/components/ui/switch';
import {
  createEmployee,
  toggleEmployeeActive,
  updateEmployee,
} from '@/src/services/attendanceService';
import type { Employee } from '@/src/types/attendance';

interface EmployeesManagerProps {
  employees: Employee[];
  onChanged?: () => void;
}

export const EmployeesManager: React.FC<EmployeesManagerProps> = ({ employees, onChanged }) => {
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('العمليات');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q)
    );
  }, [employees, search]);

  const openCreate = () => {
    setEditing(null);
    setFullName('');
    setEmail('');
    setDepartment('العمليات');
    setIsActive(true);
    setError(null);
    setDialogOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditing(emp);
    setFullName(emp.fullName);
    setEmail(emp.email);
    setDepartment(emp.department);
    setIsActive(emp.isActive);
    setError(null);
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) {
      setError('يجب أن يكون اسم الموظف حرفين على الأقل.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await updateEmployee(editing, { fullName, email, department, isActive });
      } else {
        await createEmployee({ fullName, email, department, isActive });
      }
      onChanged?.();
      setDialogOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الموظف.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (emp: Employee) => {
    setActionError(null);
    setTogglingId(emp.id);
    try {
      await toggleEmployeeActive(emp, !emp.isActive);
      onChanged?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تغيير حالة الموظف.');
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث عن موظف بالاسم أو البريد أو القسم..."
            className="pr-9 h-10"
          />
        </div>
        <Button type="button" onClick={openCreate} className="h-10 shrink-0">
          <Plus className="h-4 w-4" />
          إضافة موظف جديد
        </Button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                <th className="py-3.5 px-4 whitespace-nowrap">الاسم الكامل</th>
                <th className="py-3.5 px-4 whitespace-nowrap">البريد الإلكتروني</th>
                <th className="py-3.5 px-4 whitespace-nowrap">القسم</th>
                <th className="py-3.5 px-4 whitespace-nowrap">الحالة</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-slate-500">
                    <div className="flex flex-col items-center gap-2">
                      <Users className="h-7 w-7 text-slate-300" />
                      <p className="font-medium text-slate-700">لا يوجد موظفون مسجلون حتى الآن</p>
                      <Button type="button" variant="outline" size="sm" onClick={openCreate}>
                        <Plus className="h-4 w-4" />
                        إضافة أول موظف
                      </Button>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                      {emp.fullName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 font-mono-tabular text-xs whitespace-nowrap" dir="ltr">
                      {emp.email}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{emp.department}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          emp.isActive ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {emp.isActive ? (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            نشط
                          </>
                        ) : (
                          <>
                            <UserMinus className="h-3.5 w-3.5" />
                            معطل
                          </>
                        )}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-left">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(emp)}
                          className="h-8 px-2.5 text-slate-600 hover:text-[#0F2744]"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          تعديل
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={togglingId === emp.id}
                          onClick={() => handleToggleActive(emp)}
                          className="h-8 px-2.5 text-xs"
                        >
                          {togglingId === emp.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : emp.isActive ? (
                            'تعطيل'
                          ) : (
                            'تفعيل'
                          )}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Employee Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>{editing ? 'تعديل بيانات موظف' : 'إضافة موظف جديد'}</DialogTitle>
            <DialogDescription>
              يتمكن الموظفون النشطون فقط من تسجيل الحضور والانصراف باستخدام بريدهم الإلكتروني.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="emp-name">الاسم الكامل</Label>
              <Input
                id="emp-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="مثال: أحمد محمد علي"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="emp-email">البريد الإلكتروني</Label>
              <Input
                id="emp-email"
                type="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@safari-solutions.com"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="emp-dept">القسم</Label>
              <Input
                id="emp-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="مثال: المبيعات / تقنية المعلومات"
                required
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">حساب نشط</p>
                <p className="text-xs text-slate-500">السماح للموظف بتسجيل الحضور</p>
              </div>
              <Switch checked={isActive} onCheckedChange={setIsActive} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                إلغاء
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    جاري الحفظ...
                  </>
                ) : editing ? (
                  'حفظ التعديلات'
                ) : (
                  'إضافة الموظف'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
