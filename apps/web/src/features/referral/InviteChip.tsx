import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Gift } from 'lucide-react';
import type { ReferralDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { InviteDialog } from './InviteDialog';
import { useInviteCopy } from './InviteDetails';
import { useInviteData } from './useInviteData';

/**
 * "Invite & get 2 free cases": a small glowing amber pill that opens the invite pop-up. It renders nothing until the
 * dentist's invite data is loaded and the owner has invites on (so it never flashes and never shows an error). The glow and
 * the one-time shine are plain CSS (`.invite-chip` in index.css) and stand still when the person prefers less motion.
 * Amber fill with the dark `--on-reward` text: 8.0:1 on the amber end and 6.2:1 on the orange end of the gradient.
 * `compact` is the shorter wording for tight headers; the full sentence stays as its accessible name.
 */
export function InviteChip({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { data, visible, refresh } = useInviteData();
  if (!visible || !data) return null;
  return <ChipButton data={data} compact={compact} className={className} onOpen={() => void refresh()} />;
}

function ChipButton({ data, compact, className, onOpen }: { data: ReferralDto; compact: boolean; className?: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const { headline } = useInviteCopy(data);
  const [open, setOpen] = useState(false);
  // Nothing in it for the inviter (the owner set 0): the plain title, never "get 0 free cases".
  const reward = data.inviterCredits > 0;
  const label = !reward ? t('invite.title') : compact ? t('invite.chipShort', { count: data.inviterCredits }) : t('invite.chip', { count: data.inviterCredits });
  return (
    <>
      <button
        type="button"
        data-invite-chip=""
        aria-haspopup="dialog"
        aria-label={compact ? headline : undefined}
        onClick={() => {
          setOpen(true);
          onOpen();
        }}
        className={cx(
          'invite-chip inline-flex min-h-9 max-w-full shrink-0 select-none items-center gap-2 rounded-full bg-grad-reward px-3.5 py-1.5 text-start text-[13.5px] font-bold leading-snug text-on-reward shadow-sm',
          'transition-[transform,filter] duration-150 ease-out hover:brightness-105 active:translate-y-px active:brightness-95 pointer-coarse:min-h-11',
          className,
        )}
      >
        <span className="invite-chip-shine" aria-hidden />
        <Gift className="relative size-4 shrink-0" aria-hidden />
        <span className="relative min-w-0">{label}</span>
        <ChevronRight className="relative size-4 shrink-0 opacity-80 rtl:rotate-180" aria-hidden />
      </button>
      <InviteDialog open={open} onOpenChange={setOpen} data={data} />
    </>
  );
}
