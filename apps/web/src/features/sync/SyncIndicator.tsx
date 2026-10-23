import { useEffect, useState } from 'react';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { Link, useInRouterContext } from 'react-router-dom';
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, CirclePause, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useDriveAvailable } from '@/features/drive/available';
import { SyncResultLine, useDriveSyncNow } from '@/features/drive/SyncNow';
import { lookAtDriveNow } from '@/features/drive/beat';
import { isConnectedStatus, isProblemStatus, useDrive, type DriveState } from '@/features/drive/store';
import { useLive } from '@/features/live/store';
import { useEmailGate } from './emailGate';
import { syncNow, useSyncStatus } from './engine';
import { headlineOf, type Headline } from './headline';
import { unsentReasonOf } from './unsentReason';

/** `paused` (email not verified) and `backup` (a Google Drive problem) only ever show in the quiet form. */
type State = 'syncing' | 'offline' | 'paused' | 'waiting' | 'backup' | 'synced';
type Tone = 'rail' | 'surface' | 'onDark';

const ICON = { syncing: LoaderCircle, offline: CloudOff, paused: CirclePause, waiting: CloudUpload, backup: CloudAlert, synced: CloudCheck } as const;

/** Something needs the dentist's attention: always the warning colour (or, on the navy box, white on dark glass with an amber ring). */
const WARN = 'bg-warn-soft text-warn';
/** On the navy box the cream warning pill is only ~3.3:1, so it is white text on dark glass; the amber ring and icon are graphics (3:1). */
const WARN_ON_DARK = 'bg-rail/55 text-white ring-1 ring-reward/80';
const BUSY_ON_DARK = 'bg-white/15 text-white ring-1 ring-white/40';

/** Colours of the small pill, per place it sits: the dark side rail, a light bar or the navy hero box. */
const PILL: Record<Tone, Record<State, string>> = {
  rail: {
    synced: 'text-rail-text',
    waiting: 'bg-rail-active text-white',
    syncing: 'text-rail-text',
    offline: WARN,
    paused: WARN,
    backup: WARN,
  },
  surface: {
    synced: 'text-ink-3',
    waiting: 'bg-accent-soft text-accent-text',
    syncing: 'text-ink-3',
    offline: WARN,
    paused: WARN,
    backup: WARN,
  },
  onDark: {
    synced: 'text-white/75',
    waiting: BUSY_ON_DARK,
    syncing: BUSY_ON_DARK,
    offline: WARN_ON_DARK,
    paused: WARN_ON_DARK,
    backup: WARN_ON_DARK,
  },
};

/** Which icon and colour each thing the panel can say gets. */
const KIND_STATE: Record<Headline['kind'], State> = {
  unsent: 'waiting',
  waiting: 'waiting',
  held: 'waiting',
  other_tab: 'waiting',
  drive_timeout: 'backup',
  drive_down: 'backup',
  drive_problem: 'backup',
  server: 'backup',
  stale: 'backup',
  synced: 'synced',
};

/** Where the "Sync details" screen is (see SyncDetailsPage). */
export const SYNC_DETAILS_PATH = '/settings/sync';

/** Is this tab on screen? (A hidden tab is not expected to look at Google Drive, so an old look is no problem there.) */
function useTabVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}

/** The "Details" link. Inside the app it is a router link; a bare page without a router (tests) gets a plain link. */
function DetailsLink({ className }: { className: string }) {
  const { t } = useTranslation();
  const inRouter = useInRouterContext();
  return inRouter ? (
    <Link to={SYNC_DETAILS_PATH} className={className}>
      {t('sync.details')}
    </Link>
  ) : (
    <a href={SYNC_DETAILS_PATH} className={className}>
      {t('sync.details')}
    </a>
  );
}

/** The syncing words only appear once syncing has lasted this long (a quick sync would just flicker). */
export const QUIET_SYNCING_AFTER_MS = 2000;

