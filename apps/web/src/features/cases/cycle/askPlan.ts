/**
 * What a "Choose a treatment" button or a tooth badge of "Problems and their treatment" does, shared by the case editor and the team page: which teeth the planning
 * chart's pop-up opens on, and keeping the tapped row where it is while the chart unfolds.
 */
import type { Dentition } from '@/features/specialties/widgets/teeth/numbering';
import { POPOVER_QUERY } from '@/features/specialties/widgets/teeth/useChartPopup';
import { toothGroupOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { applyScrollDelta, findScrollParent, scrollDelta } from '@/ui/scrollStable';
import type { CoverageRow } from './coverage';

/**
 * The teeth a "Choose a treatment" button of a row opens the pop-up on: a group (full mouth, an arch, a quarter) as a whole, else the teeth that still need a plan.
 * `except` are teeth that already have a choice on the way (a colleague's addition waiting for the lead): they are left out of a list, never out of a group.
 */
export function planTeeth(row: Pick<CoverageRow, 'teeth' | 'unplannedTeeth'>, dentition: Dentition, except: readonly string[] = []): string[] {
  if (toothGroupOf(row.teeth, dentition)) return row.teeth;
  return except.length ? row.unplannedTeeth.filter((f) => !except.includes(f)) : row.unplannedTeeth;
}

/**
 * Nothing moves under the finger. On a phone or a tablet the pop-up is a sheet over the page and the planning chart sits ABOVE the list of problems: when the chart
 * unfolds or finishes loading for a request, everything under it is pushed down. The row that was tapped is kept exactly where it was (the page is scrolled by what
 * the chart grew), so when the sheet closes the dentist is still looking at the same problem. From the popover width the chart scrolls itself into view instead.
 */
export function keepRowSteady(rowId: string): void {
  if (typeof matchMedia !== 'function' || typeof ResizeObserver !== 'function' || matchMedia(POPOVER_QUERY).matches) return;
  const find = () => [...document.querySelectorAll<HTMLElement>('[data-problem-row]')].find((r) => r.dataset.problemRow === rowId);
  const row = find();
  const above = document.querySelector<HTMLElement>('[data-plan-top] .chart-stacked');
  if (!row || !above) return;
  const top = row.getBoundingClientRect().top;
  const watch = new ResizeObserver(() => {
    const now = find();
    if (now) applyScrollDelta(findScrollParent(now), scrollDelta(top, now.getBoundingClientRect().top, { max: 4000 }));
  });
  watch.observe(above);
  // long enough for the chart's own code to arrive on a slow connection the first time
  window.setTimeout(() => watch.disconnect(), 6000);
}
