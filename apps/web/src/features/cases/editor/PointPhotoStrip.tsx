import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Camera, Trash2, Unlink } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { objectUrl } from '@/lib/hooks';
import { confirmDialog, toast } from '@/ui/overlays';
import { useLightbox, type LightboxItem } from '@/ui/Lightbox';
import { useEditorWords } from './useEditorWords';
import { cx } from '@/ui/primitives';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { unlinkFromPoint } from './pointPhotoActions';
import type { PointTarget } from './PointPhotoSheet';
import { removePhoto } from './usePhotoActions';

/** The thumbnails shown on a point before "+n". */
export const THUMBS_SHOWN = 3;

/** What the photos strip and the camera need to know about a point. */
export type PointRef = Pick<DiagnosisPoint, 'key' | 'text' | 'teeth' | 'photos'>;

/** What the sheet is told for a point: its key, its words, and the tooth when the point is about exactly one. */
export const targetOf = (p: Pick<PointRef, 'key' | 'text' | 'teeth'>): PointTarget => ({ key: p.key, label: p.text, ...(p.teeth.length === 1 ? { tooth: p.teeth[0] } : {}) });

/** The photo records of a point, in the order they were added (a link to a photo that is gone is skipped). */
function usePointPhotoRecords(point: Pick<PointRef, 'photos'>): PhotoRecord[] {
  const photos = useEditor((s) => s.photos);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  return useMemo(() => point.photos.flatMap((x) => (byId.has(x.id) ? [byId.get(x.id)!] : [])), [point.photos, byId]);
}

/**
 * The app's viewer on a point's photos, starting at `index`. Each photo has two extra buttons: take it OFF this point (it stays in the case and on its other points)
 * and delete it (the usual question first, since the whole case loses it).
 */
export function openPointViewer(point: Pick<PointRef, 'key' | 'text'>, list: readonly PhotoRecord[], index: number, t: TFunction, say: (text: string) => string = (x) => x): void {
  const items: LightboxItem[] = list.map((photo) => ({
    src: objectUrl(photo.blob)!,
    caption: photo.name,
    actions: [
      {
        label: t('pointPhotos.takeOff'),
        icon: <Unlink className="size-4" aria-hidden />,
        onSelect: () => {
          unlinkFromPoint(point.key, photo.id);
          toast(t('pointPhotos.takenOff', { point: say(point.text) }));
        },
      },
      {
        label: t('pointPhotos.deletePhoto'),
        icon: <Trash2 className="size-4" aria-hidden />,
        danger: true,
        onSelect: async () => {
          const ok = await confirmDialog({ title: t('pointPhotos.deleteTitle'), body: t('pointPhotos.deleteBody'), confirmLabel: t('pointPhotos.deleteConfirm'), danger: true });
          if (ok) await removePhoto(photo, t);
        },
      },
    ],
  }));
  useLightbox.getState().open(items, index);
}

/**
 * The camera button of a point, with the number of its photos: one tap opens "Add a photo to…". 44 px square, the same size with or without a number, so a point
 * that gets its first photo does not change the row.
 */
export function PointCameraButton({ point, onOpen, className }: { point: PointRef; onOpen: (target: PointTarget) => void; className?: string }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const n = usePointPhotoRecords(point).length;
  return (
    <button
      type="button"
      data-point-camera={point.key}
      data-count={n}
      aria-label={n ? t('pointPhotos.cameraCount', { point: sayDerived(point.text), count: n }) : t('pointPhotos.camera', { point: sayDerived(point.text) })}
      title={t('pointPhotos.camera', { point: sayDerived(point.text) })}
      onClick={() => onOpen(targetOf(point))}
      className={cx(
        'relative grid size-11 shrink-0 place-items-center rounded-xl border outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50',
        n ? 'border-accent/50 bg-accent-soft text-accent-text hover:bg-accent-soft/70' : 'border-line bg-surface text-ink-3 hover:bg-surface-2 hover:text-ink',
        className,
      )}
    >
      <Camera className="size-[18px]" aria-hidden />
      {n > 0 && (
        <span aria-hidden className="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-bold leading-5 text-on-accent tnum">
          {n}
        </span>
      )}
    </button>
  );
}

/**
 * The small pictures of a point under its row: the first three, then "+n". A tap opens the viewer on that photo. Nothing at all while the point has no photo, so a
 * point without photos keeps its one-line row.
 */
export function PointThumbs({ point, className }: { point: PointRef; className?: string }) {
  const { t } = useTranslation();
  const { sayDerived } = useEditorWords();
  const list = usePointPhotoRecords(point);
  if (!list.length) return null;
  const shown = list.slice(0, THUMBS_SHOWN);
  const more = list.length - shown.length;
  return (
    <ul data-point-thumbs={point.key} className={cx('flex flex-wrap items-center gap-1.5', className)}>
      {shown.map((p, i) => (
        <li key={p.id}>
          <button
            type="button"
            data-point-thumb={p.id}
            aria-label={t('pointPhotos.thumb', { n: i + 1, total: list.length, point: sayDerived(point.text) })}
            title={p.name}
            onClick={() => openPointViewer(point, list, i, t, sayDerived)}
            className="block size-11 overflow-hidden rounded-lg border border-line bg-surface-2 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
          >
            <img data-patient-photo src={thumbUrl(p)} alt="" draggable={false} loading="lazy" className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')} />
          </button>
        </li>
      ))}
      {more > 0 && (
        <li>
          <button
            type="button"
            data-point-more
            aria-label={t('pointPhotos.moreThumbs', { count: more, point: sayDerived(point.text) })}
            onClick={() => openPointViewer(point, list, shown.length, t, sayDerived)}
            className="grid size-11 place-items-center rounded-lg border border-line bg-surface-2 text-[13px] font-bold text-ink-2 outline-none tnum hover:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/50"
          >
            +{more}
          </button>
        </li>
      )}
    </ul>
  );
}
