import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  History,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Settings,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { auth, ensureFirebaseConnection } from '@/src/lib/firebase';
import { getRuntimeConfig, getSupabaseBrowserClient, type BackendProvider } from '@/src/lib/supabase';
import {
  bootstrapAdminAndSettings,
  fetchServerTime,
  fetchSettings,
  fetchSupabaseAdminDashboard,
  subscribeAttendance,
  subscribeAuditLogs,
  subscribeEmployees,
  verifyAdminAccess,
} from '@/src/services/attendanceService';
import {
  formatCairoDateTime,
  formatCairoTime,
  getCairoDateString,
} from '@/src/lib/utils';
import { CompanyLogo } from '@/src/components/CompanyLogo';
import { AdminLoginView } from '@/src/components/admin/AdminLoginView';
import {
  AttendanceTable,
  type UnifiedAttendanceRow,
} from '@/src/components/admin/AttendanceTable';
import { EmployeesManager } from '@/src/components/admin/EmployeesManager';
import { CorrectionDialog } from '@/src/components/admin/CorrectionDialog';
import { SettingsPanel } from '@/src/components/admin/SettingsPanel';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import {
  DEFAULT_SETTINGS,
  type AttendanceRecord,
  type AttendanceSettings,
  type AuditLog,
  type Employee,
} from '@/src/types/attendance';

type AdminTab = 'overview' | 'employees' | 'exceptions' | 'audit' | 'settings';

interface AdminPageProps {
  onNavigate: (path: string) => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({ onNavigate }) => {
  const [provider, setProvider] = useState<BackendProvider>('firebase');
  const [user, setUser] = useState<{ uid: string; email: string } | null>(null);
  const [unverifiedUser, setUnverifiedUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  const [todayStr, setTodayStr] = useState(() => getCairoDateString());

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);

  // Table Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState(() => getCairoDateString());
  const [statusFilter, setStatusFilter] = useState('all');

  // Correction Modal
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);

