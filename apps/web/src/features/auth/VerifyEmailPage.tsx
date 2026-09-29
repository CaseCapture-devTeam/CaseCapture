import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { api } from './api';
import { messageFor } from './errors';
import { useSession } from './session';

type State = { kind: 'working' } | { kind: 'ok' } | { kind: 'error'; message: string };

/**
 * One verification request per link: a token works once, so React re-running the effect (dev double-mount,
 * language change) must reuse the answer instead of sending it again and getting "already used".
 */
const attempts = new Map<string, Promise<void>>();
function verifyOnce(token: string): Promise<void> {
  let p = attempts.get(token);
  if (!p) {
    p = api.verifyEmail(token).then(() => undefined);
    attempts.set(token, p);
  }
  return p;
}

/** Opened from the link in the verification email. Works whether or not the dentist is signed in on this device. */
export default function VerifyEmailPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const signedIn = useSession((s) => s.status === 'signedIn');
  const [state, setState] = useState<State>({ kind: 'working' });

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setState({ kind: 'error', message: t('auth.errors.invalid_token') });
      return;
    }
    setState({ kind: 'working' });
    verifyOnce(token)
      .then(() => {
        if (cancelled) return;
        setState({ kind: 'ok' });
        // If this dentist is signed in here, pull the fresh "verified" flag so the reminder banner disappears.
        void useSession.getState().refresh();
      })
      .catch((err) => !cancelled && setState({ kind: 'error', message: messageFor(t, err) }));
    return () => {
      cancelled = true;
    };
  }, [token, t]);

  return (
    <AuthLayout>
      <div aria-live="polite">
        {state.kind === 'working' && (
          <div className="flex flex-col items-start">
            <Loader2 className="mb-4 size-8 animate-spin text-accent" aria-hidden />
            <AuthHeading title={t('auth.verify.title')} subtitle={t('auth.verify.working')} />
          </div>
        )}
        {state.kind === 'ok' && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
              <CircleCheck className="size-6" aria-hidden />
            </span>
            <AuthHeading title={t('auth.verify.okTitle')} subtitle={t('auth.verify.ok')} />
            <Link to={signedIn ? '/' : '/login'} className="w-full">
              <Button variant="primary" size="lg" className="w-full">
                {signedIn ? t('auth.verify.continue') : t('auth.verify.toLogin')}
              </Button>
            </Link>
          </div>
        )}
        {state.kind === 'error' && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
              <CircleAlert className="size-6" aria-hidden />
            </span>
            <AuthHeading title={t('auth.verify.failTitle')} subtitle={state.message} />
            <Link to={signedIn ? '/' : '/login'} className="w-full">
              <Button variant="secondary" size="lg" className="w-full">
                {signedIn ? t('auth.verify.continue') : t('auth.verify.toLogin')}
              </Button>
            </Link>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
