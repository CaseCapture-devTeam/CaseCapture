import { memo, useCallback, useLayoutEffect, useMemo, useRef, type HTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, MoreHorizontal } from 'lucide-react';
import type { PhotoRecord } from '@/domain/types';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { moveItem } from '@/ui/chipReorder';
import { Menu } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { useReorderGesture } from '@/ui/useReorderGesture';

/**
 * The photos of the patient page: ONE grid of the case's photos, three to a row on a phone. A tap ticks or unticks a photo; the ticked ones come first, numbered in the order the patient will
 * see them, and a ticked tile is moved by holding it and dragging (touch: after a short hold, so a swipe still scrolls; mouse: at once), by Alt+Arrow, or from the tile's menu
 * ("Move earlier / Move later"). Under each tile, in words, is where the patient will see the photo instead of in the first group ("With: <problem>", "Step: …"); nothing when it is linked to none (it is in the first group).
 */

type Handle = Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onKeyDown' | 'onClickCapture' | 'onContextMenu'>;

interface TileProps {
  p: PhotoRecord;
  /** 1-based place on the page; null for a photo that is not ticked. */
  pos: number | null;
  total: number;
  label: string;
  face: boolean;
  lifted: boolean;
  handle: Handle | null;
  itemRef: ((el: HTMLLIElement | null) => void) | null;
  onToggle: (id: string) => void;
  onMove: (id: string, to: number) => void;
}

const Tile = memo(function Tile({ p, pos, total, label, face, lifted, handle, itemRef, onToggle, onMove }: TileProps) {
  const { t } = useTranslation();
  const on = pos !== null;
  const name = [t('patientPage.photos.pick', { n: pos ?? 0 }), label, face ? t('patientPage.photos.face') : ''].filter(Boolean).join(', ');
  return (
    <li ref={itemRef} className={cx('flex min-w-0 flex-col gap-1', lifted && 'opacity-0')}>
      <button
        type="button"
        data-reorder-main
        data-photo-id={p.id}
        aria-pressed={on}
        aria-label={on ? `${t('patientPage.photos.position', { n: pos })}, ${name}` : name}
        aria-keyshortcuts={on ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined}
        onClick={() => onToggle(p.id)}
        {...(handle ?? {})}
        className={cx(
          'relative block aspect-square min-h-11 w-full select-none overflow-hidden rounded-xl border-2 bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30 [-webkit-touch-callout:none]',
          on ? 'reorder-handle touch-pan-y border-accent' : 'border-line',
        )}
      >
        <img data-patient-photo src={thumbUrl(p)} alt="" draggable={false} className={cx('size-full object-cover', !on && 'opacity-60')} />
        {on && (
          <span dir="ltr" className="absolute start-1 top-1 grid min-w-6 place-items-center rounded-full bg-rail/85 px-1.5 text-[12px] font-bold leading-6 text-white backdrop-blur-sm">
            {pos}
          </span>
        )}
        <span className={cx('absolute end-1 top-1 grid size-6 place-items-center rounded-full', on ? 'bg-accent text-on-accent shadow-sm' : 'border-2 border-line bg-surface/80')}>
          {on && <Check className="size-3.5" aria-hidden />}
        </span>
      </button>
      <div className="flex min-h-11 items-start gap-0.5">
        <p className="min-w-0 flex-1 pt-0.5 text-[11.5px] leading-snug text-ink-2 [overflow-wrap:anywhere]" dir="auto" title={label || undefined} data-testid="pp-photo-label">
          <span className="line-clamp-3">{label}</span>
        </p>
        {on && total > 1 && (
          <Menu
            align="end"
            trigger={
              <button
                type="button"
                aria-label={t('patientPage.photos.menu', { n: pos })}
                className="grid size-11 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30"
                data-testid="pp-photo-menu"
              >
                <MoreHorizontal className="size-5" aria-hidden />
              </button>
            }
            items={[
              { label: t('patientPage.photos.earlier'), disabled: pos === 1, onSelect: () => onMove(p.id, pos! - 2) },
              { label: t('patientPage.photos.later'), disabled: pos === total, onSelect: () => onMove(p.id, pos!) },
            ]}
          />
        )}
      </div>
    </li>
  );
});

