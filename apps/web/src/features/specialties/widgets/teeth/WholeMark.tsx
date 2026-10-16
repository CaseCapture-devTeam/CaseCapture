import { MARK_COLORS, type ToothMark } from '@casecapture/shared';
import { MarkChoiceSwatch } from '@/features/toothOptions/preview';
import { cx } from '@/ui/primitives';

/**
 * The small picture of a treatment for problems that are not on a tooth (the pop-up of Other problems and its "Add your own" form): letters on a tile in the mark's colour, as the
 * tooth pop-up's marks are letters or a plain shape; a mark that is a shape is drawn as the mark picker draws it. The letters are always ink, so they read in light and dark.
 */
export function WholeMark({ mark, className }: { mark: ToothMark; className?: string }) {
  if (!('badge' in mark)) return <MarkChoiceSwatch side="plan" mark={mark} className={cx('size-8 shrink-0', className)} />;
  const token = MARK_COLORS.find((c) => c.id === mark.color)?.token ?? '--accent';
  return (
    <span
      aria-hidden
      data-whole-mark=""
      dir="auto"
      className={cx('grid size-8 shrink-0 place-items-center rounded-lg border text-[12px] font-bold leading-none text-ink', className)}
      style={{ background: `color-mix(in srgb, var(${token}) 20%, var(--surface))`, borderColor: `color-mix(in srgb, var(${token}) 60%, var(--surface))` }}
    >
      {mark.badge}
    </span>
  );
}
