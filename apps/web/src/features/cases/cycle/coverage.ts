/**
 * Does the plan answer the problems? For every PROBLEM that is tied to teeth (a tooth-chart item: an option and its teeth) this says whether every one of
 * its teeth has a planned treatment that ANSWERS it, which treatments those are, how many steps of the journey are about them, and what the app would suggest
 * planning for it. Each problem waits for its own treatment (see `answers.ts`): a treatment that sits on the same teeth for another problem does not count; it is listed
 * as an `offers` entry, one tap for the dentist to say it treats this problem too. A problem that is not tied to teeth (a chip from the gum chart, a ceph table, or one the
 * dentist typed) is listed without a status. Pure: reads the case only.
 */
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { suggestPlan } from '@/features/specialties/widgets/teeth/smartSuggest';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, planPathOf, planStepOptionOf, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import { chipKey } from '@/lib/chipAlias';
import { deriveJourney, type JourneyView } from '../journey';
import { namedSteps } from '../planSteps';
import { toothJourney } from '../toothJourney';
import { TEETH_TOOL, deriveDiagnosis, diagnosisLang, isToothItem, type DiagnosisItem } from './autoDiagnosis';
import { answersOf } from './answers';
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
  /** The planned treatments that answer this problem (the plan chart's path labels, once each, in the plan chart's order). */
  treatments: string[];
  /** The option ids (full ids) behind `treatments`, in the same order. */
  answering: string[];
  /** Other treatments planned on some of its teeth: they could answer it too if the dentist says so (one tap). Never counted as planned. */
  offers: Array<{ id: string; label: string }>;
  /** How many steps of the journey belong to the treatments that answer it and name one of its teeth (0 when none answers). */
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
  const view = opts.view ?? deriveJourney(c, sp);
  const journey = toothJourney(c, view, tree);
  const named = namedSteps(view, plan, tree);
  const stepsOf = new Map(journey.teeth.map((t) => [t.fdi, t.steps]));
  // a record whose chip the dentist deleted is a record he does not want in the diagnosis: it is not asked to be planned either
  const memory = readAuto(c.widgets?.[TEETH_TOOL]);

  // the teeth of every tooth problem, so a treatment chosen for one problem is not taken for another on the same tooth
  const teethOf = new Map(items.filter(isToothItem).map((x) => [x.id, x.teeth] as const));
  const rows: CoverageRow[] = [];
  const toothTexts: string[] = [];
  for (const it of items) {
    if (!isToothItem(it)) continue;
    toothTexts.push(it.text, ...(it.legacy ?? []));
    // the chip this record wrote earlier may still carry older words ("Bruxism: 32 teeth" before "Bruxism: full mouth"): it is the same problem, not another one
    const written = memory[it.id]?.problem?.text;
    if (written) toothTexts.push(written);
    if (memory[it.id]?.off) continue;
    const { answering, offers, planned } = answersOf(plan, tree, { id: it.id, option: it.option, teeth: it.teeth }, teethOf);
    const unplanned = it.teeth.filter((f) => !planned.includes(f));
    const status: CoverageStatus = unplanned.length === 0 ? 'planned' : planned.length === 0 ? 'none' : 'partly';
    const held = (plan.teeth[it.teeth[0]!]?.plan ?? []).filter((id) => it.teeth.every((f) => plan.teeth[f]?.plan.includes(id)));
    const first = status === 'planned' ? undefined : suggestPlan({ teeth: it.teeth.map(() => [it.option]), tree, held })[0];
    // the steps of the treatments that answer it: the ones the plan made for them (its records), and any step whose words name one of them
    const mine = new Set<string>();
    for (const [key, rec] of Object.entries(plan._steps ?? {})) if (answering.includes(planStepOptionOf(key)) && rec.teeth.some((f) => it.teeth.includes(f))) mine.add(`${rec.stage}|${chipKey(rec.text)}`);
    for (const x of named) if (answering.some((id) => x.named.has(id)) && x.step.teeth.some((f) => it.teeth.includes(f))) mine.add(`${x.stage.id}|${x.step.key}`);
    const seen = new Set<string>();
    const steps = it.teeth.flatMap((f) => stepsOf.get(f) ?? []).filter((s) => {
      const key = `${s.stageId}|${s.stepKey}`;
      if (seen.has(key) || !mine.has(key)) return false;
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
      treatments: answering.map((id) => pick(planPathOf(tree, plan.labels, id), lang)),
      answering,
      offers: offers.map((id) => ({ id, label: pick(planPathOf(tree, plan.labels, id), lang) })),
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
      rows.push({ id: `chip|${slotKey(col, i)}|${tag.text}`, text: tag.text, column: col.label, teeth: [], plannedTeeth: [], unplannedTeeth: [], treatments: [], answering: [], offers: [], steps: 0 });
    }
  });

  const linked = rows.filter((r) => r.status);
  return { rows, planned: linked.filter((r) => r.status === 'planned').length, toPlan: linked.filter((r) => r.status !== 'planned').length };
}
