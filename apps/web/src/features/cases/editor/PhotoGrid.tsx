import { useLayoutEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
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

  // One handle and one ref callback per PLACE in the list, made once per list length. A fresh closure per render would make every
  // memoised tile redraw on every slot change while dragging. The drag handlers themselves are stable (see useReorderGesture).
  const { onPointerDown, onKeyDown, onClickCapture, onContextMenu } = g;
  const count = list.length;
  const places = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        ref: (el: HTMLDivElement | null) => void (els.current[i] = el),
        handle: { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onPointerDown(e, i), onKeyDown: (e: KeyboardEvent<HTMLElement>) => onKeyDown(e, i), onClickCapture, onContextMenu },
      })),
    [count, onPointerDown, onKeyDown, onClickCapture, onContextMenu],
  );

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
            <div key={p.id} ref={places[i]!.ref} className="relative">
              <PhotoCard
                p={p}
                c={c}
                cats={cats}
                flash={flashId === p.id}
                lifted={isLifted}
                handle={places[i]!.handle}
                canPair={canPair}
                onOpen={onOpen}
                onEdit={onEdit}
                onEditPicture={onEditPicture}
                onBeforeAfter={onBeforeAfter}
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
            // The outer box is moved by the hook (a transform written straight to it, never through React state); the lift scale sits on
            // the inner box so it grows around the tile's own centre instead of around the corner of the screen.
            <div aria-hidden ref={g.floatRef} className="pointer-events-none fixed left-0 top-0 z-[var(--z-toast)] will-change-transform" style={{ width: g.drag.w }}>
              <div className="scale-[1.03] cursor-grabbing overflow-hidden rounded-[var(--radius)] border border-line bg-surface p-2 shadow-lg motion-reduce:scale-100">
                <div className="aspect-[4/3] overflow-hidden rounded-lg bg-surface-2">
                  <img data-patient-photo src={objectUrl(lifted.thumb)} alt="" draggable={false} className={cx('size-full', lifted.composite ? 'object-contain' : 'object-cover')} />
                </div>
                <p className="mt-2 truncate px-0.5 text-[12.5px] font-medium text-ink-2">{lifted.name}</p>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
