import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { AttendancePage } from '@/src/pages/AttendancePage';

const AdminPage = lazy(() =>
  import('@/src/pages/AdminPage').then((mod) => ({ default: mod.AdminPage }))
);

function normalizePath(pathname: string): '/attendance' | '/admin' {
  if (pathname.startsWith('/admin')) {
    return '/admin';
  }
  return '/attendance';
}

export default function App() {
  const [route, setRoute] = useState<'/attendance' | '/admin'>(() =>
    normalizePath(window.location.pathname)
  );

  useEffect(() => {
    // Normalize root "/" to "/attendance" cleanly in URL bar without reload
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/attendance');
    }

    const handlePopState = () => {
      setRoute(normalizePath(window.location.pathname));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((targetPath: string) => {
    const normalized = normalizePath(targetPath);
    if (window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setRoute(normalized);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <ErrorBoundary>
      {route === '/admin' ? (
        <Suspense
          fallback={
            <div dir="rtl" className="min-h-screen bg-slate-50 flex items-center justify-center">
              <div className="flex items-center gap-3 text-slate-600 font-medium">
                <Loader2 className="h-5 w-5 animate-spin text-[#0F2744]" />
                <span>جاري تحميل لوحة التحكم...</span>
              </div>
            </div>
          }
        >
          <AdminPage onNavigate={navigate} />
        </Suspense>
      ) : (
        <AttendancePage onNavigate={navigate} />
      )}
    </ErrorBoundary>
  );
}
