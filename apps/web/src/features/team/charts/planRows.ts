import type { ToothOptionTree } from '@casecapture/shared';
import type { CoverageRow } from '@/features/cases/cycle/coverage';
import { pick } from '@/features/specialties/widgets/schema';
import { planPathOf, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { Author } from '../journal';
import type { ChartOverlay } from './overlay';

/**
 * What waits for the lead on one row of "Problems and their treatment": the treatments colleagues have added on the row's open (unplanned) teeth that the lead has not
 * answered yet. The page's numbers do not count such a tooth as planned (see `useTeamCycle`), so the row would keep saying "not planned yet"; this is what the row says
 * instead. Pure: reads the plan chart's overlay (`chartWithWaiting`) only.
 */
export interface RowChoice {
  /** The row's open teeth that have something waiting, in the row's order. */
  teeth: string[];
  /** The row's open teeth nobody has added anything to yet. */
  remaining: string[];
  /** Who added, each once, in the order of the teeth. */
  who: Author[];
  /** What they added, each once (the plan chart's path names: "Crown · Zirconia"). */
  treatments: string[];
}

/** The waiting choice on this row, or undefined when the row is planned, or nothing waits on its open teeth. */
export function rowChoice(row: Pick<CoverageRow, 'status' | 'unplannedTeeth'>, overlay: Pick<ChartOverlay<ToothPlanData>, 'waiting' | 'chart'>, tree: ToothOptionTree, lang: 'en' | 'ar'): RowChoice | undefined {
  if (row.status !== 'none' && row.status !== 'partly') return undefined;
  const teeth: string[] = [];
  const who = new Map<string, Author>();
  const treatments: string[] = [];
  for (const fdi of row.unplannedTeeth) {
    const w = overlay.waiting[fdi];
    if (!w || w.add.length === 0) continue;
    teeth.push(fdi);
    for (const a of w.by) who.set(a.userId, a);
    for (const id of w.add) {
      const name = pick(planPathOf(tree, overlay.chart.labels, id), lang);
      if (!treatments.includes(name)) treatments.push(name);
    }
  }
  if (teeth.length === 0) return undefined;
  return { teeth, remaining: row.unplannedTeeth.filter((f) => !teeth.includes(f)), who: [...who.values()], treatments };
}
