import { useTranslation } from 'react-i18next';
import { MailWarning } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { useEmailGate } from '@/features/sync/emailGate';
import { useSession } from './session';
import { useResendVerification } from './useResendVerification';

/** Gentle reminder at the top of the dashboard until the email is verified. It never blocks anything. */
export function VerifyBanner() {
  const { t } = useTranslation();
  const verified = useSession((s) => s.user?.emailVerified);
  const online = useSession((s) => s.online);
  const { resend, busy } = useResendVerification();
  if (verified !== false) return null;
  return (
    <div role="status" className="mb-5 flex flex-col gap-3 rounded-[var(--radius)] border border-line bg-warn-soft p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-start gap-2.5 text-[14px] font-medium leading-snug text-ink">
        <MailWarning className="mt-px size-5 shrink-0 text-warn" aria-hidden />
        {t('account.banner')}
      </p>
      <Button variant="secondary" loading={busy} disabled={!online} onClick={() => void resend()} className="w-full sm:w-auto">
        {t('account.bannerResend')}
      </Button>
    </div>
  );
}

/**
 * Shown across the whole app when the owner requires a verified email and the server has refused to sync because of it.
 * Syncing stays paused (nothing is retried) until the dentist verifies; their cases keep working on this device meanwhile.
 */
export function SyncPausedBanner() {
  const { t } = useTranslation();
  const blocked = useEmailGate((s) => s.blocked);
  const verified = useSession((s) => s.user?.emailVerified);
  const online = useSession((s) => s.online);
  const refresh = useSession((s) => s.refresh);
  const { resend, busy } = useResendVerification();
  if (!blocked || verified) return null;
  return (
    <div role="alert" className="flex flex-col gap-3 border-b border-warn/30 bg-warn-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5">
        <MailWarning className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <div>
          <p className="text-[14.5px] font-bold text-ink">{t('account.syncPausedTitle')}</p>
          <p className="text-[13.5px] leading-snug text-ink-2">{t('account.syncPausedBody')}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button variant="secondary" disabled={!online} onClick={() => void refresh()}>
          {t('account.syncPausedCheck')}
        </Button>
        <Button variant="primary" loading={busy} disabled={!online} onClick={() => void resend()}>
          {t('account.bannerResend')}
        </Button>
      </div>
    </div>
  );
}
