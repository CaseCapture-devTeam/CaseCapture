import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { objectUrl } from '@/lib/hooks';
import { cx } from '@/ui/primitives';
import { useReorderGesture } from '@/ui/useReorderGesture';
import { PhotoCard } from './PhotoCard';

/**
 * The tiles of one category. Hold a tile and drag (touch: after a short hold, so a swipe still scrolls the page; mouse: drag at once)
 * to change its place among the photos of this category; Alt+Arrow does the same from the keyboard. The tile floats under the
 * pointer, a dashed slot shows where it would land and the others make room.
 */
export function PhotoGrid({
  list,
  c,
  cats,
  flashId,
  canPair,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
  onReorder,
}: {
  list: PhotoRecord[];
  c: CaseRecord;
  cats: PhotoCategory[];
  flashId: string | null;
  /** There are at least two real photos, so a before/after picture can be made. */
  canPair: boolean;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
  /** The photo at `from` among this category's photos was moved to `to`. */
  onReorder: (from: number, to: number) => void;
}) {
  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const refocus = useRef<string | null>(null);

  const g = useReorderGesture({
    enabled: true,
    count: list.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => gridRef.current,
    keys: 'both',
    onMove: (from, to, via) => {
      // React re-inserts the moved tile, which drops keyboard focus: it is given back once the new order is drawn.
      if (via === 'key') refocus.current = list[from]?.id ?? null;
      onReorder(from, to);
    },
    describeMove: (pos, total) => t('photos.moved', { pos, total }),
  });

  const order = list.map((p) => p.id).join();
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) document.getElementById(`photo-${id}`)?.querySelector<HTMLElement>('[data-reorder-main]')?.focus();
  }, [order]);

  const lifted = g.drag ? list[g.drag.from] : undefined;
  return (
    <>
      <div ref={gridRef} className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
        {g.order.map((i) => {
          const p = list[i]!;
          const isLifted = g.drag?.from === i;
          return (
            <div key={p.id} ref={(el) => void (els.current[i] = el)} className="relative">
              <PhotoCard
                p={p}
                c={c}
                cats={cats}
                flash={flashId === p.id}
                lifted={isLifted}
                handle={{ onPointerDown: (e) => g.onPointerDown(e, i), onKeyDown: (e) => g.onKeyDown(e, i), onClickCapture: g.onClickCapture, onContextMenu: g.onContextMenu }}
                onOpen={() => onOpen(p)}
                onEdit={() => onEdit(p)}
                onEditPicture={() => onEditPicture(p)}
                onBeforeAfter={canPair && !p.composite ? () => onBeforeAfter(p) : undefined}
              />
              {isLifted && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[var(--radius)] border-2 border-dashed border-accent/60 bg-accent-soft/30" />}
            </div>
          );
        })}
      </div>
      <div className="sr-only" aria-live="polite">
        {g.announce}
      </div>
      {g.drag && lifted && typeof document !== 'undefined'
        ? createPortal(
            <div
              aria-hidden
              className={cx(
                'pointer-events-none fixed z-[var(--z-toast)] cursor-grabbing overflow-hidden rounded-[var(--radius)] border border-line bg-surface p-2 shadow-lg',
                'scale-[1.03] motion-reduce:scale-100',
              )}
              style={{ left: g.drag.x - g.drag.offX, top: g.drag.y - g.drag.offY, width: g.drag.w }}
            >
              <div className="aspect-[4/3] overflow-hidden rounded-lg bg-surface-2">
                <img data-patient-photo src={objectUrl(lifted.thumb)} alt="" draggable={false} className={cx('size-full', lifted.composite ? 'object-contain' : 'object-cover')} />
              </div>
              <p className="mt-2 truncate px-0.5 text-[12.5px] font-medium text-ink-2">{lifted.name}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
