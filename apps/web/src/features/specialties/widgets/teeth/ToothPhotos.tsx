import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import { plainOptionLabel, rootOf, type ToothOption, type ToothOptionLabels } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { usablePhotoIds } from '@/features/cases/editor/StepPhotos';
import { PointPhotoSheet, type PointTarget } from '@/features/cases/editor/PointPhotoSheet';
import { pointKeyOfItem } from '@/features/cases/pointPhotos';
import { TEETH_TOOL } from '@/features/cases/cycle/autoDiagnosis';
import { rowIdOf } from '@/features/cases/toothRows';
import { optionRows, parseToothChart, recordedTeeth, type ToothChartData } from './model';
import { toothText } from './numbering';
import { useToothTree } from './options.store';
import { cx } from '@/ui/primitives';
import type { Lang } from '../schema';

/**
 * The camera of a finding, inside the tooth pop-up of the findings chart: one small button per finding the selected tooth (or ALL the selected teeth) holds, "Caries ·
 * deep" with the number of its photos, one tap opens "Add a photo to…" for that finding, with the tooth when exactly one is selected (several teeth: the photo is
 * attached to the finding with no tooth). A finding is a ROW of the diagnosis (the teeth chosen together): the button is the row of the selected tooth; when the selected teeth
 * are in several rows of one finding there is one button for each of those rows, with its teeth after the name.
 *
 * NOTHING UNDER THE FINGER MOVES: the row is always there, with the height of its buttons, and it never wraps. A finding that is chosen adds its button at the END of
 * the row (which scrolls sideways when it is full); a finding taken off removes its button, and an empty row says so in words in the same height. So a tap on an
 * option below never pushes it up or down.
 */
export function ToothPhotos({ teeth, held, nodes, labels, lang, chart: given }: { teeth: readonly string[]; held: readonly string[]; nodes: readonly ToothOption[]; labels?: ToothOptionLabels; lang: Lang; chart?: ToothChartData }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const [target, setTarget] = useState<PointTarget | null>(null);
  const tree = useToothTree(c?.specialty);
  const stored = useMemo(() => parseToothChart(c?.widgets?.[TEETH_TOOL], tree), [c?.widgets, tree]);
  const chart = given ?? stored;
  if (!c) return null;

  const usable = usablePhotoIds(photos, c.specialty);
  const tooth = teeth.length === 1 ? teeth[0] : undefined;
  // "Other (note)" is never written into the diagnosis, so there is no finding to put a photo on.
  // one button per ROW the selected teeth are in (usually one): the row has the finding's id, plus the teeth when the finding has several rows
  const buttons = held
    .filter((id) => rootOf(id) !== 'other')
    .flatMap((option) => {
      const rows = optionRows(chart, option, recordedTeeth(chart).filter((f) => chart.teeth[f]?.status.includes(option)));
      const touched = rows.filter((r) => r.some((f) => teeth.includes(f)));
      return (touched.length ? touched : rows.slice(0, 1)).map((row) => ({ option, row, id: rowIdOf(option, row, rows.length), several: touched.length > 1 }));
    });
  const countOf = (key: string) => (c.pointPhotos?.points[key] ?? []).filter((x) => usable.has(x.id)).length;

  return (
    <section data-tooth-photos aria-label={t('pointPhotos.toothTitle')} className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-2">
        <Camera className="size-4 text-accent-text" aria-hidden />
        {t('pointPhotos.toothTitle')}
      </h3>
      <div className="flex min-h-11 items-center">
        {buttons.length === 0 ? (
          <p data-tooth-photos-none className="line-clamp-2 text-[12.5px] leading-snug text-ink-3">
            {t('pointPhotos.toothNone')}
          </p>
        ) : (
          <ul className="scroll-thin -mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 py-0.5">
            {buttons.map(({ option, row, id, several }) => {
              const key = pointKeyOfItem({ tool: TEETH_TOOL, id });
              const name = plainOptionLabel(nodes, labels, option, lang);
              const label = several ? `${name} · ${row.map((f) => toothText(f, chart.system)).join(', ')}` : name;
              const n = countOf(key);
              const about = tooth ?? (row.length === 1 ? row[0] : undefined);
              return (
                <li key={id} className="shrink-0">
                  <button
                    type="button"
                    data-tooth-photo={id}
                    data-count={n}
                    aria-label={n ? t('pointPhotos.toothChipCount', { finding: label, count: n }) : t('pointPhotos.toothChip', { finding: label })}
                    onClick={() => setTarget({ key, label, ...(about ? { tooth: about } : {}) })}
                    className={cx(
                      'inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50',
                      n ? 'border-accent/50 bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
                    )}
                  >
                    <Camera className="size-4 shrink-0" aria-hidden />
                    <span className="whitespace-nowrap">{label}</span>
                    {n > 0 && (
                      <span aria-hidden className="min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-bold leading-5 text-on-accent tnum">
                        {n}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <PointPhotoSheet target={target} onClose={() => setTarget(null)} />
    </section>
  );
}
