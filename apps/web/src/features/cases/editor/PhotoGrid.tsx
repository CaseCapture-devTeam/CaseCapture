import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { cx } from '@/ui/primitives';
import { trackFeature } from '@/features/sync/caseEvents';
import { useReorderGesture, type AwayOptions } from '@/ui/useReorderGesture';
import { PhotoActionsSheet } from './PhotoActionsSheet';
import { PhotoCard } from './PhotoCard';
import { PhotoTile } from './PhotoTile';
import { useDropValue, useDropZones, type DropHit } from './photoDrop';

/**
 * The tiles of one category. Hold a tile and drag (touch: after a short hold, so a swipe still scrolls the page; mouse: drag at once)
 * to change its place among the photos of this category; Alt+Arrow does the same from the keyboard. The tile floats under the
 * pointer, a dashed slot shows where it would land and the others make room.
 *
 * Inside a photos page (`DropZones` in context) a tile can also be dropped on ANOTHER category (see `photoDrop.ts`). Then this grid plays
 * both parts: as the origin it closes the gap the tile leaves, as a target it draws a dashed slot of its own at the place the photo
 * would take, and the tiles make room around it. Used on its own (no zones) it behaves exactly as before.
 *
 * On a phone (below 768px) the tiles are small squares, three or more to a row, with the marks of the photo on them and nothing else:
 * a tap opens the photo's actions panel (`PhotoActionsSheet`). From 768px up the wide tile with its own buttons is used.
 */
