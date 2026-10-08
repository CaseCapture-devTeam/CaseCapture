import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Stethoscope } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { Card, EmptyState, cx } from '@/ui/primitives';
import { effectiveSchema, toolHasData } from '@/features/specialties/widgets/effective';
import { readContextFor, toolOf } from '@/features/specialties/widgets/registry';
import { interpret, pick, type Lang } from '@/features/specialties/widgets/schema';
import type { Specialty } from '@/features/specialties/catalog';
import { TEETH_TOOL } from '../cycle/autoDiagnosis';
import { RemovedNotice, useClinicalTools } from './ClinicalStep';

/**
 * The words that sum a tool up on its closed row: its headline when it has one ("Skeletal Class II"), else how much of it is filled, else "Not filled yet".
 * Never throws (a row must always draw): an unreadable record just says it holds data.
 */
export function toolResult(sp: Specialty, c: Pick<CaseRecord, 'patient' | 'widgets'>, id: string, lang: Lang, words: { empty: string; filled: (filled: number, total: number) => string; some: string }): string {
  const data = c.widgets?.[id];
  if (!toolHasData(sp, id, data)) return words.empty;
  try {
    const tool = toolOf(id);
    if (!tool?.schema) return words.some;
    const reading = interpret(effectiveSchema(sp, tool.schema), data, readContextFor(c));
    if (reading.headline) return pick(reading.headline, lang);
    return reading.total > 0 ? words.filled(reading.filled, reading.total) : words.some;
  } catch {
    return words.some;
  }
}

/**
 * "Records", the left half of the Diagnose chapter: the specialty's clinical tools. The tooth chart comes first and is open; every other tool is a row that shows its name and
 * its one-line result and opens in place to its full form. A form that was opened once is only hidden when the row closes, never taken out of the page (so what was typed, and
 * an open picker, survive), and a tool's code and form are fetched only when its row is first opened. A tool the template dropped but the case still holds data in keeps its notice.
 */
export function RecordsPanel() {
  const { t, c, sp, ids, removed, form, name, lang, editing, toggleEditing } = useClinicalTools();
  const all = [...ids, ...removed];
  const chartFirst = all.includes(TEETH_TOOL) ? [TEETH_TOOL, ...all.filter((x) => x !== TEETH_TOOL)] : all;
  // The tooth chart is open from the start; so is the only tool a specialty has (a row you must tap to see its one form would only be a hurdle).
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(chartFirst.length === 1 || chartFirst[0] === TEETH_TOOL ? chartFirst.slice(0, 1) : []));
  // Forms that were opened once stay mounted; a tool that arrives later (a template change) is simply closed.
  const [seen, setSeen] = useState<ReadonlySet<string>>(open);
  const toggle = (id: string) => {
    setSeen((cur) => (cur.has(id) ? cur : new Set([...cur, id])));
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const words = {
    empty: t('cycle.recordsEmpty'),
    filled: (filled: number, total: number) => t('cycle.recordsFilled', { filled, total }),
    some: t('cycle.recordsSome'),
  };

  return (
    <Card as="section" aria-labelledby="records-title" data-records className="flex flex-col gap-3 p-4 sm:p-5">
      <div>
        <h3 id="records-title" className="text-[16px] font-bold text-ink">
          {t('cycle.recordsTitle')}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.recordsHint')}</p>
      </div>
      {chartFirst.length === 0 ? (
        <EmptyState icon={<Stethoscope className="size-6" />} title={t('clinical.subtitle')} />
      ) : (
        <ul className="flex flex-col">
          {chartFirst.map((id, i) => {
            const isRemoved = removed.includes(id);
            const chart = id === TEETH_TOOL && !isRemoved;
            return (
              <li key={id} data-record={id} className={cx(i > 0 && 'border-t border-line')}>
                {chart ? (
                  // The tooth chart is the page's own picture: no row, always open. In this narrow column it lays out the way it does on a phone (see `.chart-stacked`).
                  <div data-record-chart className="chart-stacked py-1">
                    {form(id)}
                  </div>
                ) : (
                  <Row
                    id={id}
                    title={name(id) || id}
                    result={toolResult(sp, c, id, lang, words)}
                    filled={toolHasData(sp, id, c.widgets?.[id])}
                    open={open.has(id)}
                    onToggle={() => toggle(id)}
                    // the form is built the first time the row opens, and then only hidden
                    mounted={seen.has(id) || open.has(id)}
                    removedKind={isRemoved ? { open: editing.has(id), onToggle: () => toggleEditing(id) } : undefined}
                    form={() => form(id)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Row({
  id,
  title,
  result,
  filled,
  open,
  onToggle,
  mounted,
  removedKind,
  form,
}: {
  id: string;
  title: string;
  result: string;
  filled: boolean;
  open: boolean;
  onToggle: () => void;
  mounted: boolean;
  removedKind?: { open: boolean; onToggle: () => void };
  form: () => ReactNode;
}) {
  const panel = useId();
  return (
    <div data-record-row={id} data-open={open ? 'true' : 'false'}>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={onToggle}
          className="flex min-h-12 w-full items-center gap-3 rounded-lg px-1 text-start outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
        >
          <span className="min-w-0 flex-1 text-[14px] text-ink-2">
            <span className="font-semibold text-ink">{title}</span>
            <span aria-hidden className="mx-1.5 text-ink-3">
              ·
            </span>
            <span data-record-result className={cx('break-words', filled ? 'font-bold text-ink' : 'text-ink-3')}>
              {result}
            </span>
          </span>
          <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
      </h4>
      {/* Hidden, not unmounted, once opened: the form keeps what was typed in it. */}
      <div id={panel} hidden={!open} className="pb-3 pt-2">
        {mounted && (
          <>
            {removedKind && <RemovedNotice open={removedKind.open} onToggle={removedKind.onToggle} />}
            {(!removedKind || removedKind.open) && form()}
          </>
        )}
      </div>
    </div>
  );
}
