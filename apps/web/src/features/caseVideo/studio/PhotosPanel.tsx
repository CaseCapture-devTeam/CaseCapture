import { memo, useCallback, useLayoutEffect, useMemo, useRef, type HTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, EyeOff, MoreHorizontal } from 'lucide-react';
import type { PhotoRecord } from '@/domain/types';
import { thumbUrl } from '@/features/photos/thumbUrl';
import type { OutlineScene } from '@/features/export/video/storyboard';
import type { ChapterId, Storyboard } from '@/features/export/video/types';
import { moveItem } from '@/ui/chipReorder';
import { Menu } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { useReorderGesture } from '@/ui/useReorderGesture';
import { setCover, setFlag, setPhotoOrder, setWipe, type Edits } from './choices';

/**
 * The "Photos" tab: the cover of the opening, the pair the before / after reveal is made from, and then, chapter by chapter, a strip of the photos that chapter shows.
 * A tap on a photo switches it on or off; a hold and drag (touch: after a short hold, so a swipe still scrolls) or Alt+Arrow puts the photos in a new order, and the
 * photo's menu has the same "Move earlier / Move later" for anyone who cannot drag.
 */

const ORDER: ChapterId[] = ['problem', 'records', 'findings', 'plan', 'treatment', 'tooth', 'result'];
const CHAPTER_KEY: Partial<Record<ChapterId, string>> = {
  problem: 'chapterProblem',
  records: 'chapterRecords',
  findings: 'chapterFindings',
  plan: 'chapterPlan',
  treatment: 'chapterTreatment',
  tooth: 'chapterTooth',
  result: 'chapterResult',
};

type Handle = Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onKeyDown' | 'onClickCapture' | 'onContextMenu'>;

interface StripItem {
  id: string;
  photoId: string;
  on: boolean;
}

// ----------------------------------------------------------------------------------------------------------------- one photo

const Tile = memo(function Tile({
  photo,
  n,
  total,
  on,
  lifted,
  handle,
  itemRef,
  itemId,
  onToggle,
  onMove,
}: {
  photo: PhotoRecord | undefined;
  n: number;
  total: number;
  on: boolean;
  lifted: boolean;
  handle: Handle | null;
  itemRef: ((el: HTMLLIElement | null) => void) | null;
  itemId: string;
  onToggle: (id: string, on: boolean) => void;
  onMove: (id: string, to: number) => void;
}) {
  const { t } = useTranslation();
  const name = t('caseVideo.studio.photoName', { n });
  return (
    <li ref={itemRef} className={cx('flex min-w-0 flex-col items-center gap-0.5', lifted && 'opacity-0')} data-testid={`ph-${itemId}`} data-on={on}>
      <button
        type="button"
        data-reorder-main
        data-photo-item={itemId}
        aria-pressed={on}
        aria-label={`${name}, ${t(on ? 'caseVideo.studio.photoOff' : 'caseVideo.studio.photoOn')}`}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
        onClick={() => onToggle(itemId, !on)}
        {...(handle ?? {})}
        className={cx(
          'relative block aspect-square min-h-11 w-full select-none overflow-hidden rounded-xl border-2 bg-surface-2 reorder-handle touch-pan-y focus-visible:ring-[3px] focus-visible:ring-accent/30 [-webkit-touch-callout:none]',
          on ? 'border-accent' : 'border-line',
        )}
      >
        {photo && <img src={thumbUrl(photo)} alt="" draggable={false} className={cx('size-full object-cover', !on && 'opacity-40 grayscale')} />}
        <span dir="ltr" className="absolute start-1 top-1 grid min-w-5 place-items-center rounded-full bg-rail/85 px-1 text-[11.5px] font-bold leading-5 text-white backdrop-blur-sm">
          {n}
        </span>
        <span className={cx('absolute end-1 top-1 grid size-5 place-items-center rounded-full', on ? 'bg-accent text-on-accent shadow-sm' : 'bg-surface/90 text-ink-3')}>
          {on ? <Check className="size-3" aria-hidden /> : <EyeOff className="size-3" aria-hidden />}
        </span>
      </button>
      <Menu
        align="end"
        trigger={
          <button
            type="button"
            aria-label={`${name}: ${t('caseVideo.studio.photoEarlier')} / ${t('caseVideo.studio.photoLater')}`}
            data-testid={`ph-menu-${itemId}`}
            className="grid size-11 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30"
          >
            <MoreHorizontal className="size-5" aria-hidden />
          </button>
        }
        items={[
          { label: t('caseVideo.studio.photoEarlier'), disabled: n === 1, onSelect: () => onMove(itemId, n - 2) },
          { label: t('caseVideo.studio.photoLater'), disabled: n === total, onSelect: () => onMove(itemId, n) },
          { label: t(on ? 'caseVideo.studio.photoOff' : 'caseVideo.studio.photoOn'), onSelect: () => onToggle(itemId, !on) },
        ]}
      />
    </li>
  );
});

