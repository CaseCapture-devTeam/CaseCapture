import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, LockKeyhole, LogOut } from 'lucide-react';
import { isStaff } from '@casecapture/shared';
import { Loading } from '@/ui/Loading';
import { Button, Card, EmptyState } from '@/ui/primitives';
import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useLogout } from '@/features/auth/useLogout';
import { useAdmin } from './access';
import { MfaEnrol } from './MfaEnrol';
import { ErrorState } from './ui/States';

/**
 * Decides what the console shows for the signed-in staff member:
 *  - the mandatory two-step login set-up while it is not switched on,
 *  - a friendly "no access" page if the server refuses the account,
 *  - the console itself once `/v1/admin/me` has said who they are and what they may do.
 */
export function AdminGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const status = useAdmin((s) => s.status);
  const error = useAdmin((s) => s.error);
  const load = useAdmin((s) => s.load);
  const setupFlag = useSession((s) => s.mfaSetupRequired);
  const userId = useSession((s) => s.user?.id);
  const staff = useSession((s) => (s.user ? isStaff(s.user.role) : false));
  const logout = useLogout();

  // Load once per signed-in account; a different account starts from scratch.
  useEffect(() => {
    useAdmin.getState().reset();
    if (!useSession.getState().mfaSetupRequired) void load();
    return () => useAdmin.getState().reset();
  }, [userId, load]);

  if (setupFlag || status === 'mfa_setup') return <MfaEnrol />;
  if (status === 'idle' || status === 'loading') return <Loading full />;
  if (status === 'forbidden') {
    return (
      <div className="grid min-h-dvh place-items-center bg-bg px-4">
        <Card className="w-full max-w-md">
          <EmptyState
            icon={<LockKeyhole className="size-6" aria-hidden />}
            title={t('console.noAccess.title')}
            body={error === 'forbidden' ? t('console.noAccess.staffOnly') : t('console.noAccess.body')}
            action={
              // A staff account has no dentist app to go back to; a dentist who typed /admin does.
              staff ? (
                <Button variant="secondary" icon={<LogOut className="size-4 rtl:-scale-x-100" aria-hidden />} onClick={logout}>
                  {t('account.logout')}
                </Button>
              ) : (
                <Link to="/">
                  <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />}>
                    {t('console.backToApp')}
                  </Button>
                </Link>
              )
            }
          />
        </Card>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="grid min-h-dvh place-items-center bg-bg px-4">
        <div className="flex w-full max-w-md flex-col items-center gap-2">
          <div className="w-full">
            <ErrorState error={new ApiError(0, error ?? 'unknown')} onRetry={() => void load()} />
          </div>
          {staff && (
            <Button variant="ghost" icon={<LogOut className="size-4 rtl:-scale-x-100" aria-hidden />} onClick={logout}>
              {t('account.logout')}
            </Button>
          )}
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
