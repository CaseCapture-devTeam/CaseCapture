import type { CoverageRow } from './coverage';

/** A tooth-linked problem that still has teeth without a treatment. */
export const needsTreatment = (row: Pick<CoverageRow, 'status' | 'skipped'>): boolean => (row.status === 'none' || row.status === 'partly') && !row.skipped;

/** The first problem of the list that still needs a treatment (what the Plan page's "Plan the next one" opens). */
export const firstOpenProblem = (rows: readonly CoverageRow[]): CoverageRow | undefined =>
  rows.find(needsTreatment) ?? rows.find((r) => !r.status && r.kind === 'problem' && !r.reading && !r.otherPlans && !r.skipped);

/**
 * The problem "Next problem" moves the pop-up to: the next one that still has unplanned teeth, in the order of the problems list, after the problem the dentist is on and
 * wrapping round to the ones before it (a problem he skipped is still unplanned). The problem he is on is `rowId` (the row whose button opened the pop-up, or the one he moved
 * to with this very button); when the pop-up was opened by tapping a tooth, it is the first problem that tooth belongs to. Never the problem he is on. Undefined when no
 * other problem is left.
 */
export function nextProblem(rows: readonly CoverageRow[], at: { rowId?: string | null; teeth: readonly string[] }): CoverageRow | undefined {
  const linked = rows.filter((r) => r.status);
  let here = at.rowId ? linked.findIndex((r) => r.id === at.rowId) : -1;
  if (here < 0) here = linked.findIndex((r) => r.teeth.some((f) => at.teeth.includes(f)));
  const order = here < 0 ? linked : [...linked.slice(here + 1), ...linked.slice(0, here)];
  return order.find(needsTreatment);
}