/** The second line of the details: how the Google Drive backup is doing (null when it is not available or not connected). */
function driveLine(d: Pick<DriveState, 'status' | 'lastBackupAt' | 'progress' | 'restore' | 'lastError'>, t: (key: string, o?: Record<string, unknown>) => string, rel: (ts: number) => string): string | null {
  switch (d.status) {
    case 'idle':
      return d.lastBackupAt ? t('drive.indicatorOk', { when: rel(d.lastBackupAt) }) : t('drive.indicatorNever');
    case 'restoring':
      return d.restore ? t('drive.indicatorRestoringProgress', { done: d.restore.done, total: d.restore.total }) : t('drive.indicatorRestoring');
    case 'backing_up':
      return d.progress ? t('drive.indicatorBackingUpProgress', { done: d.progress.done, total: d.progress.total }) : t('drive.indicatorBackingUp');
    case 'paused_offline':
      return d.lastError === 'our_server' ? t('drive.indicatorOurServer') : t('drive.indicatorOffline');
    case 'paused_pictures':
      return t('drive.indicatorPictures');
    case 'error_auth':
      return t('drive.indicatorAuth');
    case 'error_full':
      return t('drive.indicatorFull');
    case 'error':
      return d.lastError === 'timeout' ? t('drive.indicatorTimeout') : d.lastError === 'our_server_timeout' ? t('drive.indicatorOurServer') : t('drive.indicatorError');
    default:
      return null;
  }
}

/**
 * Small status pill: "All synced" / "3 waiting" / "Syncing…" / "Offline". Tapping it opens the details with a
 * "Sync now" button. `iconOnly` shrinks it to the icon (narrow rail, phone editor bar).
 *
 * `quiet` is the phone's form: when all is synced it is just a muted cloud-check icon with no words; words appear only when
 * something needs attention: "Offline", "3 waiting", "Syncing…" (only after about 2 seconds of syncing), "Paused" (the email is
 * not verified, so syncing is on hold) or "Backup issue" (a Google Drive problem). Precedence: syncing (after 2 s), offline,
 * paused, waiting, backup issue, synced. A visually hidden polite status line repeats the state so a change is announced.
 * `tone="onDark"` is for the navy hero box. `align` is which edge of the button the details open from.
 */