  const loadSupabaseDashboard = async () => {
    try {
      const dash = await fetchSupabaseAdminDashboard();
      setEmployees(dash.employees);
      setAttendance(dash.attendance);
      setAuditLogs(dash.auditLogs);
      setSettings(dash.settings);
      if (dash.todayStr) {
        setTodayStr(dash.todayStr);
        setDateFilter((prev) => prev || dash.todayStr);
      }
      setDataError(null);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'تعذر تحميل بيانات لوحة التحكم.');
    }
  };

  const evaluateFirebaseUser = async (nextUser: User | null) => {
    if (!nextUser) {
      setUser(null);
      setUnverifiedUser(null);
      setIsAuthorized(false);
      setAuthChecking(false);
      return;
    }

    setAuthChecking(true);
    const allowed = await verifyAdminAccess(nextUser.uid, nextUser.email);
    if (!allowed) {
      const emailLabel = nextUser.email || 'الحساب الحالي';
      await signOut(auth);
      setUser(null);
      setUnverifiedUser(null);
      setIsAuthorized(false);
      setAuthError(`الحساب (${emailLabel}) غير مصرح له بالوصول إلى لوحة الإدارة.`);
    } else if (!nextUser.emailVerified) {
      setUser(null);
      setUnverifiedUser(nextUser);
      setIsAuthorized(false);
      setAuthError(null);
    } else {
      setUser({ uid: nextUser.uid, email: nextUser.email || '' });
      setUnverifiedUser(null);
      setIsAuthorized(true);
      setAuthError(null);
    }
    setAuthChecking(false);
  };

  const evaluateSupabaseSession = async (silent = false) => {
    const sb = await getSupabaseBrowserClient();
    if (!sb) {
      setAuthChecking(false);
      return;
    }
    const { data } = await sb.auth.getSession();
    const sbUser = data.session?.user;
    if (!sbUser) {
      setUser(null);
      setIsAuthorized(false);
      setAuthChecking(false);
      return;
    }

    if (!silent) {
      setAuthChecking(true);
    }
    const allowed = await verifyAdminAccess(sbUser.id, sbUser.email || null);
    if (!allowed) {
      await sb.auth.signOut();
      setUser(null);
      setIsAuthorized(false);
      setAuthError(`الحساب (${sbUser.email || 'غير معروف'}) غير مصرح له بالوصول إلى لوحة الإدارة.`);
    } else {
      setUser((prev) =>
        prev && prev.uid === sbUser.id && prev.email === (sbUser.email || '')
          ? prev
          : { uid: sbUser.id, email: sbUser.email || '' }
      );
      setIsAuthorized(true);
      setAuthError(null);
    }
    setAuthChecking(false);
  };

  useEffect(() => {
    let unsubFirebase: (() => void) | undefined;
    let unsubSupabase: (() => void) | undefined;
    let active = true;

    const initAuth = async () => {
      const cfg = await getRuntimeConfig();
      if (!active) return;
      setProvider(cfg.provider);

      if (cfg.provider === 'supabase') {
        const sb = await getSupabaseBrowserClient();
        if (!sb || !active) {
          setAuthChecking(false);
          return;
        }
        await evaluateSupabaseSession(false);
        const { data: listener } = sb.auth.onAuthStateChange((event) => {
          void evaluateSupabaseSession(event === 'TOKEN_REFRESHED');
        });
        unsubSupabase = () => listener.subscription.unsubscribe();
      } else {
        void ensureFirebaseConnection();
        unsubFirebase = onAuthStateChanged(auth, (nextUser) => {
          void evaluateFirebaseUser(nextUser);
        });
      }
    };

    void initAuth();

    return () => {
      active = false;
      unsubFirebase?.();
      unsubSupabase?.();
    };
  }, []);

  useEffect(() => {
    if (!isAuthorized || !user) return;

    if (provider === 'supabase') {
      void loadSupabaseDashboard();
      return;
    }

    let active = true;
    void bootstrapAdminAndSettings(user.uid, user.email || '');

    void fetchServerTime()
      .then((t) => {
        if (!active) return;
        setTodayStr(t.dateStr);
        setDateFilter(t.dateStr);
      })
      .catch(() => {});

    void fetchSettings()
      .then((s) => {
        if (active) setSettings(s);
      })
      .catch(() => {});

    const unsubEmp = subscribeEmployees(
      (list) => setEmployees(list),
      (err) => setDataError(err instanceof Error ? err.message : 'تعذر تحميل الموظفين')
    );

    const unsubAtt = subscribeAttendance(
      (list) => setAttendance(list),
      (err) => setDataError(err instanceof Error ? err.message : 'تعذر تحميل سجلات الحضور')
    );

    const unsubAudit = subscribeAuditLogs(
      (list) => setAuditLogs(list),
      (err) => setDataError(err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق')
    );

    return () => {
      active = false;
      unsubEmp();
      unsubAtt();
      unsubAudit();
    };
  }, [isAuthorized, provider, user?.uid]);

  const employeesMap = useMemo(() => {
    const map = new Map<string, Employee>();
    for (const emp of employees) {
      map.set(emp.id, emp);
    }
    return map;
  }, [employees]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.isActive),
    [employees]
  );

  // Today's Overview Statistics
  const stats = useMemo(() => {
    const todayRecords = attendance.filter((a) => a.attendanceDate === todayStr);
    const checkedInIds = new Set(todayRecords.map((r) => r.employeeId));

    const presentToday = todayRecords.length;
    const absentToday = activeEmployees.filter((e) => !checkedInIds.has(e.id)).length;
    const currentlyWorking = todayRecords.filter((r) => r.checkOut === null).length;
    const completedCheckouts = todayRecords.filter((r) => r.checkOut !== null).length;
    const lateEmployees = todayRecords.filter((r) => r.status === 'late').length;

    return {
      totalEmployees: employees.length,
      activeEmployeesCount: activeEmployees.length,
      presentToday,
      absentToday,
      currentlyWorking,
      completedCheckouts,
      lateEmployees,
    };
  }, [attendance, activeEmployees, employees.length, todayStr]);

  // Unified Table Rows (includes synthetic Absent rows when filtering by a specific date)
  const unifiedRows = useMemo<UnifiedAttendanceRow[]>(() => {
    const q = searchQuery.trim().toLowerCase();

    let baseRows: UnifiedAttendanceRow[] = [];

    if (dateFilter) {
      const dateRecords = attendance.filter((a) => a.attendanceDate === dateFilter);
      const recordByEmp = new Map<string, AttendanceRecord>();
      for (const r of dateRecords) {
        recordByEmp.set(r.employeeId, r);
      }

      // First add all recorded attendance for that date
      for (const rec of dateRecords) {
        const emp = employeesMap.get(rec.employeeId);
        baseRows.push({
          rowKey: rec.id,
          employeeId: rec.employeeId,
          employeeName: emp?.fullName || rec.employeeName,
          employeeEmail: emp?.email || '—',
          department: emp?.department || '—',
          attendanceDate: rec.attendanceDate,
          record: rec,
          displayStatus: rec.status,
          missingCheckOut: rec.checkOut === null,
        });
      }

      // Then append active employees who did not check in on that date
      for (const emp of activeEmployees) {
        if (!recordByEmp.has(emp.id)) {
          baseRows.push({
            rowKey: `absent_${emp.id}_${dateFilter}`,
            employeeId: emp.id,
            employeeName: emp.fullName,
            employeeEmail: emp.email,
            department: emp.department,
            attendanceDate: dateFilter,
            record: null,
            displayStatus: 'absent',
            missingCheckOut: false,
          });
        }
      }
    } else {
      // Historical view across all dates
      baseRows = attendance.map((rec) => {
        const emp = employeesMap.get(rec.employeeId);
        return {
          rowKey: rec.id,
          employeeId: rec.employeeId,
          employeeName: emp?.fullName || rec.employeeName,
          employeeEmail: emp?.email || '—',
          department: emp?.department || '—',
          attendanceDate: rec.attendanceDate,
          record: rec,
          displayStatus: rec.status,
          missingCheckOut: rec.checkOut === null,
        };
      });
    }

    return baseRows.filter((row) => {
      if (q) {
        const matchText =
          row.employeeName.toLowerCase().includes(q) ||
          row.employeeEmail.toLowerCase().includes(q) ||
          row.department.toLowerCase().includes(q);
        if (!matchText) return false;
      }

      if (statusFilter === 'missing_checkout') {
        return row.missingCheckOut;
      }
      if (statusFilter !== 'all') {
        return row.displayStatus === statusFilter;
      }
      return true;
    });
  }, [attendance, activeEmployees, employeesMap, dateFilter, searchQuery, statusFilter]);

  // Exceptions lists: Absent today + Forgot to check out (all dates where checkOut === null)
  const absentTodayList = useMemo(() => {
    const todayIds = new Set(
      attendance.filter((a) => a.attendanceDate === todayStr).map((a) => a.employeeId)
    );
    return activeEmployees.filter((e) => !todayIds.has(e.id));
  }, [attendance, activeEmployees, todayStr]);

  const missingCheckoutsList = useMemo(() => {
    return attendance.filter((a) => a.checkOut === null);
  }, [attendance]);

  if (authChecking) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 font-medium">
          <Loader2 className="h-5 w-5 animate-spin text-[#0F2744]" />
          <span>جاري التحقق من جلسة الإدارة...</span>
        </div>
      </div>
    );
  }

  const handleSignOut = async () => {
    if (provider === 'supabase') {
      const sb = await getSupabaseBrowserClient();
      await sb?.auth.signOut();
      setUser(null);
      setIsAuthorized(false);
    } else {
      await signOut(auth);
    }
  };

  if (!isAuthorized || !user) {
    return (
      <AdminLoginView
        companyName={settings.companyName}
        onNavigate={onNavigate}
        initialError={authError}
        unverifiedUser={unverifiedUser}
        onSupabaseAuthenticated={evaluateSupabaseSession}
        onVerifiedRefresh={async () => {
          if (auth.currentUser) {
            await auth.currentUser.reload();
            await auth.currentUser.getIdToken(true);
            await evaluateFirebaseUser(auth.currentUser);
          }
        }}
      />
    );
  }

  const navItems: { id: AdminTab; label: string; Icon: React.FC<{ className?: string }> }[] = [
    { id: 'overview', label: 'نظرة عامة والحضور', Icon: LayoutDashboard },
    { id: 'employees', label: 'إدارة الموظفين', Icon: Users },
    { id: 'exceptions', label: 'الغياب ونسيان الانصراف', Icon: CalendarClock },
    { id: 'audit', label: 'سجل التعديلات', Icon: History },
    { id: 'settings', label: 'الإعدادات والرابط', Icon: Settings },
  ];

  const currentTabTitle = navItems.find((n) => n.id === activeTab)?.label || '';

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 border-l border-slate-200 bg-white z-30">
        <div className="p-5 border-b border-slate-200">
          <CompanyLogo companyName={settings.companyName} size="sm" />
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F2744] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs text-slate-500 truncate" dir="ltr" title={user.email || ''}>
            {user.email}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => onNavigate('/attendance')}
          >
            <ArrowLeft className="h-4 w-4" />
            صفحة تسجيل الحضور
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start text-red-700 hover:text-red-800 hover:bg-red-50"
            onClick={() => void handleSignOut()}
          >
            <LogOut className="h-4 w-4" />
            تسجيل الخروج
          </Button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-l border-slate-200 z-10">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <CompanyLogo companyName={settings.companyName} size="sm" />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="إغلاق القائمة"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0F2744] text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => onNavigate('/attendance')}
              >
                صفحة تسجيل الحضور
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full text-red-700 hover:bg-red-50"
                onClick={() => void handleSignOut()}
              >
                تسجيل الخروج
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 lg:pr-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                aria-label="فتح القائمة"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-lg font-bold text-[#0F2744] truncate">{currentTabTitle}</h1>
                <p className="text-xs text-slate-500 font-mono-tabular">
                  تاريخ اليوم (القاهرة): {todayStr}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onNavigate('/attendance')}
              className="hidden sm:inline-flex"
            >
              فتح صفحة الموظفين
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {dataError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>حدث خطأ في مزامنة البيانات. يرجى تحديث الصفحة.</span>
            </div>
          )}

          {/* TAB 1: OVERVIEW & ATTENDANCE TABLE */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* 6 Overview Statistic Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5">
                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">إجمالي الموظفين</span>
                      <Users className="h-4 w-4 text-slate-400" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-[#0F2744] tabular-nums">
                      {stats.totalEmployees}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      نشط: {stats.activeEmployeesCount}
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">الحاضرون اليوم</span>
                      <UserCheck className="h-4 w-4 text-emerald-600" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
                      {stats.presentToday}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">سجلوا حضوراً</p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">الغائبون اليوم</span>
                      <UserX className="h-4 w-4 text-red-600" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-red-700 tabular-nums">
                      {stats.absentToday}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">من الموظفين النشطين</p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">يعملون حالياً</span>
                      <Clock className="h-4 w-4 text-blue-600" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                      {stats.currentlyWorking}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">لم ينصرفوا بعد</p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">أكملوا الانصراف</span>
                      <CheckCircle2 className="h-4 w-4 text-[#0F2744]" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-[#0F2744] tabular-nums">
                      {stats.completedCheckouts}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">دوام مكتمل اليوم</p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-xs font-semibold">المتأخرون اليوم</span>
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-amber-700 tabular-nums">
                      {stats.lateEmployees}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      بعد {settings.workStartTime} (+{settings.gracePeriodMinutes} د)
                    </p>
                  </CardContent>
                </Card>
              </div>

              <AttendanceTable
                rows={unifiedRows}
                todayStr={todayStr}
                timezone={settings.timezone}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                onEditRecord={(rec) => setEditingRecord(rec)}
                employeesMap={employeesMap}
              />
            </div>
          )}

          {/* TAB 2: EMPLOYEES MANAGEMENT */}
          {activeTab === 'employees' && (
            <EmployeesManager
              employees={employees}
              onChanged={() => {
                if (provider === 'supabase') void loadSupabaseDashboard();
              }}
            />
          )}

          {/* TAB 3: ABSENT & MISSING CHECKOUTS */}
          {activeTab === 'exceptions' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Not Checked In Today */}
              <Card>
                <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      موظفون لم يسجلوا الحضور اليوم
                    </h2>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                      التاريخ: {todayStr}
                    </p>
                  </div>
                  <span className="text-sm font-bold text-red-700 tabular-nums">
                    {absentTodayList.length}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {absentTodayList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      جميع الموظفين النشطين سجلوا حضورهم اليوم.
                    </div>
                  ) : (
                    absentTodayList.map((emp) => (
                      <div key={emp.id} className="p-4 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-sm text-slate-900">{emp.fullName}</p>
                          <p className="text-xs text-slate-500">{emp.department}</p>
                        </div>
                        <span className="text-xs text-slate-500 font-mono-tabular" dir="ltr">
                          {emp.email}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </Card>

              {/* Forgot / Missing Check-outs */}
              <Card>
                <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      سجلات بدون تسجيل انصراف
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      تشمل العاملين حالياً أو من نسوا تسجيل الانصراف في أيام سابقة
                    </p>
                  </div>
                  <span className="text-sm font-bold text-amber-700 tabular-nums">
                    {missingCheckoutsList.length}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {missingCheckoutsList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      لا توجد سجلات مفتوحة بدون انصراف.
                    </div>
                  ) : (
                    missingCheckoutsList.map((rec) => {
                      const emp = employeesMap.get(rec.employeeId);
                      const isPast = rec.attendanceDate < todayStr;
                      return (
                        <div key={rec.id} className="p-4 flex items-center justify-between gap-3">
                          <div>
                            <p className="font-semibold text-sm text-slate-900">
                              {emp?.fullName || rec.employeeName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono-tabular">
                              {rec.attendanceDate} · حضور:{' '}
                              {formatCairoTime(rec.checkIn, settings.timezone)}
                              {isPast ? ' · (نسيان انصراف)' : ' · (يعمل حالياً)'}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingRecord(rec)}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            تصحيح
                          </Button>
                        </div>
                      );
                    })
                  )}
                </div>
              </Card>
            </div>
          )}

          {/* TAB 4: AUDIT TRAIL */}
          {activeTab === 'audit' && (
            <Card>
              <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">سجل تدقيق التعديلات الإدارية</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    سجل غير قابل للتعديل أو الحذف يوثق كافة التصحيحات اليدوية
                  </p>
                </div>
                <ClipboardList className="h-5 w-5 text-slate-400" />
              </div>
              <div className="divide-y divide-slate-100">
                {auditLogs.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    لم يتم إجراء أي تعديلات يدوية على سجلات الحضور حتى الآن.
                  </div>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-4 sm:p-5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-sm text-slate-900">
                          {log.employeeName} ({log.attendanceDate})
                        </span>
                        <span className="text-xs text-slate-500 font-mono-tabular">
                          {formatCairoDateTime(log.createdAt, settings.timezone)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700">السبب: {log.reason}</p>
                      <p className="text-xs text-slate-500" dir="ltr">
                        By: {log.adminEmail}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </Card>
          )}

          {/* TAB 5: SETTINGS */}
          {activeTab === 'settings' && (
            <SettingsPanel
              settings={settings}
              onSettingsUpdated={(next) => setSettings(next)}
            />
          )}
        </main>
      </div>

      {/* Attendance Correction Modal */}
      <CorrectionDialog
        record={editingRecord}
        open={Boolean(editingRecord)}
        onOpenChange={(open) => {
          if (!open) setEditingRecord(null);
        }}
        adminEmail={user.email || ''}
        adminUid={user.uid}
        timezone={settings.timezone}
        onSaved={() => {
          if (provider === 'supabase') void loadSupabaseDashboard();
        }}
      />
    </div>
  );
};
