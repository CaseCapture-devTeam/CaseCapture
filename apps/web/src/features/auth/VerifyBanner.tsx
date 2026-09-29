import { useTranslation } from 'react-i18next';
import { MailWarning } from 'lucide-react';
import { Button } from '@/ui/primitives';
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
