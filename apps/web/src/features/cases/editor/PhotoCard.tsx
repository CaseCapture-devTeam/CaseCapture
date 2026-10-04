import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, Crown, Ellipsis, History, Pencil, Sparkles, Star, Trash2 } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { deletePhoto, recategorize, restorePhoto, setPhotoCover } from '@/features/photos/service';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { Card, cx, inputCls } from '@/ui/primitives';
import { Menu, toast } from '@/ui/overlays';
import { objectUrl } from '@/lib/hooks';
import { PendingBadge } from '@/features/drive/PendingPhotos';

/** A round icon toggle on top of a photo. Hover shows its name (title); a long press on touch shows it too. */
export function RoleToggle({ on, label, icon, onClick }: { on: boolean; label: string; icon: ReactNode; onClick: () => void }) {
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
          'grid size-8 place-items-center rounded-full shadow-sm backdrop-blur-sm pointer-coarse:size-11',
          'transition-[background-color,color,transform] duration-150 active:scale-95',
          on ? 'bg-accent text-on-accent' : 'bg-rail/70 text-white hover:bg-rail',
        )}
      >
        <span className={cx('grid place-items-center [&>svg]:size-4', on && '[&>svg]:fill-current')}>{icon}</span>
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

export function PhotoCard({
  p,
  c,
  cats,
  flash,
  lifted,
  handle,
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
  onOpen: () => void;
  onEdit: () => void;
  /** For a before/after picture: edit it as a plain picture instead of in the maker. */
  onEditPicture: () => void;
  onBeforeAfter?: () => void;
}) {
  const { t } = useTranslation();

  const isCover = p.cover;
  const isHero = c.heroId === p.id;
  const isBefore = c.beforeIds.includes(p.id);
  const isAfter = c.afterIds.includes(p.id);

  const toggleCover = async () => {
    await setPhotoCover(p.id, !p.cover);
    await useEditor.getState().refreshPhotos();
  };
  const toggleHero = () => {
    useEditor.getState().update((d) => {
      d.heroId = d.heroId === p.id ? null : p.id;
    });
  };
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
  const handleDelete = async () => {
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

  return (
    <Card
      id={`photo-${p.id}`}
      className={cx('group/card flex scroll-mt-24 flex-col gap-2 overflow-hidden p-2 transition-shadow duration-200', flash && 'ring-2 ring-accent', lifted && 'opacity-0')}
    >
      <div
        {...handle}
        className={cx('relative overflow-hidden rounded-lg bg-surface-2', handle && 'touch-pan-y select-none [-webkit-touch-callout:none]')}
      >
        <button
          type="button"
          data-reorder-main
          onClick={onOpen}
          aria-label={`${t('photos.view')}: ${p.name}`}
          aria-keyshortcuts={handle ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined}
          className="block aspect-[4/3] w-full"
        >
          {/* A before/after picture is wide: the whole of it is shown, not just its middle. */}
          <img data-patient-photo src={objectUrl(p.thumb)} alt="" draggable={false} className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} loading="lazy" />
        </button>
        {p.pending && <PendingBadge label />}
        <div className="absolute start-1.5 top-1.5 grid grid-cols-4 gap-1 pointer-coarse:grid-cols-2 pointer-coarse:gap-1.5">
          <RoleToggle on={isCover} label={t('photos.tipCover')} icon={<Star />} onClick={() => void toggleCover()} />
          <RoleToggle on={isHero} label={t('photos.tipHero')} icon={<Crown />} onClick={toggleHero} />
          <RoleToggle on={isBefore} label={t('photos.tipBefore')} icon={<History />} onClick={toggleBefore} />
          <RoleToggle on={isAfter} label={t('photos.tipAfter')} icon={<Sparkles />} onClick={toggleAfter} />
        </div>
        <div className="absolute end-1.5 top-1.5">
          <Menu
            trigger={
              <button
                type="button"
                data-chip-action
                aria-label={t('photos.options')}
                title={t('photos.options')}
                className="grid size-8 place-items-center rounded-full bg-rail/70 text-white shadow-sm backdrop-blur-sm transition-colors duration-150 hover:bg-rail pointer-coarse:size-11"
              >
                <Ellipsis className="size-4" />
              </button>
            }
            items={[
              { label: t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit'), icon: <Pencil />, onSelect: onEdit },
              ...(p.composite ? [{ label: t('photoEditor.editPicture'), icon: <Pencil />, onSelect: onEditPicture }] : []),
              ...(onBeforeAfter ? [{ label: t('photoEditor.beforeAfterWithThis'), icon: <Columns2 />, onSelect: onBeforeAfter }] : []),
              { label: t('common.delete'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => void handleDelete() },
            ]}
          />
        </div>
        <button
          type="button"
          data-chip-action
          onClick={onEdit}
          aria-label={`${t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit')}: ${p.name}`}
          title={t(p.composite ? 'photoEditor.editPair' : 'photoEditor.edit')}
          className={cx(
            'absolute end-1.5 top-10 grid size-8 place-items-center rounded-full bg-rail/70 text-white shadow-sm backdrop-blur-sm transition-[opacity,background-color] duration-150 hover:bg-rail',
            'opacity-0 focus-visible:opacity-100 group-hover/card:opacity-100 pointer-coarse:top-14 pointer-coarse:size-11 pointer-coarse:opacity-100',
          )}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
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
      <p className="truncate px-0.5 text-[12.5px] font-medium text-ink-2" title={p.name}>
        {p.name}
        {p.edit && <span className="sr-only"> ({t('photoEditor.edited')})</span>}
      </p>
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
}
