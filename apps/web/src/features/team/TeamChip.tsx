import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { cx } from '@/ui/primitives';

// The sharing dialog is its own chunk, fetched when the chip is first tapped.
const InviteDialog = lazy(() => import('./InviteDialog').then((m) => ({ default: m.InviteDialog })));
import { useTeamChipData } from './teamChipData';
export type { TeamChipData } from './teamChipData';
export { useTeamChipData } from './teamChipData';


/**
 * "Shared · 2": the case is shared with colleagues. A button that opens the sharing dialog; a badge says how much colleagues did since the lead looked.
 * Draws nothing while the owner's team switch is off or the case is not shared.
 */
export function TeamChip({ c, className }: { c: CaseRecord; className?: string }) {
  const { t } = useTranslation();
  const on = useGlobalFeatures().teams;
  const data = useTeamChipData(on ? c.team?.id : undefined);
  const [open, setOpen] = useState(false);
  // Once opened the dialog stays mounted (closed), so it can give focus back to the chip when it closes.
  const [used, setUsed] = useState(false);
  if (!on || !c.team) return null;
  const count = data?.count ?? null;
  const unread = data?.unread ?? 0;
  const label = count && count > 0 ? t('team.chip.sharedN', { count }) : t('team.chip.shared');
  return (
    <>
      <button
        type="button"
        data-team-chip
        aria-label={unread > 0 ? t('team.chip.openNews', { count: unread }) : t('team.chip.open')}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setUsed(true);
          setOpen(true);
        }}
        className={cx(
          "relative inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft/70",
          // The drawn chip is small; on touch screens the tap area is 44 px tall.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-['']",
          className,
        )}
      >
        <Users className="size-3" aria-hidden />
        <span aria-hidden>{label}</span>
        {unread > 0 && (
          <span aria-hidden className="ms-0.5 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10.5px] leading-4 text-on-accent tnum">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {used && (
        <Suspense fallback={null}>
          <InviteDialog open={open} onOpenChange={setOpen} c={c} />
        </Suspense>
      )}
    </>
  );
}
