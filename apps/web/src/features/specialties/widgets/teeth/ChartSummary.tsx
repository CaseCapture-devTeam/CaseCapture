/**
 * The summary under a tooth chart ("Recorded" / "Planned treatment"), shared by the findings chart and the planning chart: one bordered list,
 * one row per option in use. A row reads like a small record: the option's own top-view symbol at the start, its name (the root in bold,
 * the kind it was narrowed to on a quieter second line), the number of teeth at the end, and the teeth themselves as chips underneath.
 * A row is one button: it selects those teeth on the map and opens the chart's pop-up for them.
 */
import { useTranslation } from 'react-i18next';
import { Clock, X } from 'lucide-react';
import { ancestorsOf, pathLabel, plainOptionLabel, segmentLabel, type ToothOption, type ToothOptionLabels } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import type { MarkContext } from './marks';
import { OcclusalSwatch } from './MouthChart';

/** One option in use, ready to print. */
export interface SummaryRow {
  /** The option id ("caries", "caries.deep"): the swatch, the key and the row's data attribute. */
  id: string;
  /** The root's name ("Caries"). */
  root: string;
  /** The rest of the path ("deep", "with a periapical lesion"), when the option is a branch. */
  sub?: string;
  /** FDI numbers, in chart order: what a tap on the row selects. */
  teeth: string[];
  /** The same teeth as text in the chart's numbering system (one each), notes included. */
  chips: string[];
  /** The teeth are a group (the whole mouth, an arch, a quarter): its words ("Full mouth"). Then they are said in words instead of one chip each. */
  group?: string;
  /** The team page: some of these teeth wait for the lead's approval. `pill` is "Waiting for the lead", `who` the names (never colour alone: an icon and words). */
  waiting?: { pill: string; who: string };
}

/**
 * The name of an option split into its root and the rest of its path, from the tree's structure (never by cutting a printed string). With `plain` (the findings), an option that has a
 * plainer name than its path ("Calculus" for "Pocket · calculus") is one bold line with that name; the others split as always.
 */
export function splitName(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string, lang: 'en' | 'ar', plain = false): { root: string; sub?: string } {
  if (plain && id.includes('.')) {
    const own = plainOptionLabel(nodes, labels, id, lang);
    if (own !== pathLabel(nodes, labels, id, lang)) return { root: own };
  }
  const [first, ...rest] = ancestorsOf(id).map((a) => segmentLabel(nodes, labels, a, lang));
  return rest.length ? { root: first, sub: rest.join(' · ') } : { root: first };
}

interface Props {
  side: 'findings' | 'plan';
  heading: string;
  rows: readonly SummaryRow[];
  marks?: MarkContext;
  /** The data attribute each row carries with its option id (tests and hooks rely on it). */
  rowAttr: 'data-status' | 'data-plan-summary-item';
  /** A data attribute for the list itself. */
  listAttr?: 'data-plan-summary' | 'data-summary-list';
  clearLabel?: string;
  onClear?: () => void;
  onSelect?: (teeth: string[]) => void;
  /** A list to read (the team page): rows are plain text rows, not buttons, and there is no Clear button. */
  readOnly?: boolean;
}

export function ChartSummary({ side, heading, rows, marks, rowAttr, listAttr, clearLabel, onClear, onSelect, readOnly = false }: Props) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.language.startsWith('ar');
  const sep = rtl ? '، ' : ', ';
  return (
    <div className="min-w-0" data-chart-summary>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-[13px] font-bold text-ink-2">{heading}</h4>
        {!readOnly && onClear && (
          <Button variant="ghost" size="sm" icon={<X className="size-4" />} onClick={onClear}>
            {clearLabel}
          </Button>
        )}
      </div>
      {rows.length > 0 && (
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface" aria-live={readOnly ? undefined : 'polite'} {...(listAttr ? { [listAttr]: '' } : {})}>
        {rows.map((r) => {
          const name = r.sub ? `${r.root} · ${r.sub}` : r.root;
          const content = (
            <>
              <OcclusalSwatch side={side} id={r.id} marks={marks} className="row-span-2 size-7 shrink-0" />
              <span className="min-w-0 pt-0.5">
                <span className="block text-[13.5px] font-semibold leading-snug text-ink">{r.root}</span>
                {r.sub && <span className="block text-[12.5px] leading-snug text-ink-3">{r.sub}</span>}
                {r.waiting && (
                  <span className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-semibold text-warn" data-summary-waiting>
                    <Clock className="size-3 shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">{r.waiting.who ? `${r.waiting.pill} · ${r.waiting.who}` : r.waiting.pill}</span>
                  </span>
                )}
              </span>
              <span
                className={cx('min-w-6 rounded-full bg-surface-2 px-2 py-0.5 text-center text-[12px] font-semibold tabular-nums text-ink-3', !readOnly && 'transition-colors duration-150 group-hover:bg-surface-3')}
                data-summary-count
              >
                {r.teeth.length}
              </span>
              {/* numbers keep their chart order (left to right) in every language; in Arabic the row still starts under the name, on the right */}
              <span dir="ltr" className={cx('col-start-2 col-end-4 flex min-w-0 flex-wrap gap-1', rtl ? 'justify-end' : 'justify-start')} data-summary-teeth>
                {(r.group ? [r.group] : r.chips).map((c, i) => (
                  <span key={r.group ?? `${r.teeth[i]}`} className={cx('rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-2', !readOnly && 'transition-colors duration-150 group-hover:bg-surface-3')}>
                    {c}
                  </span>
                ))}
              </span>
            </>
          );
          return (
            <li key={r.id} {...{ [rowAttr]: r.id }}>
              {readOnly ? (
                <div className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 px-3 py-2.5 text-start">{content}</div>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect?.(r.teeth)}
                  aria-label={t('widgets.teeth.summaryRow', { count: r.teeth.length, name, teeth: r.group ?? r.chips.join(sep) }) + (r.waiting ? `. ${r.waiting.who ? `${r.waiting.pill} · ${r.waiting.who}` : r.waiting.pill}` : '')}
                  className={cx(
                    'group grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 px-3 py-2.5 text-start',
                    'transition-colors duration-150 hover:bg-surface-2 active:bg-surface-3',
                    'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50',
                  )}
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      )}
    </div>
  );
}