export function SyncIndicator({
  tone = 'surface',
  iconOnly,
  quiet = false,
  side = 'bottom',
  align = 'start',
  className,
}: {
  tone?: Tone;
  iconOnly?: boolean;
  quiet?: boolean;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  className?: string;
}) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  useTick(30_000);
  const online = useSession((s) => s.online);
  const unverified = useSession((s) => !s.user?.emailVerified);
  const gateBlocked = useEmailGate((s) => s.blocked);
  const { pending, syncing, lastSyncAt, lastError } = useSyncStatus();
  const liveState = useLive((s) => s.state);
  const [busy, setBusy] = useState(false);
  const driveOn = useDriveAvailable();
  const drive = useDrive();
  const driveText = driveOn ? driveLine(drive, t, rel) : null;
  const driveProblem = driveOn && isProblemStatus(drive.status);
  // With Google Drive connected, "Sync now" also runs one full Drive pass (what is new there comes in, then what is new here goes up).
  const driveConnected = driveOn && isConnectedStatus(drive.status);
  const driveSync = useDriveSyncNow();
  const driveRunning = driveConnected && driveSync.running;

  // Quiet form: "Syncing…" shows only once syncing has lasted a while; a short one shows whatever comes next.
  // Cases coming in from Google Drive count as syncing, with their own words ("Bringing your cases 3/12"); a hand-pressed "Sync now" keeps "Syncing…".
  const driveRestoring = driveConnected && (drive.status === 'restoring' || drive.restore !== null);
  const bringing = driveOn && (drive.restoreWanted || (driveRestoring && (drive.restore !== null || !busy)));
  const syncingNow = syncing || busy || driveRestoring || (driveOn && drive.restoreWanted);
  const [syncedLong, setSyncedLong] = useState(false);
  useEffect(() => {
    if (!quiet || !syncingNow) {
      setSyncedLong(false);
      return;
    }
    const id = window.setTimeout(() => setSyncedLong(true), QUIET_SYNCING_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [quiet, syncingNow]);

  const paused = gateBlocked && unverified;
  // What is true right now, in order of importance (see headline.ts). "All synced" only when nothing is waiting, the last pass had no problem and
  // the last look at Google Drive is under 10 minutes old.
  const visible = useTabVisible();
  const lastLookAt = Math.max(drive.lastLookAt ?? 0, drive.lastRestoreAt ?? 0) || null;
  const headline = headlineOf({
    // (A dead sign-in counts: it is a problem to show, not "no Drive".)
    driveConnected: driveConnected || (driveOn && drive.status === 'error_auth'),
    driveStatus: drive.status,
    driveLastError: drive.lastError,
    driveUnsent: drive.pendingCount,
    heldCases: drive.restoreHeld,
    lastLookAt,
    serverPending: pending,
    serverLastError: lastError,
    now: Date.now(),
    online,
    visible,
  });
  const kindState = KIND_STATE[headline.kind];
  const state: State = quiet
    ? syncingNow && syncedLong
      ? 'syncing'
      : !online
        ? 'offline'
        : paused
          ? 'paused'
          : kindState
    : syncingNow
      ? 'syncing'
      : !online
        ? 'offline'
        : kindState;
  const Icon = ICON[state];
  // The small pill: short words. The panel: the full line.
  const pillLabel = (h: Headline): string => {
    switch (h.kind) {
      case 'unsent':
        return t('sync.short.unsent', { count: h.count });
      case 'waiting':
        return t('sync.waiting', { count: h.count });
      case 'held':
        return t('sync.newerWaiting');
      case 'other_tab':
        return t('sync.short.otherTab');
      case 'drive_timeout':
        return t('sync.short.driveTimeout');
      case 'drive_down':
        return t('sync.short.driveDown');
      case 'drive_problem':
        return t('sync.backupIssue');
      case 'server':
        return t('sync.short.server');
      case 'stale':
        return t('sync.short.stale');
      default:
        return t('sync.synced');
    }
  };
  const headlineText = (h: Headline): string => {
    switch (h.kind) {
      case 'unsent':
        return t('sync.headline.unsent', { count: h.count });
      case 'held':
        return t('sync.headline.held');
      case 'other_tab':
        return t('sync.headline.otherTab');
      case 'drive_timeout':
        return t('sync.headline.driveTimeout');
      case 'drive_down':
        return t('sync.headline.driveDown');
      case 'server':
        return t('sync.headline.server');
      case 'stale':
        return h.at ? t('sync.headline.stale', { when: rel(h.at) }) : t('sync.headline.neverChecked');
      default:
        return pillLabel(h);
    }
  };
  const stateLabel =
    state === 'syncing'
      ? bringing
        ? drive.restore && drive.restore.total > 0
          ? t('sync.bringing', { done: drive.restore.done, total: drive.restore.total })
          : t('sync.bringingNoTotal')
        : t('sync.syncing')
      : state === 'offline'
        ? t('sync.offline')
        : state === 'paused'
          ? t('sync.paused')
          : null;
  const label = stateLabel ?? pillLabel(headline);
  const headlineLine = stateLabel ?? headlineText(headline);

  const kindBody = (h: Headline): string => {
    switch (h.kind) {
      case 'unsent': {
        const why = unsentReasonOf({ online, status: drive.status, lastError: drive.lastError, pending: drive.pendingCount, pendingText: drive.pendingTextCount });
        return why ? t(`sync.reason.${why}`) : t('sync.body.unsent');
      }
      case 'waiting':
        return lastError ? t('sync.errorBody') : t('sync.waitingBody', { count: h.count });
      case 'held':
        return t('drive.restore.held', { count: h.count });
      case 'other_tab':
        return t('sync.body.otherTab');
      case 'drive_timeout':
        return t('sync.body.driveTimeout');
      case 'drive_down':
        return t('sync.body.driveDown');
      case 'drive_problem':
        return t('sync.backupIssueBody');
      case 'server':
        return t('sync.body.server');
      case 'stale':
        return t('sync.body.stale');
      default:
        return t('sync.syncedBody');
    }
  };
  const detail = state === 'offline' ? t('sync.offlineBody') : state === 'paused' ? t('sync.pausedBody') : kindBody(headline);
  const attention = state === 'offline' || state === 'paused' || state === 'backup';

  const run = async () => {
    setBusy(true);
    try {
      await Promise.all([syncNow(), driveConnected ? driveSync.run() : undefined]);
    } finally {
      setBusy(false);
    }
  };

  // All synced in the quiet form: only the icon, no words.
  const iconShown = iconOnly || (quiet && state === 'synced');

  return (
    <>
      <RMenu.Root
        onOpenChange={(open) => {
          // Opening the panel while the last look is old is a good moment to look (quietly, once); the answer replaces the headline.
          if (open && headline.kind === 'stale' && driveConnected) lookAtDriveNow({ ifOlderThanMs: 30_000, why: 'panel' });
        }}
      >
        <RMenu.Trigger asChild>
          <button
            type="button"
            data-sync-state={quiet ? state : undefined}
            aria-label={`${t('sync.title')}: ${label}${driveProblem && driveText ? `. ${driveText}` : ''}`}
            className={cx('relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl', className)}
          >
            <span
              className={cx(
                'inline-flex items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition-colors duration-150',
                iconShown ? 'size-8' : 'h-8 px-2.5',
                PILL[tone][state],
              )}
            >
              <Icon className={cx('size-4 shrink-0', state === 'syncing' && 'animate-spin motion-reduce:animate-none', tone === 'onDark' && attention && 'text-reward')} aria-hidden />
              {!iconShown && label}
            </span>
            {driveProblem && (
              <span data-drive-warning aria-hidden className={cx('absolute end-1 top-1.5 size-2.5 rounded-full border', tone === 'onDark' ? 'border-rail bg-reward' : 'border-surface bg-warn')} />
            )}
          </button>
        </RMenu.Trigger>
        <RMenu.Portal>
          <RMenu.Content
            side={side}
            align={align}
            sideOffset={6}
            collisionPadding={12}
            className="z-[var(--z-popover)] w-72 max-w-[calc(100vw-24px)] rounded-xl border border-line bg-surface p-4 shadow-lg data-[state=open]:animate-[menu-in_140ms_ease-out]"
          >
            <div className="flex items-start gap-3" role="status">
              <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', attention ? WARN : 'bg-surface-2 text-ink-2')}>
                <Icon className={cx('size-[18px]', state === 'syncing' && 'animate-spin motion-reduce:animate-none')} aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-ink">{headlineLine}</div>
                <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{detail}</p>
              </div>
            </div>
            {driveText && (
              <p data-drive-line className={cx('mt-2 text-[12.5px] font-medium', driveProblem ? 'text-warn' : 'text-ink-3')}>
                {driveText}
              </p>
            )}
            {driveConnected && driveSync.result && <SyncResultLine result={driveSync.result} className="mt-1 !min-h-0 font-medium" />}
            <p className="mt-3 text-[12.5px] font-medium text-ink-3">{lastSyncAt ? t('sync.lastSynced', { when: rel(lastSyncAt) }) : t('sync.neverSynced')}</p>
            <p data-live-line={liveState} className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-medium text-ink-3">
              <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', liveState === 'open' ? 'bg-ok' : 'bg-ink-3/50')} />
              {t(`live.panel.${liveState === 'open' ? 'open' : liveState === 'off' ? 'off' : 'retry'}`)}
            </p>
            <RMenu.Item asChild onSelect={(e) => e.preventDefault()}>
              <Button
                variant="secondary"
                className="mt-3 w-full !h-11"
                loading={busy || syncing || driveRunning}
                disabled={!online}
                icon={!(busy || syncing || driveRunning) ? <RefreshCw className="size-4" /> : undefined}
                onClick={() => void run()}
                data-drive-sync-now={driveConnected ? '' : undefined}
              >
                {driveConnected && driveSync.failed ? t('drive.sync.retry') : t('sync.syncNow')}
              </Button>
            </RMenu.Item>
            <RMenu.Item asChild>
              <DetailsLink className="mt-1 inline-flex h-11 w-full items-center justify-center rounded-xl text-[13px] font-semibold text-accent-text transition-colors duration-150 hover:bg-surface-2 focus-visible:bg-surface-2" />
            </RMenu.Item>
            <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-snug text-ink-3">
              <ShieldCheck className="mt-px size-3.5 shrink-0 text-ok" aria-hidden />
              {t('sync.privacy')}
            </p>
          </RMenu.Content>
        </RMenu.Portal>
      </RMenu.Root>
      {/* The quiet form shows no words when all is well, so the state is also said (politely) for screen readers. */}
      {quiet && (
        <span role="status" aria-live="polite" data-testid="sync-status" className="sr-only">
          {label}
        </span>
      )}
    </>
  );
}
