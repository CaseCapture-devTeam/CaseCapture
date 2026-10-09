import type { PageData } from './ctx';

/**
 * SLOT: "Problems and their treatment" (each problem on a tooth, and the treatment planned for it, as in the Plan chapter of the case editor).
 *
 * Another branch is extracting that list from the editor into a shared read-only component; it is wired in HERE, between the planning chart and the treatment plan rows
 * (PlanPanel puts this next to the chart, in the second column from the `xl` width). Until then it draws nothing, so the chart takes the whole row.
 * What it will read is already on the page: `data.cycle.coverage` (the rows, with status, treatments and step counts) and `data.chainBody`.
 */
export function ProblemsAndTreatmentSlot(_props: { data: PageData }) {
  return null;
}
