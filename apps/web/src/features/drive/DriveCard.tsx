import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, CloudCheck, CloudDownload, CloudOff, CloudUpload, FolderOpen, Info, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert, Unplug } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { Button, Card, SectionTitle, Switch, cx } from '@/ui/primitives';
import { confirmDialogWithOption, toast } from '@/ui/overlays';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { trackFeature } from '@/features/sync/caseEvents';
import { useDriveAvailable } from './available';
import { useAccountUsesDrive } from './account';
import { DriveDevices } from './DriveDevices';
import { DriveSelfCheck } from './DriveSelfCheck';
import type { OutputFormat } from '@/domain/types';
import { DRIVE_EXPORT_FORMATS, afterToggle, normalizeDriveFormats } from './exportFormats';
import { loadExportsRootLink, useExportRecords } from './exports';
import { countPendingPhotos } from './fullPhotos';
import { recordSettingsVisit } from './offer';
import { isConnectedStatus, useDrive } from './store';

/**
 * Settings → Data & privacy: the Google Drive backup. Renders nothing at all when the backup is not available (plan, owner
 * switch, or no Google client id). Every state has its own text: checking, disconnected, connected (idle, backing up with a
 * progress bar, offline), and the three problems (reconnect, Drive full, retrying). A connected card also has the
 * "Restore from Google Drive" button, a progress line while cases are brought in ("Restoring 4 of 42…"), and when Drive was
 * last checked for cases from other devices.
 */
