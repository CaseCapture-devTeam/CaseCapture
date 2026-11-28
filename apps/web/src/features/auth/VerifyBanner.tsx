import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MailWarning, X } from 'lucide-react';
import { Button, IconButton } from '@/ui/primitives';
import { useEmailGate } from '@/features/sync/emailGate';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from './session';
import { useResendVerification } from './useResendVerification';

/** How long a closed reminder stays away on this device before it gently comes back. */
export const VERIFY_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
const snoozeKey = (userId: string) => `cc.verifySnooze.${userId}`;

/** True while the dentist's "close" on the reminder is still in force (per account, on this device). */
export function isVerifySnoozed(userId: string, now: number): boolean {
  try {
    const at = Number(localStorage.getItem(snoozeKey(userId)));
    return Number.isFinite(at) && at > 0 && now - at < VERIFY_SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * Gentle reminder at the top of the dashboard until the email is verified. It never blocks anything, and the dentist can
 * close it: it then stays away for a week on this device (Settings still shows the email as not verified).
 */
export function VerifyBanner() {
  const { t } = useTranslation();
  const verified = useSession((s) => s.user?.emailVerified);
  const userId = useSession((s) => s.user?.id);
  const online = useSession((s) => s.online);
  const required = useAppConfig((s) => s.config?.emailVerificationRequired);
  const { resend, busy } = useResendVerification();
  const [closed, setClosed] = useState(false);
  if (verified !== false || !userId || !required || closed || isVerifySnoozed(userId, Date.now())) return null;
  const close = () => {
    try {
      localStorage.setItem(snoozeKey(userId), String(Date.now()));
    } catch {
      /* private mode: it is closed for this visit only */
    }
    setClosed(true);
  };
  return (
    <div role="status" className="mb-5 flex flex-col gap-3 rounded-[var(--radius)] border border-line bg-warn-soft p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-start gap-2.5 text-[14px] font-medium leading-snug text-ink">
        <MailWarning className="mt-px size-5 shrink-0 text-warn" aria-hidden />
        {t('account.banner')}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" loading={busy} disabled={!online} onClick={() => void resend()} className="flex-1 sm:flex-none">
          {t('account.bannerResend')}
        </Button>
        <IconButton label={t('account.bannerClose')} onClick={close}>
          <X className="size-[18px]" />
        </IconButton>
      </div>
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
