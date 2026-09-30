import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { Loading } from '@/ui/Loading';
import { Button, Card, EmptyState } from '@/ui/primitives';
import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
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
              <Link to="/">
                <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />}>
                  {t('console.backToApp')}
                </Button>
              </Link>
            }
          />
        </Card>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="grid min-h-dvh place-items-center bg-bg px-4">
        <div className="w-full max-w-md">
          <ErrorState error={new ApiError(0, error ?? 'unknown')} onRetry={() => void load()} />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
