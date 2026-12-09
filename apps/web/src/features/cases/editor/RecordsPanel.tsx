import { Stethoscope } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { Card, EmptyState } from '@/ui/primitives';
import { StepFold, StepList, type FoldState } from '@/ui/fold';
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
function toolSummary(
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
const toolResult = (sp: Specialty, c: Pick<CaseRecord, 'patient' | 'widgets'>, id: string, lang: Lang, words: Parameters<typeof toolSummary>[4]): string => toolSummary(sp, c, id, lang, words).result;

/**
 * "Records", the left half of the Diagnose chapter: the specialty's clinical tools as numbered steps, in the order to work through them. Step 1 is the tooth chart (always open); every other tool is
 * a row that shows its number (a tick once it holds data), its name and its one-line result, and opens in place to its full form. At the foot of an open tool, "Next: <the next tool>" closes it, opens the
 * next one and brings its heading into view; after the last one it leads on to the problems. On first showing, the first tool with nothing filled in yet is open. A form that was opened once is only
 * hidden when the row closes, never taken out of the page (so what was typed, and an open picker, survive), and a tool's code and form are fetched only when its row is first opened. A tool the
 * template dropped but the case still holds data in keeps its notice.
 */
/** The name without its explanation in brackets, for a button that must fit on one line: "Case complexity (based on the ABO Discrepancy Index)" becomes "Case complexity". */
const shortName = (name: string): string => name.replace(/\s*[(（][^)）]*[)）]\s*$/, '').trim() || name;

export function RecordsPanel({ mode = 'all' }: { mode?: 'all' | 'chart' | 'others' } = {}) {
  const { t, c, sp, ids, removed, form, name, lang, editing, toggleEditing } = useClinicalTools();
  const all = [...ids, ...removed];
  const ordered = all.includes(TEETH_TOOL) ? [TEETH_TOOL, ...all.filter((x) => x !== TEETH_TOOL)] : all;
  // PROTOTYPE (branch proto/diagnose-simple): the chart alone, or every record except the chart
  if (mode === 'chart') {
    return ordered.includes(TEETH_TOOL) ? <div data-record-chart className="chart-stacked">{form(TEETH_TOOL)}</div> : null;
  }
  const chartFirst = mode === 'others' ? ordered.filter((x) => x !== TEETH_TOOL) : ordered;
  if (mode === 'others' && chartFirst.length === 0) return null;
  const isChart = (id: string) => id === TEETH_TOOL && !removed.includes(id);
  const words = {
    empty: t('cycle.recordsEmpty'),
    filled: (filled: number, total: number) => t('cycle.recordsFilled', { filled, total }),
    some: t('cycle.recordsSome'),
    derived: (count: number, source: string | undefined) => (source ? t('cycle.recordsFrom', { count, source }) : t('cycle.recordsFromOther', { count })),
  };
  const total = chartFirst.length;
  const stateOf = (s: ToolState): FoldState => (s === 'done' ? 'done' : s === 'derived' ? 'partly' : 'todo');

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
        // The tooth chart is open from the start; so is the only tool a specialty has (a row you must tap to see its one form would only be a hurdle); so is the first tool with nothing
        // filled in yet. A form that was opened once is only hidden when its step closes (so what was typed, and an open picker, survive); a tool that arrives later is simply closed.
        <StepList
          surface="card"
          progress
          label={t('cycle.recordsTitle')}
          nextLabel={(next) => t('cycle.recordsNext', { name: next })}
          onLast={{ label: t('cycle.recordsNextDiagnosis'), run: () => goToDiagnosis({ focus: true }) }}
          data={{ 'data-records-steps': '' }}
          nextData={{ 'data-records-next': '' }}
        >
          {chartFirst.map((id, i) => {
            const title = name(id) || id;
            if (isChart(id)) {
              const state: ToolState = toolHasData(sp, id, c.widgets?.[id]) ? 'done' : 'empty';
              // The tooth chart is the page's own picture: step 1, open from the start like every other step it can be closed, and its form stays in the page. In this narrow column it lays out the way it does on a phone (see `.chart-stacked`).
              return (
                <StepFold
                  key={id}
                  id={id}
                  title={title}
                  state={stateOf(state)}
                  stateAttr={state}
                  defaultOpen
                  keepMounted="always"
                  short={shortName(title)}
                  level={4}
                  srStatus={t('cycle.recordsStep', { n: i + 1, total, state: t(`cycle.recordsState.${state}`) })}
                  data={{ li: { 'data-record': id }, heading: { 'data-record-head': '' } }}
                >
                  <div data-record-chart className="chart-stacked py-1">
                    {form(id)}
                  </div>
                </StepFold>
              );
            }
            const isRemoved = removed.includes(id);
            const summary = toolSummary(sp, c, id, lang, words);
            return (
              <StepFold
                key={id}
                id={id}
                title={shortName(title)}
                titleText={shortName(title)}
                {...(shortName(title) !== title ? { note: title.slice(shortName(title).length).trim(), label: title } : {})}
                summary={summary.result}
                state={stateOf(summary.state)}
                stateAttr={summary.state}
                level={4}
                short={shortName(title)}
                srStatus={t('cycle.recordsStep', { n: i + 1, total, state: t(`cycle.recordsState.${summary.state}`) })}
                data={{ li: { 'data-record': id }, row: { 'data-record-row': id }, heading: { 'data-record-head': '' }, summary: { 'data-record-result': '' } }}
              >
                {isRemoved && <RemovedNotice open={editing.has(id)} onToggle={() => toggleEditing(id)} controls={`removed-form-${id}`} />}
                {(!isRemoved || editing.has(id)) && (isRemoved ? <div id={`removed-form-${id}`}>{form(id)}</div> : form(id))}
              </StepFold>
            );
          })}
        </StepList>
      )}
    </Card>
  );
}
