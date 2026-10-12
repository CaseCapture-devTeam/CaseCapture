import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Gift, X } from 'lucide-react';
import { kvGet, kvSet } from '@/storage/db';
import { Button, IconButton } from '@/ui/primitives';
import { InviteDialogHost } from '@/features/referral/InviteDialogHost';
import { openInviteDialog } from '@/features/referral/inviteDialogStore';
import { useInviteOffer } from '@/features/referral/useInviteOffer';

/** Never put in a backup (the `hero.` prefix, see `isDeviceOnlyKey`), but it follows the account as a synced preference (`features/prefs/flags.ts`): the time (ms) until which the invite line stays hidden. */
export const EXPORT_INVITE_HIDDEN_KEY = 'hero.exportInviteHiddenUntil';
/** Closing the line hides it on this device for a week. */
export const EXPORT_INVITE_HIDE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A small, calm line under the finished export files: "Happy with it? Invite a colleague. You get 2 free cases when they export their first case."
 * with an Invite button (it opens the shared invite pop-up) and a close button that hides it on this device for 7 days.
 *
 * The wording follows the owner's rule for WHEN the inviter's cases arrive (the colleague registers, exports a first case or makes a first payment:
 * `invite.whenThey_*`), never "now"; with nothing in it for the inviter (0 free cases, or this month's limit reached) it only says "Invite a colleague".
 * It draws nothing while the invite data loads, when the owner has invites off, and until the saved "hidden until" has been read, so it never
 * flashes. It sits after the files in the normal flow: it never covers them and never delays them.
 */
export function ExportInviteLine() {
  const { t } = useTranslation();
  const offer = useInviteOffer();
  const hiddenUntil = useLiveQuery(() => kvGet<number>(EXPORT_INVITE_HIDDEN_KEY, 0), [], undefined);
  const [closed, setClosed] = useState(false);
  if (!offer || hiddenUntil === undefined || closed || Date.now() < hiddenUntil) return null;

  const hide = () => {
    setClosed(true);
    void kvSet(EXPORT_INVITE_HIDDEN_KEY, Date.now() + EXPORT_INVITE_HIDE_MS).catch(() => undefined); // a failed save only means it comes back sooner
  };
  const line = offer.credits > 0 ? t('rewards.inviteMoment.afterExport', { count: offer.credits, when: t(`invite.whenThey_${offer.trigger}`) }) : t('rewards.inviteMoment.afterExportPlain');
  return (
    <div data-testid="export-invite" role="note" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface-2 py-2 ps-3 pe-1.5">
      <p className="flex min-w-0 flex-1 basis-56 items-start gap-2 text-[13.5px] leading-snug text-ink-2">
        <Gift className="mt-0.5 size-4 shrink-0 text-reward-text" aria-hidden />
        <span data-testid="export-invite-text">{line}</span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="secondary" size="sm" data-testid="export-invite-open" aria-haspopup="dialog" onClick={openInviteDialog}>
          {t('invite.title')}
        </Button>
        <IconButton label={t('rewards.inviteMoment.hide')} size="sm" data-testid="export-invite-hide" onClick={hide}>
          <X className="size-4" aria-hidden />
        </IconButton>
      </div>
      <InviteDialogHost data={offer.data} />
    </div>
  );
}
