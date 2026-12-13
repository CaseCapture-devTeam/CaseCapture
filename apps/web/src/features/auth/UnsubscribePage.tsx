import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Loader2, MailX } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { AuthHeading, AuthLayout } from './AuthLayout';
import { api } from './api';

type State = { kind: 'working' } | { kind: 'ok' } | { kind: 'error' };

/**
 * One request per link while the page is open (React may run the effect twice in development). Asking twice is harmless (the server
 * answers the same), but one request is calmer. A failed attempt is forgotten so "Try again" really tries again.
 */
const attempts = new Map<string, Promise<void>>();
function unsubscribeOnce(token: string): Promise<void> {
  let p = attempts.get(token);
  if (!p) {
    p = api.unsubscribe(token).then(
      () => undefined,
      (err) => {
        attempts.delete(token);
        throw err;
      },
    );
    attempts.set(token, p);
  }
  return p;
}

/**
 * Opened from the unsubscribe link at the bottom of a marketing email. Public: no sign-in, works on any device. Turning tips and offers
 * back on needs a sign-in (Settings), so a stranger holding the link can never subscribe someone.
 */
export default function UnsubscribePage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>({ kind: 'working' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setState({ kind: 'error' });
      return;
    }
    setState({ kind: 'working' });
    unsubscribeOnce(token).then(
      () => !cancelled && setState({ kind: 'ok' }),
      // A bad link and a lost connection both end here; the sentence covers both and offers "Try again".
      () => !cancelled && setState({ kind: 'error' }),
    );
    return () => {
      cancelled = true;
    };
  }, [token, round]);

  return (
    <AuthLayout>
      <div aria-live="polite">
        {state.kind === 'working' && (
          <div className="flex flex-col items-start">
            <Loader2 className="mb-4 size-8 animate-spin text-accent" aria-hidden />
            <AuthHeading title={t('auth.unsubscribe.title')} subtitle={t('auth.unsubscribe.working')} />
          </div>
        )}
        {state.kind === 'ok' && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-ok-soft text-ok">
              <CircleCheck className="size-6" aria-hidden />
            </span>
            <AuthHeading title={t('auth.unsubscribe.okTitle')} subtitle={t('auth.unsubscribe.ok')} />
            <p className="mb-5 flex items-start gap-2 text-[13.5px] leading-snug text-ink-2">
              <MailX className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
              {t('auth.unsubscribe.undoHint')}
            </p>
            <Link to="/settings" className="w-full">
              <Button variant="secondary" size="lg" className="w-full">
                {t('auth.unsubscribe.undo')}
              </Button>
            </Link>
          </div>
        )}
        {state.kind === 'error' && (
          <div className="flex flex-col items-start">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
              <CircleAlert className="size-6" aria-hidden />
            </span>
            <AuthHeading title={t('auth.unsubscribe.failTitle')} subtitle={t('auth.unsubscribe.fail')} />
            <div className="flex w-full flex-col gap-2">
              {token && (
                <Button variant="primary" size="lg" className="w-full" onClick={() => setRound((n) => n + 1)}>
                  {t('auth.unsubscribe.retry')}
                </Button>
              )}
              <Link to="/settings" className="w-full">
                <Button variant="secondary" size="lg" className="w-full">
                  {t('auth.unsubscribe.undo')}
                </Button>
              </Link>
            </div>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