export function DriveCard() {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  useTick(30_000);
  const available = useDriveAvailable();
  const online = useSession((s) => s.online);
  const { status, ready, lastBackupAt, pendingCount, progress, email, lastError, restore, tidy, lastRestoreAt, restoreUnreadable, restoreHeld } = useDrive();
  const connect = useDrive((s) => s.connect);
  const disconnect = useDrive((s) => s.disconnect);
  const backupNow = useDrive((s) => s.backupNow);
  const restoreNow = useDrive((s) => s.restoreNow);
  const accountUsesDrive = useAccountUsesDrive();
  const [busy, setBusy] = useState<'connect' | 'disconnect' | 'backup' | 'restore' | null>(null);
  const saveExports = useSettings((s) => s.driveSaveExports);
  const exportFormats = useSettings((s) => s.driveExportFormats);
  const exportsLink = useExportRecords((s) => s.rootLink);
  // The folder is learned by the first backup pass of a session: look again when a pass has finished.
  useEffect(() => {
    void loadExportsRootLink();
  }, [lastBackupAt]);
  // The dentist opened Settings > Data themselves: offers that had stopped for good may come back (see offer.ts).
  useEffect(() => {
    if (available) void recordSettingsVisit().catch(() => undefined);
  }, [available]);

  if (!available) return null;

  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<void>, failText?: string) => {
    setBusy(kind);
    try {
      await work();
    } catch {
      if (failText) toast(failText, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const onConnect = () => run('connect', () => connect(), t('drive.connectFailed'));
  const onBackup = () => run('backup', () => backupNow());
  const onRestore = () =>
    run('restore', async () => {
      const r = await restoreNow();
      // The "N cases arrived" message comes from the restore itself; here only the answer for "nothing to bring in".
      if (r && r.restored === 0 && r.removed === 0 && r.unreadable === 0 && r.offered === null) toast(t('drive.restore.upToDate'), { tone: 'ok' });
    });
  const onDisconnect = async () => {
    // Photos that are still small previews can only be completed from Drive: say so before the connection is removed.
    const previews = await countPendingPhotos();
    // The account keeps saying "backs up to Google Drive" (so the dentist's other devices keep offering to connect) unless this box is ticked.
    const { ok, checked } = await confirmDialogWithOption({
      title: t('drive.disconnectTitle'),
      body: previews > 0 ? `${t('drive.disconnectBody')} ${t('drive.restore.disconnectPhotos', { count: previews })}` : t('drive.disconnectBody'),
      confirmLabel: t('drive.disconnect'),
      danger: true,
      option: accountUsesDrive ? { label: t('drive.mirror.forgetOption') } : undefined,
    });
    if (!ok) return;
    await run('disconnect', async () => {
      await disconnect({ forgetAccount: checked });
      toast(t('drive.disconnectDone'), { tone: 'ok' });
    });
  };

  const connected = isConnectedStatus(status);
  const backingUp = status === 'backing_up';
  const restoring = status === 'restoring';
  const busyNow = backingUp || restoring;
  const tidying = backingUp && tidy !== null;
  const shown = restoring ? restore : tidying ? tidy : progress;

  return (
    <Card as="section" className="p-4 sm:p-5" aria-labelledby="drive-title" data-drive-card data-drive-status={status}>
      <SectionTitle title={<span id="drive-title">{t('drive.title')}</span>} />

      {!ready ? (
        <p className="flex items-center gap-2 text-[14px] text-ink-3" role="status">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('drive.checking')}
        </p>
      ) : status === 'disconnected' ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Badge icon={CloudUpload} tone="accent" />
            <p className="max-w-[60ch] text-[14px] leading-relaxed text-ink-2">{t('drive.explain')}</p>
          </div>
          <Button variant="primary" icon={<CloudUpload className="size-4" aria-hidden />} loading={busy === 'connect'} onClick={() => void onConnect()}>
            {t('drive.connect')}
          </Button>
        </div>
      ) : status === 'error_auth' ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <Problem title={t('drive.errorAuthTitle')} body={t('drive.errorAuthBody')} />
          <Button variant="primary" icon={<CloudUpload className="size-4" aria-hidden />} loading={busy === 'connect'} onClick={() => void onConnect()}>
            {t('drive.reconnect')}
          </Button>
        </div>
      ) : connected ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Badge icon={status === 'paused_offline' || status === 'paused_pictures' ? CloudOff : restoring ? CloudDownload : backingUp ? CloudUpload : CloudCheck} tone={status === 'idle' ? 'ok' : 'accent'} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-ink" dir="auto">
                {email ?? t('drive.accountUnknown')}
              </div>
              <div className="text-[13px] text-ink-3" role="status" aria-live="polite">
                {restoring
                  ? restore
                    ? t('drive.restoringProgress', { done: restore.done, total: restore.total })
                    : t('drive.restoreChecking')
                  : tidying
                    ? t('drive.tidyingProgress', { done: tidy.done, total: tidy.total })
                    : backingUp
                      ? progress
                        ? t('drive.backingUpProgress', { done: progress.done, total: progress.total })
                        : t('drive.backingUp')
                      : lastBackupAt
                        ? t('drive.lastBackup', { when: rel(lastBackupAt) })
                        : t('drive.neverBackedUp')}
                {!busyNow && pendingCount > 0 && <span> · {t('drive.waiting', { count: pendingCount })}</span>}
              </div>
              {!busyNow && lastRestoreAt && <div className="text-[12.5px] text-ink-3">{t('drive.restore.lastChecked', { when: rel(lastRestoreAt) })}</div>}
            </div>
          </div>

          {busyNow && (
            <div
              role="progressbar"
              aria-label={restoring ? t('drive.restoring') : tidying ? t('drive.tidyingLabel') : t('drive.progressLabel')}
              aria-valuemin={0}
              aria-valuemax={shown?.total ?? undefined}
              aria-valuenow={shown ? shown.done : undefined}
              className="h-2 overflow-hidden rounded-full bg-surface-3"
            >
              <div
                className={cx('h-full rounded-full bg-accent transition-[width] duration-200 ease-out motion-reduce:transition-none', !shown && 'w-1/3 animate-pulse motion-reduce:animate-none')}
                style={shown ? { width: `${Math.round((shown.done / Math.max(1, shown.total)) * 100)}%` } : undefined}
              />
            </div>
          )}

          {status === 'paused_offline' && <Note icon={CloudOff} text={t('drive.offline')} />}
          {status === 'paused_pictures' && <Note icon={CloudOff} text={t('drive.picturesWaiting')} />}
          {status === 'error_full' && <Problem title={t('drive.errorFullTitle')} body={t('drive.errorFullBody')} />}
          {status === 'error' && <Problem title={t('drive.errorTitle')} body={lastError === 'some_cases_failed' ? t('drive.errorSome') : t('drive.errorBody')} />}
          {restoreUnreadable > 0 && !busyNow && <Note icon={Info} text={t('drive.restore.unreadable', { count: restoreUnreadable })} />}
          {restoreHeld > 0 && !busyNow && <Note icon={Info} text={t('drive.restore.held', { count: restoreHeld })} />}

          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <Switch
              id="drive-save-exports"
              checked={saveExports}
              onChange={(v) => useSettings.getState().patch({ driveSaveExports: v })}
              label={t('drive.autoSave')}
            />
            {saveExports && <ExportKinds picked={normalizeDriveFormats(exportFormats)} />}
            <p className="text-[12.5px] leading-snug text-ink-3">{t('drive.autoSaveHint')}</p>
            {exportsLink && (
              <div>
                <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" aria-hidden />} onClick={() => window.open(exportsLink, '_blank', 'noopener')}>
                  {t('drive.openExports')}
                </Button>
              </div>
            )}
          </div>

          <DriveDevices />

          <DriveSelfCheck disabled={!online || busyNow} />

          <details className="group border-t border-line pt-3" data-drive-more>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[13.5px] font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 transition-transform duration-150 group-open:rotate-90 rtl:rotate-180 rtl:group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
              {t('drive.moreOptions')}
            </summary>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                variant="secondary"
                icon={<RefreshCw className="size-4" aria-hidden />}
                loading={busy === 'backup' || backingUp}
                disabled={!online || restoring}
                onClick={() => void onBackup()}
              >
                {t('drive.backupNow')}
              </Button>
              <Button
                variant="secondary"
                icon={<CloudDownload className="size-4" aria-hidden />}
                loading={busy === 'restore' || restoring}
                disabled={!online || backingUp}
                onClick={() => void onRestore()}
              >
                {t('drive.restore.button')}
              </Button>
            </div>
          </details>

          <div>
            <Button variant="ghost" icon={<Unplug className="size-4" aria-hidden />} loading={busy === 'disconnect'} onClick={() => void onDisconnect()}>
              {t('drive.disconnect')}
            </Button>
          </div>
        </div>
      ) : null}

      {ready && (status === 'disconnected' || connected) && <p className="mt-4 text-[13px] leading-relaxed text-ink-2">{t('drive.twoThings')}</p>}

      {ready && (
        <p className="mt-4 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
          {t('drive.privacy')}
        </p>
      )}
    </Card>
  );
}

