import { memo, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, Ellipsis, History, Pencil, Sparkles, Trash2 } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { deletePhoto, recategorize, restorePhoto } from '@/features/photos/service';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { Card, cx, inputCls } from '@/ui/primitives';
import { Menu, toast, type MenuItem } from '@/ui/overlays';
import { objectUrl } from '@/lib/hooks';
import { PendingBadge } from '@/features/drive/PendingPhotos';

/** Where a photo stood in the case's "beside the name", "before" and "after" lists, so a deletion can be undone completely. */
export interface PhotoRoles {
  hero: boolean;
  /** Position in `beforeIds` / `afterIds`, or -1. */
  before: number;
  after: number;
}

export function rolesOf(c: CaseRecord | null, id: string): PhotoRoles {
  return { hero: c?.heroId === id, before: c?.beforeIds.indexOf(id) ?? -1, after: c?.afterIds.indexOf(id) ?? -1 };
}

/** Put a photo back into the roles it had (only where nothing else has taken the place since). */
export function restoreRoles(d: CaseRecord, id: string, r: PhotoRoles) {
  if (r.hero && d.heroId === null) d.heroId = id;
  if (r.before >= 0 && !d.beforeIds.includes(id)) d.beforeIds.splice(Math.min(r.before, d.beforeIds.length), 0, id);
  if (r.after >= 0 && !d.afterIds.includes(id)) d.afterIds.splice(Math.min(r.after, d.afterIds.length), 0, id);
}

/**
 * A round toggle on top of a photo. Icon only on a narrow tile (hover shows its name as a tooltip, a long press does on touch);
 * on a wide tile (a phone showing one tile per row) its short name is written beside the icon.
 */
export function RoleToggle({ on, label, text, icon, onClick }: { on: boolean; label: string; text: string; icon: ReactNode; onClick: () => void }) {
  const [tip, setTip] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  const clear = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <span className="relative">
      <button
        type="button"
        data-chip-action
        aria-pressed={on}
        aria-label={label}
        title={label}
        onClick={() => {
          if (suppress.current) {
            suppress.current = false;
            return;
          }
          onClick();
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          clear();
          timer.current = window.setTimeout(() => {
            suppress.current = true;
            setTip(true);
            timer.current = window.setTimeout(() => setTip(false), 1600);
          }, 450);
        }}
        onPointerUp={clear}
        onPointerCancel={clear}
        onPointerLeave={clear}
        onContextMenu={(e) => e.preventDefault()}
        className={cx(
          'inline-flex h-8 min-w-8 items-center justify-center rounded-full shadow-sm backdrop-blur-sm pointer-coarse:h-11 pointer-coarse:min-w-11 @[18rem]:gap-1.5 @[18rem]:px-3',
          'transition-[background-color,color,transform] duration-150 active:scale-95',
          on ? 'bg-accent text-on-accent' : 'bg-rail/70 text-white hover:bg-rail',
        )}
      >
        <span className={cx('grid place-items-center [&>svg]:size-4', on && '[&>svg]:fill-current')}>{icon}</span>
        <span className="hidden text-[12.5px] font-semibold @[18rem]:inline" aria-hidden>
          {text}
        </span>
      </button>
      {tip && (
        <span
          role="status"
          className="pointer-events-none absolute start-0 top-full z-[var(--z-popover)] mt-1 whitespace-nowrap rounded-md bg-rail px-2 py-1 text-[12px] font-semibold text-white shadow-lg"
        >
          {label}
        </span>
      )}
    </span>
  );
}

/** A round button on the photo, at its top-end corner. */
const cornerBtn =
  'grid size-8 place-items-center rounded-full bg-rail/70 text-white shadow-sm backdrop-blur-sm transition-colors duration-150 pointer-coarse:size-11';

/**
 * One tile. It is memoised: while a tile is dragged the grid redraws on every slot change, and the tiles must not follow (a grid of
 * photos redrawn on each change is what made dragging jerky). So every prop has to stay the same across such a redraw: the callbacks
 * are the grid's own (the tile calls them with its photo) and `handle` is one per place in the list, made once.
 */