export function PhotoPicker({
  photos,
  ids,
  labels,
  faceIds,
  onChange,
}: {
  /** Every photo the page may show, in the case's photo order. */
  photos: readonly PhotoRecord[];
  /** The ticked photos, in the order the patient sees them. */
  ids: readonly string[];
  /** The words under each tile, by photo id (absent: nothing to say). */
  labels: ReadonlyMap<string, string>;
  /** The photos that show a face (the dialog asks the dentist's agreement before the page is made). */
  faceIds: ReadonlySet<string>;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const ticked = useMemo(() => [...new Set(ids)].filter((id) => byId.has(id)), [ids, byId]);
  const rest = useMemo(() => photos.filter((p) => !ticked.includes(p.id)), [photos, ticked]);
  const gridRef = useRef<HTMLUListElement>(null);
  const els = useRef<(HTMLLIElement | null)[]>([]);
  const refocus = useRef<string | null>(null);
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const g = useReorderGesture({
    enabled: true,
    count: ticked.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => gridRef.current,
    keys: 'both',
    onMove: (from, to, via) => {
      // React re-inserts the moved tile, which drops keyboard focus: it is given back once the new order is drawn.
      if (via === 'key') refocus.current = tickedRef.current[from] ?? null;
      onChangeRef.current(moveItem(tickedRef.current, from, to));
    },
    describeMove: (pos, total) => t('patientPage.photos.moved', { pos, total }),
  });
  const { onPointerDown, onKeyDown, onClickCapture, onContextMenu } = g;
  const count = ticked.length;
  // One handle and one ref callback per PLACE, made once per count, so the memoised tiles are not redrawn while a tile is dragged.
  const places = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        ref: (el: HTMLLIElement | null) => void (els.current[i] = el),
        handle: { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onPointerDown(e, i), onKeyDown: (e: KeyboardEvent<HTMLElement>) => onKeyDown(e, i), onClickCapture, onContextMenu } as Handle,
      })),
    [count, onPointerDown, onKeyDown, onClickCapture, onContextMenu],
  );
  const order = ticked.join();
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) gridRef.current?.querySelector<HTMLElement>(`button[data-photo-id="${id}"]`)?.focus();
  }, [order]);

  const toggle = useCallback((id: string) => onChangeRef.current(tickedRef.current.includes(id) ? tickedRef.current.filter((x) => x !== id) : [...tickedRef.current, id]), []);
  const move = useCallback((id: string, to: number) => onChangeRef.current(moveItem(tickedRef.current, tickedRef.current.indexOf(id), to)), []);

  if (photos.length === 0) return <p className="text-[13.5px] text-ink-3">{t('patientPage.photos.none')}</p>;
  const lifted = g.drag ? byId.get(ticked[g.drag.from] ?? '') : undefined;
  return (
    <>
      <ul ref={gridRef} className="grid grid-cols-3 gap-2 min-[480px]:grid-cols-4 min-[640px]:grid-cols-5" data-testid="pp-photos">
        {g.order.map((i) => {
          const id = ticked[i]!;
          return <Tile key={id} p={byId.get(id)!} pos={i + 1} total={count} label={labels.get(id) ?? ''} face={faceIds.has(id)} lifted={g.drag?.from === i} handle={places[i]!.handle} itemRef={places[i]!.ref} onToggle={toggle} onMove={move} />;
        })}
        {rest.map((p) => (
          <Tile key={p.id} p={p} pos={null} total={count} label={labels.get(p.id) ?? ''} face={faceIds.has(p.id)} lifted={false} handle={null} itemRef={null} onToggle={toggle} onMove={move} />
        ))}
      </ul>
      <div className="sr-only" aria-live="polite">
        {g.announce}
      </div>
      {g.drag && lifted && typeof document !== 'undefined'
        ? createPortal(
            <div aria-hidden ref={g.floatRef} className="pointer-events-none fixed left-0 top-0 z-[var(--z-toast)] will-change-transform" style={{ width: g.drag.w }}>
              <div className="aspect-square scale-[1.05] cursor-grabbing overflow-hidden rounded-xl border-2 border-accent bg-surface-2 shadow-lg motion-reduce:scale-100">
                <img data-patient-photo src={thumbUrl(lifted)} alt="" draggable={false} className="size-full object-cover" />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
