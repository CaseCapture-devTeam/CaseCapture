/**
 * Does the plan answer the problems? For every PROBLEM that is tied to teeth (a tooth-chart item: an option and its teeth) this says whether every one of
 * its teeth has a planned treatment on the planning chart, which treatments those are, how many steps of the journey are about those teeth, and what the app
 * would suggest planning for it. A problem that is not tied to teeth (a chip from the gum chart, a ceph table, or one the dentist typed) is listed without a status.
 * Pure: reads the case only.
 */
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { suggestPlan } from '@/features/specialties/widgets/teeth/smartSuggest';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, planPathOf, summarizePlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import { deriveJourney, type JourneyView } from '../journey';
import { toothJourney } from '../toothJourney';
import { TEETH_TOOL, deriveDiagnosis, diagnosisLang, isToothItem, type DiagnosisItem } from './autoDiagnosis';
import { readAuto } from './sync';

/** `planned`: every tooth has a planned treatment. `partly`: some do. `none`: none does. */
export type CoverageStatus = 'planned' | 'partly' | 'none';

export interface CoverageRow {
  /** `<tool>|<item id>` for a tooth item, `chip|<slot>|<text>` for a problem that is not tied to teeth. */
  id: string;
  text: string;
  /** The problem-list column it sits in (the specialty's own name), when known. */
  column?: string;
  /** The tooth-chart item behind a tooth-linked problem. */
  item?: DiagnosisItem;
  /** The teeth of a tooth-linked problem (FDI, chart order); empty for a problem without teeth. */
  teeth: string[];
  /** Only for a tooth-linked problem. */
  status?: CoverageStatus;
  plannedTeeth: string[];
  unplannedTeeth: string[];
  /** The planned treatments on those teeth (the plan chart's path labels, once each, in the plan chart's order). */
  treatments: string[];
  /** How many steps of the journey name one of those teeth. */
  steps: number;
  /** What the app would suggest planning for it (the first suggestion of the plan chart's rules), when it has one and the problem is not covered. */
  suggested?: { id: string; label: string; newBridge: boolean };
}

export interface Coverage {
  rows: CoverageRow[];
  /** Tooth-linked problems with every tooth planned, and the ones that still need a plan (partly or none). */
  planned: number;
  toPlan: number;
}

export interface CoverageOptions {
  /** The items of the records, when the caller has them already. */
  items?: readonly DiagnosisItem[];
  /** The journey of the case, when the caller has it already. */
  view?: Pick<JourneyView, 'stages'>;
}

export function coverageOf(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, lang: Lang = diagnosisLang(c), opts: CoverageOptions = {}): Coverage {
  const items = opts.items ?? deriveDiagnosis(c, sp, tree, diagnosisLang(c));
  const plan: ToothPlanData = parseToothPlan(c.widgets?.teethPlan, tree);
  const summary = summarizePlan(plan, tree);
  const journey = toothJourney(c, opts.view ?? deriveJourney(c, sp), tree);
  const stepsOf = new Map(journey.teeth.map((t) => [t.fdi, t.steps]));
  // a record whose chip the dentist deleted is a record he does not want in the diagnosis: it is not asked to be planned either
  const memory = readAuto(c.widgets?.[TEETH_TOOL]);

  const rows: CoverageRow[] = [];
  const toothTexts: string[] = [];
  for (const it of items) {
    if (!isToothItem(it)) continue;
    toothTexts.push(it.text);
    // the chip this record wrote earlier may still carry older words ("Bruxism: 32 teeth" before "Bruxism: full mouth"): it is the same problem, not another one
    const written = memory[it.id]?.problem?.text;
    if (written) toothTexts.push(written);
    if (memory[it.id]?.off) continue;
    const planned = it.teeth.filter((f) => (plan.teeth[f]?.plan.length ?? 0) > 0);
    const unplanned = it.teeth.filter((f) => !planned.includes(f));
    const status: CoverageStatus = unplanned.length === 0 ? 'planned' : planned.length === 0 ? 'none' : 'partly';
    const held = (plan.teeth[it.teeth[0]!]?.plan ?? []).filter((id) => it.teeth.every((f) => plan.teeth[f]?.plan.includes(id)));
    const first = status === 'planned' ? undefined : suggestPlan({ teeth: it.teeth.map(() => [it.option]), tree, held })[0];
    const seen = new Set<string>();
    const steps = it.teeth.flatMap((f) => stepsOf.get(f) ?? []).filter((s) => {
      const key = `${s.stageId}|${s.stepKey}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    rows.push({
      id: `${it.tool}|${it.id}`,
      text: it.text,
      ...(it.problem ? { column: it.problem.column } : {}),
      item: it,
      teeth: [...it.teeth].sort(compareFdi),
      status,
      plannedTeeth: planned,
      unplannedTeeth: unplanned,
      treatments: summary.filter((s) => s.teeth.some((f) => it.teeth.includes(f))).map((s) => pick(planPathOf(tree, plan.labels, s.item), lang)),
      steps: steps.length,
      ...(first ? { suggested: { id: first.id, label: pick(planPathOf(tree, plan.labels, first.id), lang), newBridge: first.newBridge } } : {}),
    });
  }

  // the problems that are not tied to teeth: every other chip of the problem list, once
  const seenText = [...toothTexts];
  sp.problem.forEach((col, i) => {
    if (!col.label.trim()) return;
    for (const tag of c.problem?.[slotKey(col, i)] ?? []) {
      if (!tag.text.trim() || seenText.some((x) => eqi(x, tag.text))) continue;
      seenText.push(tag.text);
      rows.push({ id: `chip|${slotKey(col, i)}|${tag.text}`, text: tag.text, column: col.label, teeth: [], plannedTeeth: [], unplannedTeeth: [], treatments: [], steps: 0 });
    }
  });

  const linked = rows.filter((r) => r.status);
  return { rows, planned: linked.filter((r) => r.status === 'planned').length, toPlan: linked.filter((r) => r.status !== 'planned').length };
}
