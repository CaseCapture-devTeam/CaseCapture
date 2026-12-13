import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { cx } from '@/ui/primitives';
import { useDropValue, useDropZones } from './photoDrop';

/**
 * The bar that appears while a photo is dragged, with one chip for every category but the photo's own (empty ones too): dropping on
 * a chip puts the photo at the end of that category. It is for categories that are far away or have no photos yet; the ones on the
 * screen can be dropped on directly.
 *
 * It is an overlay (fixed, in a portal), so it never moves the page, pinned to the bottom of the area the editor scrolls: on a phone
 * that is just above the bottom Back/Next bar, on a wide screen the bottom of the page. It does not take pointer events (the drag
 * reads the pointer itself, see `DropZones`) and is hidden from screen readers: a keyboard or screen reader uses the category list
 * of the photo instead. Nothing here moves or fades, so reduced-motion needs no special case.
 */
export function PhotoDropBar({ cats }: { cats: PhotoCategory[] }) {
  const { t } = useTranslation();
  const zones = useDropZones();
  const from = useDropValue(zones, (s) => s.drag?.category ?? null, null);
  const hot = useDropValue(zones, (s) => (s.over?.via === 'chip' ? s.over.category : ''), '');
  const [box, setBox] = useState({ left: 0, right: 0, bottom: 0 });
  const active = from !== null;
  const el = useRef<HTMLElement | null>(null);
  const ref = useCallback(
    (n: HTMLElement | null) => {
      el.current = n;
      zones?.setBar(n);
    },
    [zones],
  );

  useLayoutEffect(() => {
    if (!zones || !active) return;
    const place = () => {
      const b = zones.scrollerBox();
      setBox((cur) => (cur.left === b.left && cur.right === b.right && cur.bottom === b.bottom ? cur : b));
      zones.setBar(el.current); // it has moved: its box is read again
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [zones, active]);

  if (!active || typeof document === 'undefined') return null;
  const chips = cats.filter((x) => x.id !== from);
  return createPortal(
    <div
      ref={ref}
      aria-hidden
      data-drop-bar
      // (`position` is inline rather than the `fixed` class so the floating copy of the dragged photo, the only `body > .fixed`, stays easy to tell apart.)
      style={{ position: 'fixed', left: box.left, right: box.right, bottom: box.bottom }}
      // Touching the bottom of the screen (no Back/Next bar beneath): keep clear of the home indicator.
      className={cx('pointer-events-none z-[var(--z-drawer)] border-t border-line bg-surface px-3 pt-2 shadow-lg', box.bottom < 2 ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'pb-2')}
    >
      <p className="mb-1.5 text-[12px] font-semibold text-ink-3">{t('photos.dropOnCategory')}</p>
      {/* One row for a few categories, two rows (filled column by column) for more; beyond the width it scrolls sideways. */}
      <div data-drop-strip className={cx('no-scrollbar grid auto-cols-max grid-flow-col gap-2 overflow-x-auto', chips.length <= 3 ? 'grid-rows-1' : 'grid-rows-2')}>
        {chips.map((x) => (
          <div
            key={x.id}
            data-drop-chip={x.id}
            className={cx(
              'inline-flex min-h-9 items-center justify-center whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold pointer-coarse:min-h-11',
              hot === x.id ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface-2 text-ink-2',
            )}
          >
            {x.label}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}
