import type { ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyStatus, setNote, type ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { addLabels, pruneLabels } from '@/features/specialties/widgets/teeth/optionIds';
import { applyPlanItem, setPlanNote, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { ChartEditCore } from './types';

/**
 * A batch laid onto a chart, through the chart's OWN model functions (`applyStatus` / `applyPlanItem`), so the rules of the chart hold exactly as if the lead had
 * tapped it himself: choosing a branch takes its parent off (and the other way round), siblings stay, the names of the options outside the built-in tree are kept
 * in the chart's label snapshot. Pure: the input is never changed. Applying the same batch twice gives the same chart (every op sets or clears one option).
 */

/** The batch's own names for its options, added to the chart's, but never over a name the chart (or the tree) already gave. */
function withOwnLabels<T extends { labels?: ToothChartData['labels'] }>(side: 'findings' | 'plan', next: T, own: ChartEditCore['labels'], inUse: string[]): T {
  if (!own) return next;
  const labels = pruneLabels(side, addLabels(own, next.labels ?? {}), inUse);
  const { labels: _drop, ...rest } = next;
  void _drop;
  return (labels ? { ...rest, labels } : rest) as T;
}

/** The findings chart with the batch applied. */
export function applyToFindings(data: ToothChartData, core: ChartEditCore, tree: ToothOptionTree = BUILTIN_TREE): ToothChartData {
  let next = data;
  for (const op of core.ops) next = applyStatus(next, [op.fdi], op.id, op.on, tree);
  for (const n of core.note ?? []) next = setNote(next, n.fdi, n.text);
  return withOwnLabels('findings', next, core.labels, Object.values(next.teeth).flatMap((e) => e.status));
}

/** The plan chart with the batch applied (the plan chips and steps are the lead's approval, see `approve.ts`). */
export function applyToPlan(data: ToothPlanData, core: ChartEditCore, tree: ToothOptionTree = BUILTIN_TREE): ToothPlanData {
  let next = data;
  for (const op of core.ops) next = applyPlanItem(next, [op.fdi], op.id, op.on, tree);
  for (const n of core.note ?? []) next = setPlanNote(next, n.fdi, n.text);
  return withOwnLabels('plan', next, core.labels, Object.values(next.teeth).flatMap((e) => e.plan));
}
