/**
 * The "Suggested for this case" strip: chips a reading (or a chart) proposes for the key findings, a problem column or a plan row.
 * Nothing is added until the dentist taps a chip; an added chip shows as added and a tap on it takes it out again (undoable); a chip can
 * be dismissed and brought back. Used by the schema forms, the periodontal chart and the planned-treatment tooth chart.
 *
 * Where a chip goes (`place`) and how it is put there (`apply`) can be replaced by the host: the planned-treatment chart keeps its
 * plan chips in step with the chart and offers "a new row" when the specialty has no matching row. By default a chip goes where
 * `placementOf` says and is added by `applySuggestion` (suggest.ts).
 */
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, X } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useEditor, getSpecialty } from '@/app/stores';
import type { Specialty } from '@/features/specialties/catalog';
import { cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useGlobalFeatures } from '@/features/appconfig/store';
import type { Suggested } from './schema';
import { applySuggestion, placementOf, removeSuggestion, type Placement } from './suggest';
import { FoldToggle } from '@/ui/fold';

export interface SuggestionStripProps {
  suggested: Suggested[];
  dismissed: readonly string[] | undefined;
  onDismissed: (next: string[]) => void;
  specialty: string;
  /** Where a suggestion goes in this case (default: `placementOf`). A suggestion with no place is not offered. */
  place?: (c: CaseRecord, sp: Specialty, s: Suggested) => Placement | null;
  /** Put it there in ONE editor update (default: `applySuggestion`). Returns false when it was already there. */
  apply?: (p: Placement, s: Suggested, sp: Specialty) => boolean;
  /** Take it out again in ONE editor update (default: `removeSuggestion`). Returns false when it was not there. */
  remove?: (p: Placement, s: Suggested, sp: Specialty) => boolean;
}

export function SuggestionStrip({ suggested: offered, dismissed: dismissedList, onDismissed, specialty, place = placementOf, apply, remove }: SuggestionStripProps) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const [showDismissed, setShowDismissed] = useState(false);
  const titleId = useId(); // several tool cards can be on the page at once: an id of their own
  const sp = getSpecialty(specialty);
  // The connected case flow writes the key findings and the problem list from the records itself: only the plan chips are still offered to tap.
  const connected = useGlobalFeatures().cycle;
  const suggested = useMemo(() => (connected ? offered.filter((s) => s.target === 'plan') : offered), [connected, offered]);
  const dismissed = useMemo(() => new Set(dismissedList ?? []), [dismissedList]);

  const items = useMemo(() => {
    if (!c) return [];
    return suggested
      .map((s) => ({ s, p: place(c, sp, s) }))
      .filter((x): x is { s: (typeof x)['s']; p: NonNullable<(typeof x)['p']> } => !!x.p);
    // `sp` comes from the store by id: it only changes with the owner's content, which also changes `c`'s renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, suggested, specialty, place]);

  const open = items.filter((x) => !dismissed.has(x.s.id));
  const hiddenCount = items.length - open.length;
  const shown = showDismissed ? items : open;
  if (!shown.length && !hiddenCount) return null;

  const where = (p: NonNullable<(typeof items)[number]['p']>) =>
    p.kind === 'findings'
      ? t('widgets.suggested.findings')
      : p.kind === 'problem'
        ? t('widgets.suggested.problem', { column: p.where })
        : p.newRow
          ? t('toothPlan.newRow', { row: p.where })
          : t('widgets.suggested.plan', { row: p.where });

  const add = (x: (typeof items)[number]) => {
    const placeNow = c ? place(c, sp, x.s) : null;
    if (!placeNow || !(apply ?? ((p, s) => applySuggestion(p, s)))(placeNow, x.s, sp)) return;
    toast(t('widgets.suggested.addedToast', { text: x.s.text, where: where(x.p) }), {
      tone: 'ok',
      action: { label: t('widgets.suggested.undo'), run: () => useEditor.getState().undo() },
    });
  };
  const take = (x: (typeof items)[number]) => {
    const placeNow = c ? place(c, sp, x.s) : null;
    if (!placeNow?.present || !(remove ?? ((p, s) => removeSuggestion(p, s)))(placeNow, x.s, sp)) return;
    toast(t('widgets.suggested.removedToast', { text: x.s.text, where: where(x.p) }), {
      tone: 'ok',
      action: { label: t('widgets.suggested.undo'), run: () => useEditor.getState().undo() },
    });
  };
  const dismiss = (id: string) => onDismissed([...dismissed, id]);

  return (
    <section aria-labelledby={titleId} data-suggestions className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={titleId} className="text-[14px] font-bold text-ink">
          {t('widgets.suggested.title')}
        </h4>
        {hiddenCount > 0 && (
          <FoldToggle open={showDismissed} controls={`${titleId}-list`} onClick={() => setShowDismissed((v) => !v)} word={showDismissed ? t('widgets.suggested.hideDismissed') : t('widgets.suggested.showDismissed', { count: hiddenCount })} className="border-transparent bg-transparent text-accent-text hover:bg-transparent hover:underline" />
        )}
      </div>
      <p className="mt-0.5 text-[12.5px] text-ink-3">{t('widgets.suggested.hint')}</p>
      <ul id={`${titleId}-list`} className="mt-3 flex flex-wrap gap-2">
        {shown.map((x) => {
          const isDismissed = dismissed.has(x.s.id);
          return (
            <li key={x.s.id} className={cx('flex items-stretch overflow-hidden rounded-xl border', x.p.present ? 'border-ok/40 bg-ok-soft' : 'border-line bg-surface', isDismissed && 'opacity-60')}>
              <button
                type="button"
                aria-pressed={x.p.present}
                aria-label={x.p.present ? t('widgets.suggested.removeAria', { text: x.s.text, where: where(x.p) }) : t('widgets.suggested.addAria', { text: x.s.text, where: where(x.p) })}
                onClick={() => (x.p.present ? take(x) : isDismissed ? onDismissed([...dismissed].filter((d) => d !== x.s.id)) : add(x))}
                className={cx(
                  'flex min-h-11 flex-col items-start justify-center px-3 py-1 text-start outline-none transition-colors',
                  'focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50',
                  'hover:bg-surface-2',
                )}
              >
                <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                  {x.p.present ? <Check className="size-4 text-ok" aria-hidden /> : <Plus className="size-4 text-accent-text" aria-hidden />}
                  {x.s.text}
                </span>
                <span className="text-[11.5px] text-ink-3">{x.p.present ? t('widgets.suggested.addedHint') : isDismissed ? t('widgets.suggested.restore') : where(x.p)}</span>
              </button>
              {!x.p.present && !isDismissed && (
                <button
                  type="button"
                  aria-label={t('widgets.suggested.dismiss', { text: x.s.text })}
                  onClick={() => dismiss(x.s.id)}
                  className="grid w-9 place-items-center border-s border-line text-ink-3 outline-none hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50 pointer-coarse:w-11"
                >
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
