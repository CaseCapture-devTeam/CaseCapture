import { useState } from 'react';
import * as RMenu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { CloudCheck, CloudOff, CloudUpload, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useDriveAvailable } from '@/features/drive/available';
import { isProblemStatus, useDrive, type DriveState } from '@/features/drive/store';
import { syncNow, useSyncStatus } from './engine';

type State = 'syncing' | 'offline' | 'waiting' | 'synced';

const ICON = { syncing: LoaderCircle, offline: CloudOff, waiting: CloudUpload, synced: CloudCheck } as const;

/** Colours of the small pill, per place it sits: the dark side rail or a light bar. Offline is always the warning colour. */
const PILL: Record<'rail' | 'surface', Record<State, string>> = {
  rail: {
    synced: 'text-rail-text',
    waiting: 'bg-rail-active text-white',
    syncing: 'text-rail-text',
    offline: 'bg-warn-soft text-warn',
  },
  surface: {
    synced: 'text-ink-3',
    waiting: 'bg-accent-soft text-accent-text',
    syncing: 'text-ink-3',
    offline: 'bg-warn-soft text-warn',
  },
};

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
 */
export function SyncIndicator({
  tone = 'surface',
  iconOnly,
  side = 'bottom',
  className,
}: {
  tone?: 'rail' | 'surface';
  iconOnly?: boolean;
  side?: 'top' | 'bottom';
  className?: string;
}) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  useTick(30_000);
  const online = useSession((s) => s.online);
  const { pending, syncing, lastSyncAt, lastError } = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const driveOn = useDriveAvailable();
  const drive = useDrive();
  const driveText = driveOn ? driveLine(drive, t, rel) : null;
  const driveProblem = driveOn && isProblemStatus(drive.status);

  const state: State = syncing || busy ? 'syncing' : !online ? 'offline' : pending > 0 ? 'waiting' : 'synced';
  const Icon = ICON[state];
  const label =
    state === 'syncing' ? t('sync.syncing') : state === 'offline' ? t('sync.offline') : state === 'waiting' ? t('sync.waiting', { count: pending }) : t('sync.synced');

  const detail =
    state === 'offline'
      ? t('sync.offlineBody')
      : lastError && pending > 0
        ? t('sync.errorBody')
        : pending > 0
          ? t('sync.waitingBody', { count: pending })
          : t('sync.syncedBody');

  const run = async () => {
    setBusy(true);
    try {
      await syncNow();
    } finally {
      setBusy(false);
    }
  };

  return (
    <RMenu.Root>
      <RMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`${t('sync.title')}: ${label}${driveProblem && driveText ? `. ${driveText}` : ''}`}
          className={cx('relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl', className)}
        >
          <span
            className={cx(
              'inline-flex items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition-colors duration-150',
              iconOnly ? 'size-8' : 'h-8 px-2.5',
              PILL[tone][state],
            )}
          >
            <Icon className={cx('size-4 shrink-0', state === 'syncing' && 'animate-spin motion-reduce:animate-none')} aria-hidden />
            {!iconOnly && label}
          </span>
          {driveProblem && <span data-drive-warning aria-hidden className="absolute end-1 top-1.5 size-2.5 rounded-full border border-surface bg-warn" />}
        </button>
      </RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          side={side}
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-[var(--z-popover)] w-72 max-w-[calc(100vw-24px)] rounded-xl border border-line bg-surface p-4 shadow-lg data-[state=open]:animate-[menu-in_140ms_ease-out]"
        >
          <div className="flex items-start gap-3" role="status">
            <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', state === 'offline' ? 'bg-warn-soft text-warn' : 'bg-surface-2 text-ink-2')}>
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
          <p className="mt-3 text-[12.5px] font-medium text-ink-3">{lastSyncAt ? t('sync.lastSynced', { when: rel(lastSyncAt) }) : t('sync.neverSynced')}</p>
          <RMenu.Item asChild onSelect={(e) => e.preventDefault()}>
            <Button
              variant="secondary"
              className="mt-3 w-full !h-11"
              loading={busy || syncing}
              disabled={!online}
              icon={!(busy || syncing) ? <RefreshCw className="size-4" /> : undefined}
              onClick={() => void run()}
            >
              {t('sync.syncNow')}
            </Button>
          </RMenu.Item>
          <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-snug text-ink-3">
            <ShieldCheck className="mt-px size-3.5 shrink-0 text-ok" aria-hidden />
            {t('sync.privacy')}
          </p>
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}
