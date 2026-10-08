/**
 * The numbers of the connected flow, for the bar at the top of the three chapters:  1 Diagnose · N found  →  2 Plan · N planned · N to plan  →  3 Track · N of N steps.
 * Pure: reads the case only.
 */
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { Lang } from '@/features/specialties/widgets/schema';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import { deriveJourney, type JourneyView } from '../journey';
import { deriveDiagnosis, diagnosisLang, type DiagnosisItem } from './autoDiagnosis';
import { coverageOf, type Coverage } from './coverage';

export interface ChainNumbers {
  /** Distinct problems in the problem list, plus the key findings that are not in it. */
  found: number;
  /** Problems tied to teeth that are fully planned, and the ones that still need a plan. */
  planned: number;
  toPlan: number;
  /** Steps of the journey settled (done or skipped), and all of them. */
  stepsDone: number;
  stepsTotal: number;
}

export interface ChainOptions {
  lang?: Lang;
  items?: readonly DiagnosisItem[];
  view?: JourneyView;
  coverage?: Coverage;
}

/** How many distinct things were found: the problem chips the specialty shows (the same words once), and the key findings no problem chip already says. */
export function foundCount(c: Pick<CaseRecord, 'problem' | 'findings'>, sp: Pick<Specialty, 'problem'>): number {
  const texts: string[] = [];
  sp.problem.forEach((col, i) => {
    if (!col.label.trim()) return;
    for (const tag of c.problem?.[slotKey(col, i)] ?? []) if (tag.text.trim() && !texts.some((x) => eqi(x, tag.text))) texts.push(tag.text);
  });
  for (const f of c.findings ?? []) if (f.text.trim() && !texts.some((x) => eqi(x, f.text))) texts.push(f.text);
  return texts.length;
}

export function chainNumbers(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, opts: ChainOptions = {}): ChainNumbers {
  const view = opts.view ?? deriveJourney(c, sp);
  const items = opts.items ?? deriveDiagnosis(c, sp, tree, diagnosisLang(c));
  const coverage = opts.coverage ?? coverageOf(c, sp, tree, opts.lang ?? diagnosisLang(c), { items, view });
  return { found: foundCount(c, sp), planned: coverage.planned, toPlan: coverage.toPlan, stepsDone: view.stepsDone, stepsTotal: view.stepsTotal };
}