// ----------------------------------------------------------------------------------------------------------------- a strip of photos

function PhotoStrip({
  ownerId,
  items,
  byId,
  onEdits,
}: {
  ownerId: string;
  items: readonly StripItem[];
  byId: ReadonlyMap<string, PhotoRecord>;
  onEdits: (fn: (e: Edits) => Edits) => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLUListElement>(null);
  const els = useRef<(HTMLLIElement | null)[]>([]);
  const refocus = useRef<string | null>(null);
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const onEditsRef = useRef(onEdits);
  onEditsRef.current = onEdits;

  const g = useReorderGesture({
    enabled: items.length > 1,
    count: items.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => listRef.current,
    keys: 'both',
    onMove: (from, to, via) => {
      if (via === 'key') refocus.current = idsRef.current[from] ?? null;
      onEditsRef.current((e) => setPhotoOrder(e, ownerId, moveItem(idsRef.current, from, to)));
    },
    describeMove: (pos, total) => t('caseVideo.studio.photoMoved', { pos, total }),
  });
  const { onPointerDown, onKeyDown, onClickCapture, onContextMenu } = g;
  const count = items.length;
  const places = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        ref: (el: HTMLLIElement | null) => void (els.current[i] = el),
        handle: { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => onPointerDown(e, i), onKeyDown: (e: KeyboardEvent<HTMLElement>) => onKeyDown(e, i), onClickCapture, onContextMenu } as Handle,
      })),
    [count, onPointerDown, onKeyDown, onClickCapture, onContextMenu],
  );
  const order = ids.join();
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) listRef.current?.querySelector<HTMLElement>(`button[data-photo-item="${id}"]`)?.focus();
  }, [order]);

  const toggle = useCallback((id: string, on: boolean) => onEditsRef.current((e) => setFlag(e, id, on)), []);
  const move = useCallback((id: string, to: number) => onEditsRef.current((e) => setPhotoOrder(e, ownerId, moveItem(idsRef.current, idsRef.current.indexOf(id), to))), [ownerId]);

  const lifted = g.drag ? items[g.drag.from] : undefined;
  return (
    <>
      <ul ref={listRef} className="grid grid-cols-4 gap-2 min-[480px]:grid-cols-5 sm:grid-cols-6" data-testid={`strip-${ownerId}`}>
        {g.order.map((i) => {
          const it = items[i]!;
          return <Tile key={it.id} itemId={it.id} photo={byId.get(it.photoId)} n={i + 1} total={count} on={it.on} lifted={g.drag?.from === i} handle={count > 1 ? places[i]!.handle : null} itemRef={places[i]!.ref} onToggle={toggle} onMove={move} />;
        })}
      </ul>
      <div className="sr-only" aria-live="polite">
        {g.announce}
      </div>
      {g.drag && lifted && typeof document !== 'undefined'
        ? createPortal(
            <div aria-hidden ref={g.floatRef} className="pointer-events-none fixed left-0 top-0 z-[var(--z-toast)] will-change-transform" style={{ width: g.drag.w }}>
              <div className="aspect-square scale-[1.05] cursor-grabbing overflow-hidden rounded-xl border-2 border-accent bg-surface-2 shadow-lg">
                {byId.get(lifted.photoId) && <img src={thumbUrl(byId.get(lifted.photoId)!)} alt="" draggable={false} className="size-full object-cover" />}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// ----------------------------------------------------------------------------------------------------------------- a choice of one photo

/** One photo out of several, chosen by tap (the cover, the "before" or "after" of the reveal). */
function Pick({
  label,
  testId,
  options,
  value,
  byId,
  none,
  onPick,
}: {
  label: string;
  testId: string;
  options: readonly string[];
  value: string | null;
  byId: ReadonlyMap<string, PhotoRecord>;
  none?: string;
  onPick: (photoId: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-4 gap-2 min-[480px]:grid-cols-5 sm:grid-cols-6" data-testid={testId}>
      {none !== undefined && (
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          data-testid={`${testId}-none`}
          onClick={() => onPick(null)}
          className={cx('grid aspect-square min-h-11 w-full place-items-center rounded-xl border-2 px-1 text-center text-[11.5px] font-semibold leading-tight', value === null ? 'border-accent bg-accent-soft text-accent-text' : 'border-dashed border-line text-ink-3')}
        >
          {none}
        </button>
      )}
      {options.map((id, i) => {
        const on = value === id;
        const photo = byId.get(id);
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={`${t('caseVideo.studio.photoName', { n: i + 1 })}${on ? `, ${label}` : ''}`}
            data-testid={`${testId}-${id}`}
            onClick={() => onPick(id)}
            className={cx('relative block aspect-square min-h-11 w-full overflow-hidden rounded-xl border-2 bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30', on ? 'border-accent' : 'border-line hover:border-line-strong')}
          >
            {photo && <img src={thumbUrl(photo)} alt="" draggable={false} className="size-full object-cover" />}
            {on && (
              <span className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-accent text-on-accent shadow-sm">
                <Check className="size-3" aria-hidden />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------------------------- the tab

export function PhotosPanel({
  outline,
  base,
  photos,
  onEdits,
}: {
  outline: readonly OutlineScene[];
  base: Pick<Storyboard, 'aspects' | 'wipePool'>;
  photos: readonly PhotoRecord[];
  onEdits: (fn: (e: Edits) => Edits) => void;
}) {
  const { t } = useTranslation();
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const candidates = useMemo(() => Object.keys(base.aspects).filter((id) => byId.has(id)), [base.aspects, byId]);
  const intro = outline.find((s) => s.kind === 'intro');
  const wipe = outline.find((s) => s.kind === 'wipe');
  const cover = intro?.photos[0]?.on ? intro.photos[0].photoId : null;
  const wipeBefore = wipe?.photos[0]?.photoId ?? null;
  const wipeAfter = wipe?.photos[1]?.photoId ?? null;

  const strips = useMemo(
    () =>
      ORDER.flatMap((chapter) =>
        outline
          .filter((s) => s.chapter === chapter && s.on && s.kind !== 'wipe' && s.kind !== 'intro')
          .flatMap((s, si, all) => {
            // a tooth chapter is named by its tooth ("Tooth 16 · 2/3"), not by the part's number
            const heading = (extra?: string) =>
              chapter === 'tooth' ? [s.lines[0]?.text ?? '', /-p(\d+)$/.exec(s.id)?.[1] ? t('caseVideo.studio.part', { n: /-p(\d+)$/.exec(s.id)![1] }) : '', extra].filter(Boolean).join(' · ') : [t(`caseVideo.studio.${CHAPTER_KEY[chapter]}`), all.length > 1 ? t('caseVideo.studio.part', { n: si + 1 }) : '', extra].filter(Boolean).join(' · ');
            const own = s.photos.length ? [{ owner: s.id, heading: heading(), items: s.photos as StripItem[] }] : [];
            const rows = s.lines.filter((l) => l.on && l.photos.length).map((l) => ({ owner: l.id, heading: heading(l.text), items: l.photos as StripItem[] }));
            return [...own, ...rows];
          }),
      ),
    [outline, t],
  );

  return (
    <div className="flex flex-col gap-6" data-testid="studio-photos">
      <div>
        <h3 className="text-[14px] font-bold text-ink">{t('caseVideo.studio.photos')}</h3>
        <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.photosHint')}</p>
      </div>

      {intro && candidates.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="vs-cover">
          <div>
            <h4 id="vs-cover" className="text-[13.5px] font-bold text-ink">
              {t('caseVideo.studio.cover')}
            </h4>
            <p className="text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.coverHint')}</p>
          </div>
          <Pick label={t('caseVideo.studio.coverCurrent')} testId="cover" options={candidates} value={cover} byId={byId} none={t('caseVideo.studio.coverNone')} onPick={(id) => onEdits((e) => setCover(e, id))} />
        </section>
      )}

      {wipe && (
        <section className="flex flex-col gap-3" aria-labelledby="vs-reveal">
          <div>
            <h4 id="vs-reveal" className="text-[13.5px] font-bold text-ink">
              {t('caseVideo.studio.reveal')}
            </h4>
            <p className="text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.revealHint')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold text-ink-2">{t('caseVideo.studio.revealBefore')}</span>
            <Pick label={t('caseVideo.studio.revealBefore')} testId="wipe-before" options={base.wipePool.before} value={wipeBefore} byId={byId} onPick={(id) => id && onEdits((e) => setWipe(e, 'before', id))} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold text-ink-2">{t('caseVideo.studio.revealAfter')}</span>
            <Pick label={t('caseVideo.studio.revealAfter')} testId="wipe-after" options={base.wipePool.after} value={wipeAfter} byId={byId} onPick={(id) => id && onEdits((e) => setWipe(e, 'after', id))} />
          </div>
        </section>
      )}

      {strips.length === 0 && <p className="text-[13px] text-ink-3">{t('caseVideo.studio.noPhotosHere')}</p>}
      {strips.map((s) => (
        <section key={s.owner} className="flex flex-col gap-1.5" data-testid={`strip-section-${s.owner}`}>
          <h4 dir="auto" className="text-[13px] font-bold leading-snug text-ink">
            {s.heading}
          </h4>
          <PhotoStrip ownerId={s.owner} items={s.items} byId={byId} onEdits={onEdits} />
        </section>
      ))}
    </div>
  );
}
