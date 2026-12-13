import { useTranslation } from 'react-i18next';
import { Ban, Link2, MoreHorizontal, Trash2 } from 'lucide-react';
import { create } from 'zustand';
import { Menu, type MenuItem } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import type { CoverageRow } from './coverage';
import { removeFromListAsk, skipProblemAsk } from './unplannedActions';

/** The window "Treated by steps already planned": which problem (its row id) it is open for, or none. */
export const useLinkSteps = create<{ id: string | null; open: (id: string) => void; close: () => void }>((set) => ({
  id: null,
  open: (id) => set({ id }),
  close: () => set({ id: null }),
}));

/**
 * The ⋯ menu (44 px) of a problem that still waits for a treatment, with the three things the dentist may say about it besides choosing a treatment: "Not treating this" (the problem stops
 * waiting and is in no count), "Treated by steps already planned…" (an existing step answers it) and "Remove from the list". The editor draws it; the team page never does.
 */
export function UnplannedMenu({ row, said, className }: { row: CoverageRow; said: string; className?: string }) {
  const { t, i18n } = useTranslation();
  const openSteps = useLinkSteps((s) => s.open);
  const items: MenuItem[] = [
    { label: t('cycle.other.skip'), icon: <Ban aria-hidden />, onSelect: () => skipProblemAsk(row, said) },
    { label: t('cycle.other.alreadyPlanned'), icon: <Link2 aria-hidden />, onSelect: () => openSteps(row.id) },
    { label: t('cycle.other.removeFromList'), icon: <Trash2 aria-hidden />, onSelect: () => removeFromListAsk(row, said), danger: true, separatorBefore: true },
  ];
  return (
    <Menu
      align={i18n.language === 'ar' ? 'start' : 'end'}
      trigger={
        <button
          type="button"
          data-unplanned-menu
          aria-label={t('cycle.other.menuAria', { text: said })}
          title={t('cycle.other.menuAria', { text: said })}
          className={cx('grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-150 hover:bg-black/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40 motion-reduce:transition-none', className)}
        >
          <MoreHorizontal className="size-[18px]" aria-hidden />
        </button>
      }
      items={items}
    />
  );
}

/** "Not treated" in the calm form a problem the dentist decided not to treat takes, with the one tap that takes it back (when `onUndo` is given: the editor; the team page only reads). */
export function NotTreated({ onUndo, className }: { onUndo?: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <span data-not-treated className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-ink-3', className)}>
      <Ban aria-hidden className="size-4 shrink-0" />
      <span>{t('cycle.other.skipped')}</span>
      {onUndo && (
        <>
          <span aria-hidden>·</span>
          <Button variant="ghost" size="sm" className="min-h-11 px-2" data-not-treated-undo onClick={onUndo}>
            {t('common.undo')}
          </Button>
        </>
      )}
    </span>
  );
}
