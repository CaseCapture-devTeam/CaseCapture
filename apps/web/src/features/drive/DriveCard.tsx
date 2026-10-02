import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudCheck, CloudOff, CloudUpload, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert, Unplug } from 'lucide-react';
import { Button, Card, SectionTitle, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useDriveAvailable } from './available';
import { isConnectedStatus, useDrive } from './store';

/**
 * Settings → Data & privacy: the Google Drive backup. Renders nothing at all when the backup is not available (plan, owner
 * switch, or no Google client id). Every state has its own text: checking, disconnected, connected (idle, backing up with a
 * progress bar, offline), and the three problems (reconnect, Drive full, retrying).
 */
export function DriveCard() {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  useTick(30_000);
  const available = useDriveAvailable();
  const online = useSession((s) => s.online);
  const { status, ready, lastBackupAt, pendingCount, progress, email, lastError } = useDrive();
  const connect = useDrive((s) => s.connect);
  const disconnect = useDrive((s) => s.disconnect);
  const backupNow = useDrive((s) => s.backupNow);
  const [busy, setBusy] = useState<'connect' | 'disconnect' | 'backup' | null>(null);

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
  const onDisconnect = async () => {
    const ok = await confirmDialog({ title: t('drive.disconnectTitle'), body: t('drive.disconnectBody'), confirmLabel: t('drive.disconnect'), danger: true });
    if (!ok) return;
    await run('disconnect', async () => {
      await disconnect();
      toast(t('drive.disconnectDone'), { tone: 'ok' });
    });
  };

  const connected = isConnectedStatus(status);
  const backingUp = status === 'backing_up';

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
            <Badge icon={status === 'paused_offline' ? CloudOff : backingUp ? CloudUpload : CloudCheck} tone={status === 'idle' ? 'ok' : 'accent'} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-ink" dir="auto">
                {email ?? t('drive.accountUnknown')}
              </div>
              <div className="text-[13px] text-ink-3" role="status" aria-live="polite">
                {backingUp
                  ? progress
                    ? t('drive.backingUpProgress', { done: progress.done, total: progress.total })
                    : t('drive.backingUp')
                  : lastBackupAt
                    ? t('drive.lastBackup', { when: rel(lastBackupAt) })
                    : t('drive.neverBackedUp')}
                {!backingUp && pendingCount > 0 && <span> · {t('drive.waiting', { count: pendingCount })}</span>}
              </div>
            </div>
          </div>

          {backingUp && (
            <div
              role="progressbar"
              aria-label={t('drive.progressLabel')}
              aria-valuemin={0}
              aria-valuemax={progress?.total ?? undefined}
              aria-valuenow={progress ? progress.done : undefined}
              className="h-2 overflow-hidden rounded-full bg-surface-3"
            >
              <div
                className={cx('h-full rounded-full bg-accent transition-[width] duration-200 ease-out motion-reduce:transition-none', !progress && 'w-1/3 animate-pulse motion-reduce:animate-none')}
                style={progress ? { width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` } : undefined}
              />
            </div>
          )}

          {status === 'paused_offline' && <Note icon={CloudOff} text={t('drive.offline')} />}
          {status === 'error_full' && <Problem title={t('drive.errorFullTitle')} body={t('drive.errorFullBody')} />}
          {status === 'error' && <Problem title={t('drive.errorTitle')} body={lastError === 'some_cases_failed' ? t('drive.errorSome') : t('drive.errorBody')} />}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<RefreshCw className="size-4" aria-hidden />}
              loading={busy === 'backup' || backingUp}
              disabled={!online}
              onClick={() => void onBackup()}
            >
              {t('drive.backupNow')}
            </Button>
            <Button variant="ghost" icon={<Unplug className="size-4" aria-hidden />} loading={busy === 'disconnect'} onClick={() => void onDisconnect()}>
              {t('drive.disconnect')}
            </Button>
          </div>
        </div>
      ) : null}

      {ready && (
        <p className="mt-4 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
          {t('drive.privacy')}
        </p>
      )}
    </Card>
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
