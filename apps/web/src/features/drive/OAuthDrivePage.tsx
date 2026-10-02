import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CloudAlert, LoaderCircle } from 'lucide-react';
import { Button, Card } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { driveAuth, type ConnectOutcome } from './auth';
import { afterDriveConnected } from './lifecycle';
import { useDrive } from './store';

type View = { kind: 'working' } | Exclude<ConnectOutcome, { kind: 'ok' }>;

const TEXT: Record<Exclude<View['kind'], 'working'>, [title: string, body: string, retry: boolean]> = {
  denied: ['drive.oauth.deniedTitle', 'drive.oauth.deniedBody', true],
  state_mismatch: ['drive.oauth.expiredTitle', 'drive.oauth.expiredBody', true],
  no_refresh: ['drive.oauth.noRefreshTitle', 'drive.oauth.noRefreshBody', true],
  scope_missing: ['drive.oauth.scopeTitle', 'drive.oauth.scopeBody', true],
  offline: ['drive.oauth.offlineTitle', 'drive.oauth.offlineBody', true],
  error: ['drive.oauth.errorTitle', 'drive.oauth.errorBody', true],
};

/**
 * `/oauth/drive`: where Google sends the dentist back. It tidies the address (the one-time code must not stay in the address bar
 * or history), finishes the connection, and returns the dentist to the page they were on.
 */
export default function OAuthDrivePage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [view, setView] = useState<View>({ kind: 'working' });
  const started = useRef(false);

  useEffect(() => {
    // React runs effects twice in development; the one-time secrets can only be used once.
    if (started.current) return;
    started.current = true;
    const search = window.location.search;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void (async () => {
      const outcome = await driveAuth.completeConnect(search);
      if (outcome.kind !== 'ok') {
        setView(outcome);
        return;
      }
      await afterDriveConnected(outcome.email);
      toast(t('drive.oauth.done'), { tone: 'ok' });
      nav(outcome.returnTo, { replace: true });
    })().catch(() => setView({ kind: 'error', code: 'unknown' }));
  }, [nav, t]);

  const retry = async () => {
    try {
      await useDrive.getState().connect('/settings/data');
    } catch {
      setView({ kind: 'error', code: 'unknown' });
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
      <Card className="w-full max-w-md p-6 text-center" role="status" aria-live="polite">
        {view.kind === 'working' ? (
          <>
            <LoaderCircle className="mx-auto size-8 animate-spin text-accent-text motion-reduce:animate-none" aria-hidden />
            <h1 className="mt-4 text-[17px] font-semibold text-ink">{t('drive.oauth.working')}</h1>
          </>
        ) : (
          <>
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
              <CloudAlert className="size-6" aria-hidden />
            </span>
            <h1 className="mt-4 text-[18px] font-bold text-ink">{t(TEXT[view.kind][0])}</h1>
            <p className="mx-auto mt-1.5 max-w-sm text-[14px] leading-relaxed text-ink-3">{t(TEXT[view.kind][1])}</p>
            <div className="mt-5 flex flex-col-reverse justify-center gap-2 sm:flex-row">
              <Button variant="secondary" onClick={() => nav('/settings/data', { replace: true })}>
                {t('drive.oauth.back')}
              </Button>
              {TEXT[view.kind][2] && (
                <Button variant="primary" onClick={() => void retry()}>
                  {t('drive.oauth.tryAgain')}
                </Button>
              )}
            </div>
          </>
        )}
      </Card>
    </main>
  );
}