/**
 * Under the switch: which kinds of export file the automatic save sends. A labelled group of three checkboxes; unticking the last one turns the
 * switch off and ticks all three again (see afterToggle). Photos and the case backup are not part of this choice.
 */
function ExportKinds({ picked }: { picked: OutputFormat[] }) {
  const { t } = useTranslation();
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby="drive-export-kinds-hint" data-drive-export-kinds>
      <legend className="mb-0.5 p-0 text-[13.5px] font-semibold text-ink-2">{t('drive.formatsTitle')}</legend>
      <div className="flex flex-col">
        {DRIVE_EXPORT_FORMATS.map((f) => (
          <label key={f} className="flex min-h-11 cursor-pointer select-none items-center gap-3 text-[14px] font-medium text-ink">
            <input
              type="checkbox"
              name="drive-export-kind"
              value={f}
              checked={picked.includes(f)}
              onChange={(e) => {
                useSettings.getState().patch(afterToggle(picked, f, e.target.checked));
                void trackFeature('drive_export_formats');
              }}
              className="size-[18px] shrink-0 rounded accent-[var(--accent)]"
            />
            {t(`exportPage.${f}`)}
          </label>
        ))}
      </div>
      <p id="drive-export-kinds-hint" className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
        {t('drive.formatsHint')}
      </p>
    </fieldset>
  );
}

function Badge({ icon: Icon, tone }: { icon: typeof CloudUpload; tone: 'accent' | 'ok' }) {
  return (
    <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl', tone === 'ok' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

function Problem({ title, body }: { title: string; body: string }) {
  return (
    <div role="alert" className="flex min-w-0 items-start gap-3 rounded-xl bg-warn-soft p-3 text-warn">
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="text-[14px] font-bold">{title}</div>
        <p className="mt-0.5 text-[13px] leading-snug">{body}</p>
      </div>
    </div>
  );
}

function Note({ icon: Icon, text }: { icon: typeof CloudOff; text: string }) {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-[13px] leading-snug text-warn">
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}