export function PhotoGrid({
  category = '',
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
  footer,
}: {
  /** The category these photos are in (the other grids of a photos page are told apart by it; a grid used on its own needs none). */
  category?: string;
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
  /** Something under each photo (a stable function). With it the tiles are always the wide cards, also on a phone, so there is room for it (the "Not sorted yet" group). */
  footer?: (p: PhotoRecord) => ReactNode;
}) {
  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const refocus = useRef<string | null>(null);
  const phoneWidth = useMediaQuery(PHONE_QUERY);
  // With a footer the wide card is used on every width (a small square has no room for it).
  const phone = phoneWidth && !footer;
  const zones = useDropZones();
  const listRef = useRef(list);
  listRef.current = list;
  const slotRef = useRef<HTMLDivElement>(null);
  // As a target: the slot a photo dragged from another category would take here (-1: none), and its height. Both are primitives, so
  // this grid is redrawn only when ITS slot changes; the memoised tiles are not redrawn at all.
  const slot = useDropValue(zones, (s) => (s.over?.via === 'grid' && s.over.category === category ? s.over.slot : -1), -1);
  const slotH = useDropValue(zones, (s) => (s.over?.via === 'grid' && s.over.category === category ? (s.drag?.h ?? 0) : 0), 0);
  useEffect(() => {
    if (!zones) return;
    zones.setGrid(category, { grid: () => gridRef.current, item: (i) => els.current[i] ?? null, placeholder: () => slotRef.current, count: () => listRef.current.length });
    return () => zones.setGrid(category, null);
  }, [zones, category]);
  const away = useMemo<AwayOptions<DropHit> | undefined>(
    () =>
      zones
        ? {
            ...zones.away,
            begin: (from, size) => zones.begin(listRef.current[from]?.id ?? '', category, size),
            drop: (from, hit) => zones.drop(listRef.current[from]?.id ?? '', hit),
          }
        : undefined,
    [zones, category],
  );
  /** The photo whose actions panel is open (phones only). */
  const [openId, setOpenId] = useState<string | null>(null);
  const specialty = c.specialty;
  const select = useCallback(
    (p: PhotoRecord) => {
      setOpenId(p.id);
      void trackFeature('photo_panel', specialty); // anonymous: only that the phone panel was opened
    },
    [specialty],
  );
  const closeSheet = useCallback(() => setOpenId(null), []);
  // A photo that is gone (deleted, or moved to another category) takes its panel with it, and must not bring it back if it returns (Undo).
  useEffect(() => {
    if (openId && !list.some((p) => p.id === openId)) setOpenId(null);
  }, [list, openId]);
  const g = useReorderGesture<DropHit>({
    enabled: true,
    away,
    count: list.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => gridRef.current,
    keys: 'both',
    onMove: (from, to, via) => {
      // React re-inserts the moved tile, which drops keyboard focus: it is given back once the new order is drawn.
      if (via === 'key') refocus.current = list[from]?.id ?? null;
      else if (from !== to) void trackFeature('photo_drag_order', specialty); // a drop that moved the photo; the keyboard is not a drag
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
  // The tile that is dragged leaves the grid's flow when it is over another category (the gap closes), but its element stays: a touch
  // drag keeps sending its events to the element it started on, and an element removed from the page would stop them.
  const gone = g.drag?.away === true;
  const tiles = g.order.map((i) => {
    const p = list[i]!;
    const isLifted = g.drag?.from === i;
    return (
      <div key={p.id} ref={places[i]!.ref} className={isLifted && gone ? 'absolute size-0 overflow-hidden' : 'relative'}>
        {phone ? (
          <PhotoTile p={p} c={c} flash={flashId === p.id} lifted={isLifted} handle={places[i]!.handle} onSelect={select} />
        ) : (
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
            footer={footer}
          />
        )}
        {isLifted && !gone && (
          <span
            aria-hidden
            className={cx('pointer-events-none absolute inset-0 border-2 border-dashed border-accent/60 bg-accent-soft/30', phone ? 'rounded-lg' : 'rounded-[var(--radius)]')}
          />
        )}
      </div>
    );
  });
  // A photo from another category is over this grid: its dashed slot, where it would land (the tiles make room around it).
  if (slot >= 0) {
    tiles.splice(
      Math.min(slot, tiles.length),
      0,
      <div
        key="drop-slot"
        ref={slotRef}
        aria-hidden
        data-drop-slot
        style={phone ? undefined : { height: slotH || undefined }}
        className={cx('border-2 border-dashed border-accent/60 bg-accent-soft/30', phone ? 'aspect-square rounded-lg' : 'min-h-24 rounded-[var(--radius)]')}
      />,
    );
  }
  return (
    <>
      <div
        ref={gridRef}
        className={cx('grid', phone ? 'grid-cols-3 gap-2 min-[480px]:grid-cols-4 min-[640px]:grid-cols-5' : footer ? 'grid-cols-1 gap-3 min-[520px]:grid-cols-[repeat(auto-fill,minmax(230px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3')}
      >
        {tiles}
      </div>
      <div className="sr-only" aria-live="polite">
        {g.announce}
      </div>
      {g.drag && lifted && typeof document !== 'undefined'
        ? createPortal(
            // The outer box is moved by the hook (a transform written straight to it, never through React state); the lift scale sits on
            // the inner box so it grows around the tile's own centre instead of around the corner of the screen.
            <div aria-hidden ref={g.floatRef} className="pointer-events-none fixed left-0 top-0 z-[var(--z-toast)] will-change-transform" style={{ width: g.drag.w }}>
              {phone ? (
                // The compact tile: just the square thumbnail at the tile's size.
                <div className="aspect-square scale-[1.05] cursor-grabbing overflow-hidden rounded-lg bg-surface-2 shadow-lg motion-reduce:scale-100">
                  <img data-patient-photo src={thumbUrl(lifted)} alt="" draggable={false} className={cx('size-full', lifted.composite ? 'object-contain' : 'object-cover')} />
                </div>
              ) : (
                <div className="scale-[1.03] cursor-grabbing overflow-hidden rounded-[var(--radius)] border border-line bg-surface p-2 shadow-lg motion-reduce:scale-100">
                  <div className="aspect-[4/3] overflow-hidden rounded-lg bg-surface-2">
                    <img data-patient-photo src={thumbUrl(lifted)} alt="" draggable={false} className={cx('size-full', lifted.composite ? 'object-contain' : 'object-cover')} />
                  </div>
                  <p className="mt-2 truncate px-0.5 text-[12.5px] font-medium text-ink-2">{lifted.name}</p>
                </div>
              )}
            </div>,
            document.body,
          )
        : null}
      {phoneWidth && !footer && (
        <PhotoActionsSheet
          photo={openId ? list.find((p) => p.id === openId) : undefined}
          c={c}
          cats={cats}
          canPair={canPair}
          onClose={closeSheet}
          onOpen={onOpen}
          onEdit={onEdit}
          onEditPicture={onEditPicture}
          onBeforeAfter={onBeforeAfter}
        />
      )}
    </>
  );
}
