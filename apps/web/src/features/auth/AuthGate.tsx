import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clock, WifiOff } from 'lucide-react';
import { Loading } from '@/ui/Loading';
import { BrandLogo } from '@/ui/BrandLogo';
import { Button } from '@/ui/primitives';
import { ToastHost } from '@/ui/overlays';
import { useSession } from './session';
import { CONSOLE_HOME, landingFor, markLanded, shouldLandInConsole } from './landing';
import { useLogout } from './useLogout';

/**
 * Only lets the app through when a dentist is signed in. Remembers where they were heading.
 * A staff account that opens the app (or the site) at "/" for the first time in this page load is sent to the Owner Console;
 * after that "/" is Home as before (see landing.ts), so "Back to app" never bounces.
 */
export function AuthGate({ children }: { children: (userId: string) => ReactNode }) {
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id);
  const role = useSession((s) => s.user?.role);
  const loc = useLocation();
  const signedIn = status === 'signedIn';
  const toConsole = signedIn && shouldLandInConsole(role, loc.pathname);
  // Marked after the screen is drawn (not while rendering), so a repeated render can never swallow the redirect.
  useEffect(() => {
    if (signedIn) markLanded();
  }, [signedIn]);

  if (status === 'booting') return <Loading full />;
  if (status === 'signedOut') return <Navigate to="/login" replace state={{ from: `${loc.pathname}${loc.search}` }} />;
  if (status === 'locked') return <LockedScreen />;
  if (toConsole) return <Navigate to={CONSOLE_HOME} replace />;
  return <>{children(userId ?? '')}</>;
}

/** Sign-in screens: someone who is already in goes straight to where they were heading (staff: the Owner Console). */
export function PublicOnly({ children }: { children: ReactNode }) {
  const status = useSession((s) => s.status);
  const role = useSession((s) => s.user?.role);
  const loc = useLocation();
  if (status === 'booting') return <Loading full />;
  if (status === 'signedIn') {
    const from = (loc.state as { from?: unknown } | null)?.from;
    // Only in-app paths are followed (anything else falls back to home); staff with nowhere in particular to go open the console.
    return <Navigate to={landingFor(role, from)} replace />;
  }
  // Toasts live here too, so "Logged out" can be shown on the login screen after leaving the app.
  return (
    <>
      {children}
      <ToastHost />
    </>
  );
}

/** Offline time is up (or the device clock looks wrong): ask for one connection, nothing more. */
function LockedScreen() {
  const { t } = useTranslation();
  const reason = useSession((s) => s.lockReason);
  const refresh = useSession((s) => s.refresh);
  const status = useSession((s) => s.status);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const logout = useLogout();
  const Icon = reason === 'clock_rollback' ? Clock : WifiOff;

  const retry = async () => {
    setBusy(true);
    setFailed(false);
    await refresh();
    setBusy(false);
    // If the session is still locked after a refresh, it did not get through (offline, or the clock is still wrong).
    if (useSession.getState().status === 'locked') setFailed(true);
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
      <main className="w-full max-w-[460px] rounded-[var(--radius)] border border-line bg-surface p-7 text-center shadow-md sm:p-9">
        <BrandLogo variant="full" className="mx-auto mb-7 h-9 w-auto" />
        <span className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-warn-soft text-warn">
          <Icon className="size-7" aria-hidden />
        </span>
        <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-ink">{t('auth.locked.title')}</h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{reason === 'clock_rollback' ? t('auth.locked.clockBody') : t('auth.locked.graceBody')}</p>
        <p className="mt-3 text-[13.5px] font-medium text-ink-2">{t('auth.locked.safe')}</p>
        <div role="status" aria-live="polite" className="min-h-6">
          {failed && status === 'locked' && <p className="mt-3 text-[13.5px] font-medium text-danger">{t('auth.locked.stillOffline')}</p>}
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="primary" size="lg" loading={busy} onClick={() => void retry()} className="w-full">
            {t('auth.locked.retry')}
          </Button>
          <Button variant="ghost" size="lg" onClick={logout} className="w-full">
            {t('auth.locked.logout')}
          </Button>
        </div>
      </main>
      <ToastHost />
    </div>
  );
}
