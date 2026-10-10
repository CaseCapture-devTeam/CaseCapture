import { useEffect, useState } from 'react';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, CirclePause, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useDriveAvailable } from '@/features/drive/available';
import { SyncResultLine, useDriveSyncNow } from '@/features/drive/SyncNow';
import { isConnectedStatus, isProblemStatus, useDrive, type DriveState } from '@/features/drive/store';
import { useEmailGate } from './emailGate';
import { syncNow, useSyncStatus } from './engine';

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

/** The syncing words only appear once syncing has lasted this long (a quick sync would just flicker). */
export const QUIET_SYNCING_AFTER_MS = 2000;

/** The second line of the details: how the Google Drive backup is doing (null when it is not available or not connected). */
function driveLine(d: Pick<DriveState, 'status' | 'lastBackupAt' | 'progress' | 'restore'>, t: (key: string, o?: Record<string, unknown>) => string, rel: (ts: number) => string): string | null {
  switch (d.status) {
    case 'idle':
      return d.lastBackupAt ? t('drive.indicatorOk', { when: rel(d.lastBackupAt) }) : t('drive.indicatorNever');
    case 'restoring':
      return d.restore ? t('drive.indicatorRestoringProgress', { done: d.restore.done, total: d.restore.total }) : t('drive.indicatorRestoring');
    case 'backing_up':
      return d.progress ? t('drive.indicatorBackingUpProgress', { done: d.progress.done, total: d.progress.total }) : t('drive.indicatorBackingUp');
    case 'paused_offline':
      return t('drive.indicatorOffline');
    case 'paused_pictures':
      return t('drive.indicatorPictures');
    case 'error_auth':
      return t('drive.indicatorAuth');
    case 'error_full':
      return t('drive.indicatorFull');
    case 'error':
      return t('drive.indicatorError');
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
  const [busy, setBusy] = useState(false);
  const driveOn = useDriveAvailable();
  const drive = useDrive();
  const driveText = driveOn ? driveLine(drive, t, rel) : null;
  const driveProblem = driveOn && isProblemStatus(drive.status);
  // A newer copy of a case waits in Google Drive (it is open on this device): not a plain "all synced" until it has come in.
  const newerHeld = driveOn && isConnectedStatus(drive.status) && drive.restoreHeld > 0;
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
  const state: State = quiet
    ? syncingNow && syncedLong
      ? 'syncing'
      : !online
        ? 'offline'
        : paused
          ? 'paused'
          : pending > 0 || newerHeld
            ? 'waiting'
            : driveProblem
              ? 'backup'
              : 'synced'
    : syncingNow
      ? 'syncing'
      : !online
        ? 'offline'
        : pending > 0 || newerHeld
          ? 'waiting'
          : 'synced';
  const Icon = ICON[state];
  const label =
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
          : state === 'waiting'
            ? pending > 0
              ? t('sync.waiting', { count: pending })
              : t('sync.newerWaiting')
            : state === 'backup'
              ? t('sync.backupIssue')
              : t('sync.synced');

  const detail =
    state === 'offline'
      ? t('sync.offlineBody')
      : state === 'paused'
        ? t('sync.pausedBody')
        : state === 'backup'
          ? t('sync.backupIssueBody')
          : lastError && pending > 0
            ? t('sync.errorBody')
            : pending > 0
              ? t('sync.waitingBody', { count: pending })
              : newerHeld
                ? t('drive.restore.held', { count: drive.restoreHeld })
                : t('sync.syncedBody');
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
      <RMenu.Root>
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
                <div className="text-[14px] font-bold text-ink">{label}</div>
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
            <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-snug text-ink-3">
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
