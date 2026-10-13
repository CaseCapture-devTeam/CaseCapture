import { useEffect, useId, useState, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown, Stethoscope } from 'lucide-react';
import type { TFunction } from 'i18next';
import type { CaseRecord } from '@/domain/types';
import { Card, EmptyState, cx } from '@/ui/primitives';
import { effectiveSchema, readContextForSpecialty, toolHasData } from '@/features/specialties/widgets/effective';
import { toolOf } from '@/features/specialties/widgets/registry';
import { interpret, pick, type Lang } from '@/features/specialties/widgets/schema';
import type { Specialty } from '@/features/specialties/catalog';
import { TEETH_TOOL } from '../cycle/autoDiagnosis';
import { RemovedNotice, useClinicalTools } from './ClinicalStep';
import { goToDiagnosis } from './goToDiagnosis';

/** Where a tool stands: it holds data of the dentist's own (done), only values taken from another tool (derived), or nothing yet (empty). */
export type ToolState = 'done' | 'derived' | 'empty';

export interface ToolSummary {
  state: ToolState;
  /** The words that sum the tool up on its closed row. */
  result: string;
  /** How many of its values were filled in from another tool because the dentist has not chosen. */
  derived: number;
}

/**
 * The words that sum a tool up on its closed row: its headline when it has one ("Skeletal Class II"), else how much of it is filled, else "Not filled yet". A tool that holds nothing of the
 * dentist's own but already has values taken from another tool says so ("6 from ceph"). Never throws (a row must always draw): an unreadable record just says it holds data.
 */
export function toolSummary(
  sp: Specialty,
  c: Pick<CaseRecord, 'patient' | 'widgets'>,
  id: string,
  lang: Lang,
  words: { empty: string; filled: (filled: number, total: number) => string; some: string; derived: (count: number, source: string | undefined) => string },
): ToolSummary {
  const data = c.widgets?.[id];
  const own = toolHasData(sp, id, data);
  try {
    const tool = toolOf(id);
    if (!tool?.schema) return own ? { state: 'done', result: words.some, derived: 0 } : { state: 'empty', result: words.empty, derived: 0 };
    const reading = interpret(effectiveSchema(sp, tool.schema), data, readContextForSpecialty(c, sp));
    if (!own) {
      if (reading.derived <= 0) return { state: 'empty', result: words.empty, derived: 0 };
      const sources = new Set(Object.values(reading.fields).filter((r) => !r.hidden && r.derivedFrom).map((r) => pick(r.derivedFrom!.label, lang)));
      return { state: 'derived', result: words.derived(reading.derived, sources.size === 1 ? [...sources][0] : undefined), derived: reading.derived };
    }
    if (reading.headline) return { state: 'done', result: pick(reading.headline, lang), derived: reading.derived };
    return { state: 'done', result: reading.total > 0 ? words.filled(reading.filled, reading.total) : words.some, derived: reading.derived };
  } catch {
    return own ? { state: 'done', result: words.some, derived: 0 } : { state: 'empty', result: words.empty, derived: 0 };
  }
}

/** The one-line result of a tool (see {@link toolSummary}). */
export const toolResult = (sp: Specialty, c: Pick<CaseRecord, 'patient' | 'widgets'>, id: string, lang: Lang, words: Parameters<typeof toolSummary>[4]): string => toolSummary(sp, c, id, lang, words).result;

/** The circle at the start of a step: its number, a tick once the tool holds data of the dentist's own, a dashed edge while it only has values taken from another tool. */
function StepMark({ n, total, state, t }: { n: number; total: number; state: ToolState; t: TFunction }) {
  return (
    <>
      <span
        aria-hidden
        data-step-mark
        data-state={state}
        className={cx(
          'tnum grid size-8 shrink-0 place-items-center rounded-full border text-[13px] font-bold',
          state === 'done' && 'border-ok bg-ok-soft text-ok',
          state === 'derived' && 'border-dashed border-accent bg-accent-soft text-accent-text',
          state === 'empty' && 'border-line bg-surface-2 text-ink-2',
        )}
      >
        {state === 'done' ? <Check className="size-4" strokeWidth={3} /> : n}
      </span>
      <span className="sr-only">{t('cycle.recordsStep', { n, total, state: t(`cycle.recordsState.${state}`) })}</span>
    </>
  );
}

