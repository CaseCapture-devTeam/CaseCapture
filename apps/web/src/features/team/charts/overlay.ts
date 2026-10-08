import type { ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import type { ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import type { ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { Author, TeamView } from '../journal';
import { applyToFindings, applyToPlan } from './apply';
import { readChartLayer } from './read';
import type { ChartBatch, ChartSide } from './types';

/**
 * What the chart screens draw for edits that wait for the lead: "the chart as it will look if approved", with a mark on every tooth and option that is waiting.
 * Pure, and reading only what `teamView` gives plus the chart data. The REAL chart is never changed here (the lead's case keeps its teeth until he approves).
 */

/** The batches the screens should draw on a chart: the ones waiting, and the ones approved whose answer has not reached the shared copy yet (so an approved edit never flickers off). */
export const waitingChartBatches = (view: Pick<TeamView, 'chartBatches'>, side?: ChartSide): ChartBatch[] =>
  view.chartBatches.filter((b) => (b.state === 'waiting' || (b.state === 'approved' && !b.applied)) && (!side || b.side === side));

/**
 * The waiting batches the lead's REAL case holds (its `widgets.*._pending` layer), as batches the overlay can draw: for the case editor, which has the case but not the
 * team's journal. Oldest first; the same shapes `teamView` gives (`source: 'body'`).
 */
export const pendingBatches = (widgets: Record<string, unknown> | undefined): ChartBatch[] =>
  readChartLayer(widgets)
    .pending.filter((p) => !readChartLayer(widgets).decided.has(p.chartId))
    .map(({ chartId, side, by, at, ...core }) => ({ ...core, chartId, side, at, by, state: 'waiting' as const, applied: false, source: 'body' as const }));

/** The batches the lead still has to answer (waiting only), optionally for one chart. */
export const batchesToAnswer = (view: Pick<TeamView, 'chartBatches'>, side?: ChartSide): ChartBatch[] => view.chartBatches.filter((b) => b.state === 'waiting' && (!side || b.side === side));

/** What waits on one tooth. */
export interface ToothWaiting {
  /** Options the tooth will hold that it does not hold now. */
  add: string[];
  /** Options the tooth holds now that will be gone (cleared, or replaced by a branch or a parent). */
  remove: string[];
  /** A note on this tooth is waiting. */
  note: boolean;
  /** Who is waiting on this tooth (each once). */
  by: Author[];
  /** The batches that touch this tooth (oldest first). */
  chartIds: string[];
}

export interface ChartOverlay<T> {
  /** The chart as it will look when everything waiting is approved (the input when nothing waits). */
  chart: T;
  /** By FDI: only teeth that something waits on. */
  waiting: Record<string, ToothWaiting>;
  /** How many batches are drawn. */
  count: number;
}

const idsOf = (chart: ToothChartData | ToothPlanData, fdi: string, side: ChartSide): string[] => {
  const e = chart.teeth[fdi] as { status?: string[]; plan?: string[] } | undefined;
  return (side === 'findings' ? e?.status : e?.plan) ?? [];
};
const noteOf = (chart: ToothChartData | ToothPlanData, fdi: string): string => (chart.teeth[fdi] as { note?: string } | undefined)?.note ?? '';

function overlay<T extends ToothChartData | ToothPlanData>(side: ChartSide, data: T, batches: readonly ChartBatch[], apply: (d: T, b: ChartBatch) => T): ChartOverlay<T> {
  const mine = batches.filter((b) => b.side === side);
  if (!mine.length) return { chart: data, waiting: {}, count: 0 };
  let projected = data;
  const touched = new Map<string, { by: Map<string, Author>; chartIds: string[]; note: boolean }>();
  for (const b of [...mine].sort((x, y) => x.at - y.at || (x.chartId < y.chartId ? -1 : 1))) {
    projected = apply(projected, b);
    const teeth = new Set([...b.ops.map((o) => o.fdi), ...(b.note ?? []).map((n) => n.fdi)]);
    for (const fdi of teeth) {
      const t = touched.get(fdi) ?? { by: new Map<string, Author>(), chartIds: [] as string[], note: false };
      t.by.set(b.by.userId, b.by);
      t.chartIds.push(b.chartId);
      if ((b.note ?? []).some((n) => n.fdi === fdi)) t.note = true;
      touched.set(fdi, t);
    }
  }
  const waiting: Record<string, ToothWaiting> = {};
  for (const fdi of [...touched.keys()].sort(compareFdi)) {
    const before = idsOf(data, fdi, side);
    const after = idsOf(projected, fdi, side);
    const t = touched.get(fdi)!;
    const add = after.filter((x) => !before.includes(x));
    const remove = before.filter((x) => !after.includes(x));
    const note = t.note && noteOf(projected, fdi) !== noteOf(data, fdi);
    // A tooth where the waiting batches change nothing (they only repeat what the chart says) has nothing to mark.
    if (!add.length && !remove.length && !note) continue;
    waiting[fdi] = { add, remove, note, by: [...t.by.values()], chartIds: t.chartIds };
  }
  return { chart: projected, waiting, count: mine.length };
}

/**
 * The chart as it will look if the batches are approved, with a mark per tooth and option that waits. `side` says which chart `data` is (it is also found from the
 * data when left out: a chart whose teeth hold `plan` lists is the plan chart). Batches of the other chart are ignored. Nothing waiting returns the input itself.
 */
export function chartWithWaiting(data: ToothChartData, batches: readonly ChartBatch[], tree?: ToothOptionTree, side?: 'findings'): ChartOverlay<ToothChartData>;
export function chartWithWaiting(data: ToothPlanData, batches: readonly ChartBatch[], tree: ToothOptionTree | undefined, side: 'plan'): ChartOverlay<ToothPlanData>;
export function chartWithWaiting(data: ToothChartData | ToothPlanData, batches: readonly ChartBatch[], tree: ToothOptionTree = BUILTIN_TREE, side?: ChartSide): ChartOverlay<ToothChartData | ToothPlanData> {
  const which: ChartSide = side ?? (Object.values(data.teeth).some((e) => 'plan' in e) ? 'plan' : 'findings');
  if (which === 'plan') return overlay<ToothPlanData>('plan', data as ToothPlanData, batches, (d, b) => applyToPlan(d, b, tree));
  return overlay<ToothChartData>('findings', data as ToothChartData, batches, (d, b) => applyToFindings(d, b, tree));
}
