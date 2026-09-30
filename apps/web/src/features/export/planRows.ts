import type { CaseRecord } from '@/domain/types';

export interface PlanDisplayRow {
  label: string;
  values: string[];
  /** True for the row that shows the case type (it has no rationale). */
  caseType?: boolean;
}

/** "Diagnosis" in English or Arabic. */
const DIAGNOSIS = /diagnos|تشخيص/i;
/** True for a plan row that holds the diagnosis (the case type goes right after it, on the slide and in the editor). */
export const isDiagnosisRow = (label: string) => DIAGNOSIS.test(label);

/**
 * The rows printed on the treatment-plan slide and the web page: the plan rows in order, with a "Case type" row placed
 * right after the diagnosis row (first when there is no diagnosis row). Rows without a label are skipped, and so is the
 * case type row when the case has none. `dropEmpty` also skips rows that have no values (the web page hides those).
 */
export function planDisplayRows(c: Pick<CaseRecord, 'plan' | 'casetype'>, caseTypeLabel: string, opts: { dropEmpty?: boolean } = {}): PlanDisplayRow[] {
  const rows: PlanDisplayRow[] = c.plan
    .filter((r) => r.label.trim())
    .map((r) => ({ label: r.label, values: r.values.filter((v) => v.trim()) }));
  const caseType = c.casetype?.trim();
  if (caseType) {
    const at = rows.findIndex((r) => DIAGNOSIS.test(r.label));
    rows.splice(at < 0 ? 0 : at + 1, 0, { label: caseTypeLabel, values: [caseType], caseType: true });
  }
  return opts.dropEmpty ? rows.filter((r) => r.values.length) : rows;
}
