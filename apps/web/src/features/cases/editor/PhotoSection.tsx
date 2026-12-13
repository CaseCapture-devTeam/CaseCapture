import { useTranslation } from 'react-i18next';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { Badge, cx, inputCls } from '@/ui/primitives';
import { PhotoGrid } from './PhotoGrid';
import { useDropValue, useDropZones } from './photoDrop';

/**
 * One category of the photos page: its header (name, count, "Move all to"), the one-time hint and the grid of its photos.
 * While a photo from another category is dragged over it the whole section is outlined, which is also what tells the person that
 * letting go will put the photo here (on its header or any empty space of the section: at the end).
 */
export function PhotoSection({
  cat,
  list,
  c,
  cats,
  flashId,
  canPair,
  showHint,
  onOpen,
  onEdit,
  onEditPicture,
  onBeforeAfter,
  onReorder,
  onMoveAll,
}: {
  cat: PhotoCategory;
  /** The photos of this category, in order. */
  list: PhotoRecord[];
  c: CaseRecord;
  cats: PhotoCategory[];
  flashId: string | null;
  canPair: boolean;
  /** The "hold and drag" hint goes under this section's header. */
  showHint: boolean;
  onOpen: (p: PhotoRecord) => void;
  onEdit: (p: PhotoRecord) => void;
  onEditPicture: (p: PhotoRecord) => void;
  onBeforeAfter: (p: PhotoRecord) => void;
  /** A photo of this category was moved from `from` to `to` among its photos. */
  onReorder: (category: string, from: number, to: number) => void;
  onMoveAll: (list: PhotoRecord[], to: string) => void;
}) {
  const { t } = useTranslation();
  const zones = useDropZones();
  const targeted = useDropValue(zones, (s) => s.over?.via === 'grid' && s.over.category === cat.id, false);
  return (
    <div
      ref={zones?.sectionRef(cat.id)}
      data-photo-section={cat.id}
      data-drop-target={targeted ? '' : undefined}
      className={cx('rounded-[var(--radius)]', targeted && 'bg-accent-soft/30 outline-2 outline-offset-4 outline-accent')}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[14.5px] font-bold text-ink">{cat.label}</h3>
          <Badge>{list.length}</Badge>
        </div>
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onMoveAll(list, e.target.value);
            e.target.value = '';
          }}
          aria-label={t('photos.moveAll')}
          className={cx(inputCls, 'h-8 !w-auto pe-7 text-[12.5px] pointer-coarse:h-11')}
        >
          <option value="">{t('photos.moveAll')}</option>
          {cats
            .filter((x) => x.id !== cat.id)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
        </select>
      </div>
      {showHint && <p className="-mt-1 mb-2.5 text-[12px] text-ink-3">{t('photos.reorderHint')}</p>}
      <PhotoGrid
        category={cat.id}
        list={list}
        c={c}
        cats={cats}
        flashId={flashId}
        canPair={canPair}
        onOpen={onOpen}
        onEdit={onEdit}
        onEditPicture={onEditPicture}
        onBeforeAfter={onBeforeAfter}
        onReorder={(from, to) => onReorder(cat.id, from, to)}
      />
    </div>
  );
}
