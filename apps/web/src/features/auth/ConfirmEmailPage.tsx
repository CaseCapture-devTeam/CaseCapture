import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { api, isApiError } from './api';
import { messageFor } from './errors';
import { useSession } from './session';

type State = { kind: 'working' } | { kind: 'ok'; email: string } | { kind: 'taken' } | { kind: 'error'; message?: string };

/** One confirmation request per link: a token works once, so React re-running the effect must reuse the answer instead of asking again and getting "already used". */
const attempts = new Map<string, ReturnType<typeof api.confirmEmail>>();
function confirmOnce(token: string) {
  let p = attempts.get(token);
  if (!p) {
    p = api.confirmEmail(token);
    attempts.set(token, p);
  }
  return p;
}

/** Opened from the link in the "confirm your new email" mail. Works whether or not the dentist is signed in on this device. */
export default function ConfirmEmailPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const signedIn = useSession((s) => s.status === 'signedIn');
  const [state, setState] = useState<State>({ kind: 'working' });

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setState({ kind: 'error' });
      return;
    }
    setState({ kind: 'working' });
    confirmOnce(token)
      .then((res) => {
        if (cancelled) return;
        setState({ kind: 'ok', email: res.email });
        // A dentist who is signed in on this device sees the new address at once.
        void useSession.getState().refresh();
      })
      .catch((err) => {
        if (cancelled) return;
        if (isApiError(err) && err.code === 'email_taken') setState({ kind: 'taken' });
        else if (isApiError(err) && (err.code === 'offline' || err.code === 'rate_limited')) {
          // Not the link's fault: say what happened, and let a reload try the same link again.
          attempts.delete(token);
          setState({ kind: 'error', message: messageFor(t, err) });
        } else setState({ kind: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [token, t]);

  const next = (variant: 'primary' | 'secondary') => (
    <Link to={signedIn ? '/' : '/login'} className="w-full">
      <Button variant={variant} size="lg" className="w-full">
        {signedIn ? t('emailChange.confirm.continue') : t('emailChange.confirm.toLogin')}
      </Button>
    </Link>
  );

  return (
    <AuthLayout>
      <div aria-live="polite">
        {state.kind === 'working' && (
          <div className="flex flex-col items-start">
            <Loader2 className="mb-4 size-8 animate-spin text-accent" aria-hidden />
            <AuthHeading title={t('emailChange.confirm.title')} subtitle={t('emailChange.confirm.working')} />
          </div>
        )}
        {state.kind === 'ok' && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
              <CircleCheck className="size-6" aria-hidden />
            </span>
            <AuthHeading
              title={t('emailChange.confirm.okTitle')}
              subtitle={<Trans i18nKey="emailChange.confirm.ok" values={{ email: state.email }} components={{ b: <b dir="ltr" className="break-all font-bold" /> }} />}
            />
            {next('primary')}
          </div>
        )}
        {(state.kind === 'taken' || state.kind === 'error') && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
              <CircleAlert className="size-6" aria-hidden />
            </span>
            <AuthHeading
              title={state.kind === 'taken' ? t('emailChange.confirm.takenTitle') : t('emailChange.confirm.failTitle')}
              subtitle={state.kind === 'taken' ? t('emailChange.confirm.taken') : (state.message ?? t('emailChange.confirm.fail'))}
            />
            {next('secondary')}
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