export const PhotoCard = memo(function PhotoCard({
  p,
  c,
  cats,
  flash,
  lifted,
  handle,
  canPair,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
}: {
  p: PhotoRecord;
  c: CaseRecord;
  cats: PhotoCategory[];
  flash: boolean;
  /** This tile is being dragged: it is drawn empty (the floating copy and the dashed slot take its place). */
  lifted?: boolean;
  /** The hold-and-drag gesture handlers (see useReorderGesture); the image area is the drag handle. */
  handle?: Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onKeyDown' | 'onClickCapture' | 'onContextMenu'>;
  /** There are at least two real photos, so a before/after picture can be made from this one (unless it is itself a pair). */
  canPair: boolean;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  /** For a before/after picture: edit it as a plain picture instead of in the maker. */
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
}) {
  const { t } = useTranslation();

  const isCover = p.cover;
  const isHero = c.heroId === p.id;
  const isBefore = c.beforeIds.includes(p.id);
  const isAfter = c.afterIds.includes(p.id);

  const toggleBefore = () => {
    useEditor.getState().update((d) => {
      d.beforeIds = d.beforeIds.includes(p.id) ? d.beforeIds.filter((x) => x !== p.id) : [...d.beforeIds, p.id];
    });
  };
  const toggleAfter = () => {
    useEditor.getState().update((d) => {
      d.afterIds = d.afterIds.includes(p.id) ? d.afterIds.filter((x) => x !== p.id) : [...d.afterIds, p.id];
    });
  };
  const onCategoryChange = async (to: string) => {
    if (to === p.category) return;
    const from = p.autoCategory;
    await recategorize(p, to, c.specialty);
    await useEditor.getState().refreshPhotos();
    if (from && from !== to) {
      const label = cats.find((x) => x.id === to)?.label ?? to;
      toast(t('photos.learned', { cat: label }));
    }
  };
  /** Removes the photo at once (and from the cover / "beside the name" / before / after choices); the toast's Undo brings it all back. */
  const handleDelete = async () => {
    const roles = rolesOf(useEditor.getState().c, p.id);
    await deletePhoto(p.id);
    useEditor.getState().update((d) => {
      if (d.heroId === p.id) d.heroId = null;
      d.beforeIds = d.beforeIds.filter((x) => x !== p.id);
      d.afterIds = d.afterIds.filter((x) => x !== p.id);
    });
    await useEditor.getState().refreshPhotos();
    toast(t('photos.deleted'), {
      action: {
        label: t('common.undo'),
        run: async () => {
          await restorePhoto(p);
          // Only while the same case is still open: the roles live in the case, which may have been closed since.
          if (useEditor.getState().c?.id === p.caseId) useEditor.getState().update((d) => restoreRoles(d, p.id, roles));
          await useEditor.getState().refreshPhotos();
        },
      },
    });
  };

  const badges = [
    isCover && t('photos.roleCover'),
    isHero && t('photos.hero'),
    isBefore && t('photos.before'),
    isAfter && t('photos.after'),
    p.composite && t('photoEditor.beforeAfterBadge'),
    p.edit && t('photoEditor.edited'),
  ].filter(Boolean) as string[];

  const editLabel = t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit');
  // What is left in the menu once Edit and Delete are on the photo itself. With nothing left there is no menu.
  const menu: MenuItem[] = [
    ...(p.composite
      ? [
          { label: editLabel, icon: <Pencil />, onSelect: () => onEdit(p) },
          { label: t('photoEditor.editPicture'), icon: <Pencil />, onSelect: () => onEditPicture(p) },
        ]
      : []),
    ...(canPair && !p.composite ? [{ label: t('photoEditor.beforeAfterWithThis'), icon: <Columns2 />, onSelect: () => onBeforeAfter(p) }] : []),
  ];

  return (
    <Card
      id={`photo-${p.id}`}
      className={cx('group/card flex scroll-mt-24 flex-col gap-2 overflow-hidden p-2 transition-shadow duration-200', flash && 'ring-2 ring-accent', lifted && 'opacity-0')}
    >
      <div
        {...handle}
        className={cx('@container relative overflow-hidden rounded-lg bg-surface-2', handle && 'touch-pan-y select-none [-webkit-touch-callout:none]')}
      >
        <button
          type="button"
          data-reorder-main
          onClick={() => onOpen(p)}
          aria-label={`${t('photos.view')}: ${p.name}`}
          aria-keyshortcuts={handle ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined}
          className="block aspect-[4/3] w-full"
        >
          {/* A before/after picture is wide: the whole of it is shown, not just its middle. */}
          <img data-patient-photo src={objectUrl(p.thumb)} alt="" draggable={false} className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} loading="lazy" />
        </button>
        {p.pending && <PendingBadge label />}
        <div className="absolute start-1.5 top-1.5 flex gap-1 pointer-coarse:gap-1.5">
          <RoleToggle on={isBefore} label={t('photos.tipBefore')} text={t('photos.before')} icon={<History />} onClick={toggleBefore} />
          <RoleToggle on={isAfter} label={t('photos.tipAfter')} text={t('photos.after')} icon={<Sparkles />} onClick={toggleAfter} />
        </div>
        <div className="absolute end-1.5 top-1.5 flex gap-1 pointer-coarse:gap-1.5">
          <button
            type="button"
            data-chip-action
            onClick={() => onEdit(p)}
            aria-label={`${editLabel}: ${p.name}`}
            title={editLabel}
            className={cx(cornerBtn, 'hover:bg-rail')}
          >
            <Pencil className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            data-chip-action
            onClick={() => void handleDelete()}
            aria-label={`${t('photos.deletePhoto')}: ${p.name}`}
            title={t('photos.deletePhoto')}
            className={cx(cornerBtn, 'hover:bg-danger hover:text-on-danger focus-visible:bg-danger focus-visible:text-on-danger')}
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </div>
        {badges.length > 0 && (
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex flex-wrap gap-1" aria-hidden>
            {badges.map((b) => (
              <span key={b} className="rounded-full bg-rail/80 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                {b}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex min-h-5 items-center gap-1">
        <p className="min-w-0 flex-1 truncate px-0.5 text-[12.5px] font-medium text-ink-2" title={p.name}>
          {p.name}
          {p.edit && <span className="sr-only"> ({t('photoEditor.edited')})</span>}
        </p>
        {menu.length > 0 && (
          <Menu
            trigger={
              <button
                type="button"
                aria-label={t('photos.options')}
                title={t('photos.options')}
                className="-my-1.5 grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink pointer-coarse:size-11"
              >
                <Ellipsis className="size-4" aria-hidden />
              </button>
            }
            items={menu}
          />
        )}
      </div>
      <select
        value={p.category}
        onChange={(e) => void onCategoryChange(e.target.value)}
        aria-label={t('photos.moveTo')}
        className={cx(inputCls, 'h-9 px-2 pe-6 text-[12.5px] pointer-coarse:h-11')}
      >
        {cats.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
    </Card>
  );
});
