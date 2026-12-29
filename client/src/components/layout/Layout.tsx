import { Suspense, useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from '../../lib/router';
import { Loader2 } from '../../lib/icons';
import { Sidebar } from './Sidebar';
import { PageErrorBoundary } from '../ui/PageErrorBoundary';

function PageLoader() {
  return (
    <div className="flex items-center justify-center h-64">
      <Loader2 className="w-8 h-8 animate-spin text-app-text-muted" />
    </div>
  );
}

export function Layout() {
  const { pathname, search, hash } = useLocation();
  const navigationType = useNavigationType();
  const previousPathname = useRef(pathname);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const pathnameChanged = previousPathname.current !== pathname;
    previousPathname.current = pathname;
    if (pathnameChanged && navigationType !== 'REPLACE') {
      mainRef.current?.focus();
    }
  }, [pathname, navigationType]);

  return (
    <div className="dynamic-viewport-height flex bg-app-bg overflow-hidden">
      <a
        href="#main"
        className="fixed top-3 left-16 z-60 rounded-md bg-app-card px-4 py-2 text-app-text opacity-0 pointer-events-none focus:opacity-100 focus:pointer-events-auto md:left-3"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <Sidebar />
      <main ref={mainRef} id="main" tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto safe-area-bottom">
        <div className="md:hidden h-14" /> {/* Spacer for mobile hamburger */}
        <PageErrorBoundary resetKey={pathname + search + hash}>
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </PageErrorBoundary>
      </main>
    </div>
  );
}
