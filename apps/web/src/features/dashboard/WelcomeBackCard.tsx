import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CloudDownload, MonitorSmartphone, Plus } from 'lucide-react';
import { Button, Card, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { driveHint, isolateText } from '@/features/drive/account';
import { useDriveAvailable } from '@/features/drive/available';
import { recordDismissal, recordMirror, useOfferState } from '@/features/drive/offer';
import { useDrive } from '@/features/drive/store';
import { greetParts } from '@/features/hero/CasesHero';
import { welcomeBackCollapsed, type WelcomeBackState } from './welcomeBack';

type CardState = Exclude<WelcomeBackState, 'none'>;

/** "Dr. Ahmed" from the dentist's saved name (the same "Dr." handling as the Home greeting), or null when no name is set. */
export function welcomeName(doctor: string, ar: boolean): string | null {
  const full = greetParts('', doctor, ar).name;
  if (!full) return null;
  const [title, first] = full.split(/\s+/);
  return first ? `${title} ${first}` : null;
}

/** A quiet block with the size of the card, shown while Home cannot tell yet what to say (so nothing flashes and nothing jumps). */
export function WelcomeBackSkeleton() {
  const { t } = useTranslation();
  const bar = 'rounded bg-line animate-pulse motion-reduce:animate-none';
  return (
    <Card className="mt-8 min-h-[22rem] p-6 sm:p-8 md:min-h-[24rem]" role="status" aria-busy="true" aria-label={t('drive.welcomeBack.loading')} data-welcome-back-skeleton>
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 pt-8">
        <div className="size-14 rounded-2xl bg-surface-2" />
        <div className={cx(bar, 'h-5 w-2/3')} />
        <div className={cx(bar, 'h-3.5 w-full')} />
        <div className={cx(bar, 'h-3.5 w-4/5')} />
        <div className="mt-2 h-12 w-48 rounded-xl bg-surface-2" />
      </div>
    </Card>
  );
}

/**
 * The card that replaces "Your first case is two minutes away" for a dentist who signs in on a new device and already has cases:
 *  - connect:   "Welcome back": the cases are in the dentist's Google Drive; one button connects this device and brings them here
 *  - bringing:  a progress bar while they come in (the cases appear in the grid under the card as they arrive)
 *  - elsewhere: the cases are on another device and the account does not use Google Drive: where they are and how to bring them
 * It is a calm card on the page, never a pop-up. "Not now" on the connect card leaves one quiet line (information, not a nag).
 */
export function WelcomeBackCard({ state, casesElsewhere, onNewCase }: { state: CardState; casesElsewhere: number | null; onNewCase: () => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const doctor = useSettings((s) => s.doctor);
  const user = useSession((s) => s.user);
  const connect = useDrive((s) => s.connect);
  const restore = useDrive((s) => s.restore);
  const available = useDriveAvailable();
  const offer = useOfferState();
  const [busy, setBusy] = useState(false);

  const name = welcomeName(doctor, ar);
  const hint = driveHint(user);
  const count = casesElsewhere !== null && casesElsewhere > 0 ? casesElsewhere : null;

  // The first time the connect card is on screen counts as "asked" on this device (the same note the old pop-up kept).
  const asked = !!offer && offer.mirrorAt !== null;
  useEffect(() => {
    if (state === 'connect' && offer && !asked) void recordMirror(false).catch(() => undefined);
  }, [state, offer, asked]);

  const go = async () => {
    setBusy(true);
    try {
      // Leaves for Google (with the account pre-selected); the dentist comes back to Home and the cases start to come in.
      await connect(undefined, { intent: 'mirror' });
    } catch {
      toast(t('drive.connectFailed'), { tone: 'error' });
      setBusy(false);
    }
  };

  // "Not now": noted as asked first (a no-op when the note is already there), so the dismissal is always the later of the two and the card collapses.
  const notNow = async () => {
    await recordMirror(false).catch(() => undefined);
    await recordDismissal().catch(() => undefined);
  };

  const connectButton = (label: string) => (
    <Button variant="primary" size="lg" loading={busy} icon={!busy ? <CloudDownload className="size-5" aria-hidden /> : undefined} onClick={() => void go()} data-welcome-back-connect>
      {label}
    </Button>
  );
  const startNew = (label: string) => (
    <Button variant="ghost" className="min-h-11" icon={<Plus className="size-4" aria-hidden />} onClick={onNewCase} data-welcome-back-new>
      {label}
    </Button>
  );

  if (state === 'connect' && welcomeBackCollapsed(offer)) {
    return (
      <button
        type="button"
        onClick={() => void go()}
        disabled={busy}
        data-welcome-back-quiet
        className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-[14.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft disabled:opacity-60"
      >
        <CloudDownload className="size-[18px] shrink-0" aria-hidden />
        <span dir="auto">{t('drive.welcomeBack.quiet')}</span>
      </button>
    );
  }

  const Icon = state === 'elsewhere' ? MonitorSmartphone : CloudDownload;
  const titleId = `welcome-back-${state}`;

  let title: string;
  let body: string | null = null;
  if (state === 'connect') {
    title = name ? t('drive.welcomeBack.titleName', { name }) : t('drive.welcomeBack.title');
    const email = hint ? isolateText(hint) : null;
    body =
      count !== null
        ? email
          ? t('drive.welcomeBack.connectBody', { count, email })
          : t('drive.welcomeBack.connectBodyNoEmail', { count })
        : email
          ? t('drive.welcomeBack.connectBodyNoCount', { email })
          : t('drive.welcomeBack.connectBodyBare');
  } else if (state === 'bringing') {
    title = t('drive.welcomeBack.bringingTitle');
  } else {
    title = t('drive.welcomeBack.elsewhereTitle', { count: count ?? 0 });
    body = t('drive.welcomeBack.elsewhereBody');
  }

  return (
    <Card as="section" className="mt-8 p-6 sm:p-8" aria-labelledby={titleId} data-welcome-back={state}>
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:gap-5">
        <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <Icon className="size-7" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[18px] font-bold text-ink" dir="auto">
            {title}
          </h2>
          {body && (
            <p className="mt-1.5 max-w-[62ch] text-[14.5px] leading-relaxed text-ink-3" dir="auto">
              {body}
            </p>
          )}

          {state === 'connect' && (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                {connectButton(t('drive.welcomeBack.connect'))}
                <Button variant="ghost" size="lg" disabled={busy} onClick={() => void notNow()} data-welcome-back-not-now>
                  {t('drive.welcomeBack.notNow')}
                </Button>
              </div>
              <div className="mt-1">{startNew(t('drive.welcomeBack.startNew'))}</div>
            </>
          )}

          {state === 'bringing' && <BringingProgress restore={restore} />}

          {state === 'elsewhere' && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {available && connectButton(t('drive.welcomeBack.connectHere'))}
              <Link
                to="/settings/data"
                className="inline-flex min-h-11 items-center rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink transition-colors duration-150 hover:border-line-strong hover:bg-surface-2"
                data-welcome-back-import
              >
                {t('drive.welcomeBack.importFile')}
              </Link>
              {startNew(t('dashboard.newCase'))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function BringingProgress({ restore }: { restore: { done: number; total: number } | null }) {
  const { t } = useTranslation();
  const known = restore !== null && restore.total > 0;
  const pct = known ? Math.min(100, Math.round((restore.done / restore.total) * 100)) : 0;
  const text = known ? t('drive.welcomeBack.progress', { done: restore.done, count: restore.total }) : t('drive.welcomeBack.bringingLooking');
  return (
    <div className="mt-5 max-w-md">
      <div
        role="progressbar"
        aria-label={t('drive.welcomeBack.bringingTitle')}
        aria-valuemin={0}
        aria-valuemax={known ? restore.total : 100}
        aria-valuenow={known ? restore.done : undefined}
        aria-valuetext={text}
        className="relative h-2 overflow-hidden rounded-full bg-surface-2"
      >
        {known ? (
          <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${pct}%` }} />
        ) : (
          <div className="bar-indeterminate absolute inset-y-0 start-0 w-2/5 rounded-full bg-accent" />
        )}
      </div>
      <p className="mt-2 text-[13.5px] font-medium text-ink-2 tnum" dir="auto">
        {text}
      </p>
      <p className="mt-1 text-[13px] leading-snug text-ink-3">{t('drive.welcomeBack.bringingNote')}</p>
    </div>
  );
}
