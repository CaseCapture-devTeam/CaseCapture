import { memo, type HTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { PendingBadge } from '@/features/drive/PendingPhotos';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { EmptyPhotoOverlay } from '@/features/photos/emptyPhoto';
import { cx } from '@/ui/primitives';
import { fitMarks, photoMarks } from './photoMarks';

/**
 * A photo on a phone: a small square thumbnail, three or more to a row. The whole tile is one button. A tap opens the photo's actions
 * panel (`PhotoActionsSheet`), and the tile is also the drag handle (hold and drag to reorder, Alt+Arrow from a keyboard), so it carries
 * none of the buttons of the wide tile. What the photo is used for shows as small marks along the bottom of the thumbnail.
 *
 * Memoised like `PhotoCard`: every prop must stay the same across a redraw of the grid while a tile is dragged.
 */
export const PhotoTile = memo(function PhotoTile({
  p,
  c,
  flash,
  lifted,
  handle,
  onSelect,
}: {
  p: PhotoRecord;
  c: CaseRecord;
  flash: boolean;
  /** This tile is being dragged: it is drawn empty (the floating copy and the dashed slot take its place). */
  lifted?: boolean;
  /** The hold-and-drag gesture handlers (see useReorderGesture); the tile itself is the drag handle. */
  handle: Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onKeyDown' | 'onClickCapture' | 'onContextMenu'>;
  onSelect: (p: PhotoRecord) => void;
}) {
  const { t } = useTranslation();
  const marks = photoMarks(p, c, t);
  const { shown, more } = fitMarks(marks);
  const label = marks.length > 0 ? t('photoTile.tileLabelMarks', { name: p.name, marks: marks.join(', ') }) : t('photoTile.tileLabel', { name: p.name });

  return (
    <div id={`photo-${p.id}`} className={cx('relative scroll-mt-24 rounded-lg transition-shadow duration-200', flash && 'ring-2 ring-accent', lifted && 'opacity-0')}>
      <button
        type="button"
        data-reorder-main
        {...handle}
        onClick={(e) => {
          // Some touch browsers do not focus a tapped button; the panel gives focus back to whatever had it when it opened, so it is given here.
          e.currentTarget.focus({ preventScroll: true });
          onSelect(p);
        }}
        aria-label={label}
        aria-haspopup="dialog"
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
        className="relative block aspect-square w-full reorder-handle touch-pan-y select-none overflow-hidden rounded-lg bg-surface-2 [-webkit-touch-callout:none]"
      >
        <img data-patient-photo src={thumbUrl(p)} alt="" draggable={false} className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} loading="lazy" />
        <EmptyPhotoOverlay p={p} />
        {p.pending && <PendingBadge className="!bottom-auto end-1 top-1" />}
        {marks.length > 0 && (
          <span className="pointer-events-none absolute inset-x-1 bottom-1 flex flex-wrap gap-0.5" aria-hidden>
            {shown.map((m) => (
              <span key={m} className="max-w-full truncate rounded-full bg-rail/80 px-1.5 py-[3px] text-[11px] font-semibold leading-none text-white backdrop-blur-sm">
                {m}
              </span>
            ))}
            {more > 0 && <span dir="ltr" className="rounded-full bg-rail/80 px-1.5 py-[3px] text-[11px] font-semibold leading-none text-white backdrop-blur-sm">+{more}</span>}
          </span>
        )}
      </button>
    </div>
  );
});