/**
 * "Records", the left half of the Diagnose chapter: the specialty's clinical tools as numbered steps, in the order to work through them. Step 1 is the tooth chart (always open); every other tool is
 * a row that shows its number (a tick once it holds data), its name and its one-line result, and opens in place to its full form. At the foot of an open tool, "Next: <the next tool>" closes it, opens the
 * next one and brings its heading into view; after the last one it leads on to the problems. On first showing, the first tool with nothing filled in yet is open. A form that was opened once is only
 * hidden when the row closes, never taken out of the page (so what was typed, and an open picker, survive), and a tool's code and form are fetched only when its row is first opened. A tool the
 * template dropped but the case still holds data in keeps its notice.
 */
export function RecordsPanel() {
  const { t, c, sp, ids, removed, form, name, lang, editing, toggleEditing } = useClinicalTools();
  const all = [...ids, ...removed];
  const chartFirst = all.includes(TEETH_TOOL) ? [TEETH_TOOL, ...all.filter((x) => x !== TEETH_TOOL)] : all;
  const isChart = (id: string) => id === TEETH_TOOL && !removed.includes(id);
  // The tooth chart is open from the start; so is the only tool a specialty has (a row you must tap to see its one form would only be a hurdle); so is the first tool with nothing filled in yet.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    const start = new Set<string>();
    if (chartFirst.length === 1 || (chartFirst[0] !== undefined && isChart(chartFirst[0]))) start.add(chartFirst[0]!);
    const first = chartFirst.find((id) => !isChart(id) && !toolHasData(sp, id, c.widgets?.[id]));
    if (first) start.add(first);
    return start;
  });
  // Forms that were opened once stay mounted; a tool that arrives later (a template change) is simply closed.
  const [seen, setSeen] = useState<ReadonlySet<string>>(open);
  // The row "Next" opened: its heading is brought into view and takes the focus once it is on the page.
  const [arrive, setArrive] = useState<{ id: string; n: number } | null>(null);
  const toggle = (id: string) => {
    setSeen((cur) => (cur.has(id) ? cur : new Set([...cur, id])));
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const next = (id: string) => {
    const nextId = chartFirst[chartFirst.indexOf(id) + 1];
    // the tooth chart stays open (it is the page's own picture); any other tool closes
    setOpen((cur) => {
      const out = new Set(cur);
      if (!isChart(id)) out.delete(id);
      if (nextId) out.add(nextId);
      return out;
    });
    if (nextId) {
      setSeen((cur) => (cur.has(nextId) ? cur : new Set([...cur, nextId])));
      setArrive((cur) => ({ id: nextId, n: (cur?.n ?? 0) + 1 }));
    } else goToDiagnosis({ focus: true });
  };
  useEffect(() => {
    if (!arrive) return;
    const head = document.querySelector<HTMLElement>(`[data-record="${arrive.id}"] [data-record-head]`);
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    head?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    // the heading is the button of the row: focus without letting the browser jump to it a second time
    document.querySelector<HTMLElement>(`[data-record-row="${arrive.id}"] button[aria-expanded]`)?.focus({ preventScroll: true });
  }, [arrive]);
  const words = {
    empty: t('cycle.recordsEmpty'),
    filled: (filled: number, total: number) => t('cycle.recordsFilled', { filled, total }),
    some: t('cycle.recordsSome'),
    derived: (count: number, source: string | undefined) => (source ? t('cycle.recordsFrom', { count, source }) : t('cycle.recordsFromOther', { count })),
  };
  const total = chartFirst.length;

  return (
    <Card as="section" aria-labelledby="records-title" data-records className="flex flex-col gap-3 p-4 sm:p-5">
      <div>
        <h3 id="records-title" className="text-[16px] font-bold text-ink">
          {t('cycle.recordsTitle')}
        </h3>
      </div>
      {chartFirst.length === 0 ? (
        <EmptyState icon={<Stethoscope className="size-6" />} title={t('clinical.subtitle')} />
      ) : (
        <ol data-records-steps className="flex flex-col">
          {chartFirst.map((id, i) => {
            const isRemoved = removed.includes(id);
            const chart = isChart(id);
            const nextId = chartFirst[i + 1];
            const foot = (
              <NextBar label={nextId ? t('cycle.recordsNext', { name: name(nextId) || nextId }) : t('cycle.recordsNextDiagnosis')} onNext={() => next(id)} />
            );
            if (chart) {
              const state: ToolState = toolHasData(sp, id, c.widgets?.[id]) ? 'done' : 'empty';
              return (
                <li key={id} data-record={id} className={cx(i > 0 && 'border-t border-line')}>
                  {/* The tooth chart is the page's own picture: step 1, always open (no row to tap). In this narrow column it lays out the way it does on a phone (see `.chart-stacked`). */}
                  <h4 data-record-head className="flex min-h-12 items-center gap-3 px-1 text-[15px] font-bold text-ink">
                    <StepMark n={i + 1} total={total} state={state} t={t} />
                    {name(id) || id}
                  </h4>
                  <div data-record-chart className="chart-stacked py-1">
                    {form(id)}
                  </div>
                  {foot}
                </li>
              );
            }
            const summary = toolSummary(sp, c, id, lang, words);
            return (
              <li key={id} data-record={id} className={cx(i > 0 && 'border-t border-line')}>
                <Row
                  id={id}
                  n={i + 1}
                  total={total}
                  title={name(id) || id}
                  summary={summary}
                  open={open.has(id)}
                  onToggle={() => toggle(id)}
                  // the form is built the first time the row opens, and then only hidden
                  mounted={seen.has(id) || open.has(id)}
                  removedKind={isRemoved ? { open: editing.has(id), onToggle: () => toggleEditing(id) } : undefined}
                  form={() => form(id)}
                  foot={foot}
                  t={t}
                />
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/** "Next: Cephalometric analysis": full width on a phone, at the end of the line on a larger screen; the arrow turns around in Arabic. */
function NextBar({ label, onNext }: { label: string; onNext: () => void }) {
  return (
    <div className="flex pb-3 pt-1 sm:justify-end">
      {/* a plain button (not the shared Button): a tool's name can be long, so the label wraps instead of running off a phone screen */}
      <button
        type="button"
        data-records-next
        onClick={onNext}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 py-2.5 text-center text-[15px] font-semibold text-ink outline-none transition-colors hover:border-line-strong hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none sm:w-auto"
      >
        <span className="min-w-0">{label}</span>
        <ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
      </button>
    </div>
  );
}

function Row({
  id,
  n,
  total,
  title,
  summary,
  open,
  onToggle,
  mounted,
  removedKind,
  form,
  foot,
  t,
}: {
  id: string;
  n: number;
  total: number;
  title: string;
  summary: ToolSummary;
  open: boolean;
  onToggle: () => void;
  mounted: boolean;
  removedKind?: { open: boolean; onToggle: () => void };
  form: () => ReactNode;
  foot: ReactNode;
  t: TFunction;
}) {
  const panel = useId();
  return (
    <div data-record-row={id} data-open={open ? 'true' : 'false'} data-state={summary.state}>
      <h4 data-record-head>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={onToggle}
          className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1 py-1.5 text-start outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
        >
          <StepMark n={n} total={total} state={summary.state} t={t} />
          <span className="min-w-0 flex-1 text-[14px] text-ink-2">
            <span className="block text-[15px] font-bold text-ink sm:inline">{title}</span>
            <span aria-hidden className="mx-1.5 hidden text-ink-3 sm:inline">
              ·
            </span>
            <span data-record-result className={cx('block break-words sm:inline', summary.state === 'done' ? 'font-semibold text-ink' : summary.state === 'derived' ? 'font-semibold text-accent-text' : 'text-ink-3')}>
              {summary.result}
            </span>
          </span>
          <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
      </h4>
      {/* Hidden, not unmounted, once opened: the form keeps what was typed in it. */}
      <div id={panel} hidden={!open} className="pb-1 pt-2">
        {mounted && (
          <>
            {removedKind && <RemovedNotice open={removedKind.open} onToggle={removedKind.onToggle} />}
            {(!removedKind || removedKind.open) && form()}
            {foot}
          </>
        )}
      </div>
    </div>
  );
}
