import { useTranslation } from 'react-i18next';
import { Gift } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { InviteDialogHost } from './InviteDialogHost';
import { openInviteDialog } from './inviteDialogStore';
import { useInviteOffer } from './useInviteOffer';

/**
 * "Or get free cases": inviting offered as the free way next to paying, where the dentist has run out of cases (the out-of-cases pop-up and the blocked
 * export card). Paying works exactly as before; this only adds a second road. The line says WHEN the cases come ("You get 2 free cases when they export
 * their first case": the colleague registers, exports a first case or pays, the owner's choice), never "now". It draws nothing when invites are off, while
 * the data loads, and when there is nothing in it for the inviter (0 free cases or this month's limit reached): then it would not be a free way.
 */
export function OutOfCasesInvite({ className }: { className?: string }) {
  const { t } = useTranslation();
  const offer = useInviteOffer();
  if (!offer || offer.credits <= 0) return null;
  return (
    <div data-testid="out-of-cases-invite" className={cx('flex flex-col items-start gap-2', className)}>
      <p className="flex items-center gap-2 text-[14px] font-bold text-ink">
        <Gift className="size-4 shrink-0 text-reward-text" aria-hidden />
        {t('rewards.inviteMoment.quotaTitle')}
      </p>
      <p data-testid="out-of-cases-invite-text" className="text-[13.5px] leading-snug text-ink-2">
        {t('rewards.inviteMoment.quota', { count: offer.credits, when: t(`invite.whenThey_${offer.trigger}`) })}
      </p>
      <Button variant="secondary" data-testid="out-of-cases-invite-open" aria-haspopup="dialog" onClick={openInviteDialog}>
        {t('invite.title')}
      </Button>
      <InviteDialogHost data={offer.data} />
    </div>
  );
}
