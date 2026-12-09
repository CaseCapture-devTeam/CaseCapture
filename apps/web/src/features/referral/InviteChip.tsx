import { useTranslation } from 'react-i18next';
import { ChevronRight, Gift } from 'lucide-react';
import type { ReferralDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { InviteDialogHost } from './InviteDialogHost';
import { useInviteCopy } from './InviteDetails';
import { openInviteDialog } from './inviteDialogStore';
import { useInviteData } from './useInviteData';

/**
 * "Invite & get 2 free cases": a small glowing amber pill that opens the invite pop-up. It renders nothing until the
 * dentist's invite data is loaded and the owner has invites on (so it never flashes and never shows an error). The glow and
 * the one-time shine are plain CSS (`.invite-chip` in index.css) and stand still when the person prefers less motion.
 * Amber fill with the dark `--on-reward` text: 8.0:1 on the amber end and 6.2:1 on the orange end of the gradient.
 * `compact` is the shorter wording for tight headers; the full sentence stays as its accessible name.
 * The pop-up's open state is shared (`useInviteDialog`), so another entry point (the smart line's Invite button, the Home box's
 * Invite button) opens this same pop-up; the chip carries an `InviteDialogHost`, which draws it unless another host already does.
 */
export function InviteChip({
  compact = false,
  mini = false,
  block = false,
  calm = false,
  className,
}: {
  compact?: boolean;
  /** The smallest form (phones, where space is tight): icon and "Invite +2", with a 44px touch area. */
  mini?: boolean;
  /** A grid cell (the phone's Home box): the same rounded-rectangle shape and 46px height as the New case button beside it, the whole cell wide, text centred, no chevron. */
  block?: boolean;
  /** No glow and no sheen (it keeps its gold): used while another button in the box is the glowing one. */
  calm?: boolean;
  className?: string;
}) {
  const { data, visible } = useInviteData();
  if (!visible || !data) return null;
  return <ChipButton data={data} compact={compact} mini={mini} block={block} calm={calm} className={className} />;
}

function ChipButton({ data, compact, mini, block, calm, className }: { data: ReferralDto; compact: boolean; mini: boolean; block: boolean; calm: boolean; className?: string }) {
  const { t } = useTranslation();
  const { headline } = useInviteCopy(data);
  // Nothing in it for the inviter (the owner set 0): the plain title, never "get 0 free cases".
  const reward = data.inviterCredits > 0;
  const label = !reward ? (mini ? t('invite.chipMiniPlain') : t('invite.title')) : mini ? t('invite.chipMini', { count: data.inviterCredits }) : compact ? t('invite.chipShort', { count: data.inviterCredits }) : t('invite.chip', { count: data.inviterCredits });
  return (
    <>
      <button
        type="button"
        data-invite-chip=""
        aria-haspopup="dialog"
        aria-label={compact || mini ? headline : undefined}
        onClick={openInviteDialog}
        className={cx(
          'invite-chip inline-flex max-w-full select-none items-center bg-grad-reward font-bold leading-snug text-on-reward shadow-sm',
          calm && 'invite-chip-calm',
          // A grid cell: the global focus rule's pill radius is overridden so the ring follows the rounded rectangle.
          block
            ? 'min-h-[46px] w-full min-w-0 justify-center gap-1.5 rounded-xl px-2 py-1.5 text-center text-[14px] focus-visible:!rounded-xl'
            : cx(
                'shrink-0 rounded-full text-start',
                mini ? "min-h-6 gap-1.5 px-2.5 text-[12.5px] after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-['']" : 'min-h-9 gap-2 px-3.5 py-1.5 text-[13.5px] pointer-coarse:min-h-11',
              ),
          'transition-[transform,filter] duration-150 ease-out hover:brightness-105 active:translate-y-px active:brightness-95',
          className,
        )}
      >
        <span className="invite-chip-shine" aria-hidden />
        <Gift className={cx("relative shrink-0", mini && !block ? "size-3.5" : "size-4")} aria-hidden />
        <span className="relative min-w-0">{label}</span>
        {!mini && !block && <ChevronRight className="relative size-4 shrink-0 opacity-80 rtl:rotate-180" aria-hidden />}
      </button>
      <InviteDialogHost data={data} />
    </>
  );
}
