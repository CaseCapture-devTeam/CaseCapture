import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CloudAlert, LoaderCircle } from 'lucide-react';
import { Button, Card } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { trackFeature } from '@/features/sync/caseEvents';
import { driveAuth, type ConnectIntent, type ConnectOutcome } from './auth';
import { driveHint, sameEmail } from './account';
import { afterDriveConnected } from './lifecycle';
import { useDrive } from './store';

/** The dentist connected a Google account that is not the one their cases are in: they choose which one counts. */
interface WrongAccount {
  kind: 'wrong_account';
  email: string;
  hint: string;
  returnTo: string;
  intent: ConnectIntent | null;
}
type View = { kind: 'working' } | WrongAccount | Exclude<ConnectOutcome, { kind: 'ok' }>;

const TEXT: Record<Exclude<View['kind'], 'working' | 'wrong_account'>, [title: string, body: string, retry: boolean]> = {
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
      // The account already says which Google account its cases are in: a different one is the dentist's call, and nothing starts before they make it.
      const hint = driveHint(useSession.getState().user);
      if (hint && outcome.email && !sameEmail(hint, outcome.email)) {
        setView({ kind: 'wrong_account', email: outcome.email, hint, returnTo: outcome.returnTo, intent: outcome.intent ?? null });
        return;
      }
      await finish(outcome.email, outcome.returnTo, outcome.intent === 'mirror');
    })().catch(() => setView({ kind: 'error', code: 'unknown' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once (see `started`)
  }, []);

  /** Start the backup. `restore`: the dentist asked for their cases in "Your cases are in your Google Drive", so they come in without another question. */
  const finish = async (email: string | null, returnTo: string, restore: boolean, mirror = restore) => {
    await afterDriveConnected(email, { restore });
    // Anonymous counts: a connection finished; and, when it came from "Your cases are in your Google Drive", that this was a second device joining.
    void trackFeature('drive_connect');
    if (mirror) void trackFeature('drive_mirror_join');
    // Coming from "Your cases are in your Google Drive" the cases are on their way in: say that, not "backed up" (nothing is being backed up yet).
    toast(restore ? t('drive.oauth.doneBringing') : t('drive.oauth.done'), { tone: 'ok' });
    nav(returnTo, { replace: true });
  };

  /** "Use {{hint}}": forget this connection and go to Google again, with the account of the cases pre-selected. */
  const chooseHint = async (w: WrongAccount) => {
    try {
      await driveAuth.disconnect();
      await useDrive.getState().connect(w.returnTo, w.intent ? { intent: w.intent } : undefined);
    } catch {
      setView({ kind: 'error', code: 'unknown' });
    }
  };

  /** "Keep {{email}}": this account counts from now on (the connection tells the account the new e-mail). */
  const keepEmail = async (w: WrongAccount) => {
    try {
      await finish(w.email, w.returnTo, false, w.intent === 'mirror');
    } catch {
      setView({ kind: 'error', code: 'unknown' });
    }
  };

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
        ) : view.kind === 'wrong_account' ? (
          <>
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
              <CloudAlert className="size-6" aria-hidden />
            </span>
            <h1 className="mt-4 text-[18px] font-bold text-ink">{t('drive.mirror.wrongTitle')}</h1>
            <p className="mx-auto mt-1.5 max-w-sm text-[14px] leading-relaxed text-ink-3">{t('drive.mirror.wrongBody')}</p>
            <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row" data-drive-wrong-account>
              <Button variant="secondary" size="lg" className="max-w-full" onClick={() => void keepEmail(view)} data-drive-keep>
                <span className="truncate" dir="auto">
                  {t('drive.mirror.keepEmail', { email: view.email })}
                </span>
              </Button>
              <Button variant="primary" size="lg" className="max-w-full" onClick={() => void chooseHint(view)} data-drive-use-hint>
                <span className="truncate" dir="auto">
                  {t('drive.mirror.useHint', { hint: view.hint })}
                </span>
              </Button>
            </div>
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
