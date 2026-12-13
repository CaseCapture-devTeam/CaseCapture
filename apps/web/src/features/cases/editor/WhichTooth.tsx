import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { compareFdi, toothText } from '@/features/specialties/widgets/teeth/numbering';
import { toast } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { answerPhotoTooth } from './pointPhotoActions';

/** The most teeth offered in the question (a row of a whole mouth would offer thirty-two). */
const TEETH_OFFERED = 8;

/**
 * "Which tooth is this photo?" An old photo of a finding that is now one row for each tooth names no tooth, so it was put on the FIRST row and marked (see rowLinks.ts): this asks once,
 * under that row, with the teeth of the finding's rows and "Neither". One tap moves the photo to the row of its tooth, or keeps it here for good; the app never guesses. Nothing is drawn
 * for a row with no marked photo, so the row keeps its one line.
 * `siblings`: the rows of the same finding (this one included).
 */
export function WhichTooth({ point, siblings, numbering, className }: { point: Pick<DiagnosisPoint, 'key' | 'photos'>; siblings: readonly Pick<DiagnosisPoint, 'key' | 'teeth'>[]; numbering: Parameters<typeof toothText>[1]; className?: string }) {
  const { t } = useTranslation();
  const photos = useEditor((s) => s.photos);
  const asked = point.photos.filter((x) => x.q === true);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const offered = useMemo(() => {
    const rowOf = new Map<string, string>();
    for (const s of siblings) for (const f of s.teeth) if (!rowOf.has(f)) rowOf.set(f, s.key);
    return [...rowOf.keys()].sort(compareFdi).slice(0, TEETH_OFFERED).map((f) => ({ fdi: f, key: rowOf.get(f)! }));
  }, [siblings]);
  const shown = asked.filter((x) => byId.has(x.id));
  if (!shown.length || offered.length < 2) return null;
  return (
    <ul data-which-tooth className={cx('flex flex-col gap-2', className)}>
      {shown.map((x) => {
        const photo = byId.get(x.id)!;
        return (
          <li key={x.id} data-which-tooth-photo={x.id} className="rounded-xl border border-dashed border-warn/60 bg-warn-soft p-2.5">
            <div className="flex items-center gap-2.5">
              <img data-patient-photo src={thumbUrl(photo)} alt="" draggable={false} className={cx('size-11 shrink-0 rounded-lg border border-line', photo.composite ? 'object-contain' : 'object-cover')} />
              <p className="min-w-0 text-[13.5px] font-semibold text-ink">{t('pointPhotos.whichTooth')}</p>
            </div>
            <div role="group" aria-label={t('pointPhotos.whichToothFor', { name: photo.name })} className="mt-2 flex flex-wrap gap-2">
              {offered.map(({ fdi, key }) => (
                <button
                  key={fdi}
                  type="button"
                  data-which-tooth-pick={fdi}
                  onClick={() => {
                    if (answerPhotoTooth(point.key, x.id, fdi, key)) toast(t('pointPhotos.whichToothMoved', { n: toothText(fdi, numbering) }));
                  }}
                  className="min-h-11 min-w-11 rounded-full border border-line bg-surface px-3.5 text-[14px] font-semibold tabular-nums text-ink outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
                  aria-label={t('pointPhotos.whichToothPick', { n: toothText(fdi, numbering) })}
                >
                  <bdi dir="ltr">{toothText(fdi, numbering)}</bdi>
                </button>
              ))}
              <button
                type="button"
                data-which-tooth-neither
                title={t('pointPhotos.whichToothNeitherTitle')}
                onClick={() => answerPhotoTooth(point.key, x.id, null)}
                className="min-h-11 rounded-full border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
              >
                {t('pointPhotos.whichToothNeither')}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
