import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { cx } from '@/ui/primitives';
import { useDrive, type DriveSyncResult } from './store';

/**
 * "Sync now" for the Google Drive copy: one full pass right now. The same logic serves the Drive card in Settings and the sync
 * status popover, so both show the same progress and the same answer.
 */

/** An answer is worth showing for a couple of minutes; after that the button is just a button again. */
export const SYNC_RESULT_SHOWN_MS = 2 * 60 * 1000;

export function useDriveSyncNow() {
  const syncNow = useDrive((s) => s.syncNow);
  const status = useDrive((s) => s.status);
  const lastSync = useDrive((s) => s.lastSync);
  const online = useSession((s) => s.online);
  const [started, setStarted] = useState(false);
  const [, expire] = useState(0);
  // An answer fades away by itself after a couple of minutes (no timer at all while there is no answer).
  useEffect(() => {
    if (!lastSync) return;
    const left = SYNC_RESULT_SHOWN_MS - (Date.now() - lastSync.at);
    if (left <= 0) return;
    const id = window.setTimeout(() => expire((n) => n + 1), left + 50);
    return () => window.clearTimeout(id);
  }, [lastSync]);
  // A pass of the automatic kind counts too: one pass at a time, so the button waits for it.
  const running = started || status === 'backing_up' || status === 'restoring';
  const run = async () => {
    setStarted(true);
    try {
      await syncNow();
    } finally {
      setStarted(false);
    }
  };
  const fresh = lastSync && Date.now() - lastSync.at < SYNC_RESULT_SHOWN_MS ? lastSync : null;
  return { run, running, online, result: running ? null : fresh, failed: fresh?.kind === 'error' && !running };
}

/** The plain answer: "Up to date", "3 cases arrived", or what went wrong. Announced politely to screen readers. */
export function SyncResultLine({ result, className }: { result: DriveSyncResult | null; className?: string }) {
  const { t } = useTranslation();
  return (
    <p role="status" aria-live="polite" data-drive-sync-result={result?.kind ?? 'none'} className={cx('min-h-5 text-[13px] leading-snug', result?.kind === 'error' ? 'text-warn' : 'text-ink-3', className)}>
      {result && (
        <span className="inline-flex items-start gap-1.5">
          {result.kind === 'error' ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />}
          <span>{result.kind === 'up_to_date' ? t('drive.sync.upToDate') : result.kind === 'arrived' ? t('drive.sync.arrived', { count: result.count }) : t(`drive.sync.error.${result.reason}`)}</span>
        </span>
      )}
    </p>
  );
}
