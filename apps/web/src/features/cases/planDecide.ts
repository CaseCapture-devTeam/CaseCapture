import { segmentLabel, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, planStepOptionOf, summarizePlan, type PlanStepMemory, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { chipKey } from '@/lib/chipAlias';
import type { StepWay } from './stepWay';
import { deriveJourney, moveStepMarks, pruneMarks, stagePresets, writeJourney, type StageView, type StepStatus } from './journey';
import {
  applyPlanStep,
  chartTeeth,
  isClosed,
  matchStage,
  namedSteps,
  planStepSuggestionId,
  remember,
  stepTeethWording,
  tagsOf,
  withJourney,
  withPlan,
  withTags,
  type PlanStepOptions,
  type PlanStepSuggestion,
} from './planSteps';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * Deciding at the tooth: the step of a treatment is made WHEN the treatment is chosen, never left as a suggestion to pick up. Everything here is pure (a case in, the next
 * case out, the same object when nothing changed) and runs inside the editor update that changes the chart, so one Undo takes the treatment, its plan line and its step
 * back together. The rules about steps made from the plan (planSteps.ts) all hold: nothing joins an existing step by itself, teeth chosen together stay together and a tooth
 * chosen later gets a step of its own, a step's name carries its teeth, and a step that is ticked or skipped is closed history.
 */

const PLAN_KEY = 'teethPlan';

/** What the step maker needs to word a step: the language of its text and the numbering of its teeth (see `PlanStepOptions`). */
export interface DecideOptions extends PlanStepOptions {
  lang: Lang;
  /**
   * How teeth that gained a treatment together become steps: one for all of them, or one per tooth (see stepWay.ts). Missing: one for all, as the plan has them (the
   * screens that ask the dentist pass what they offer first).
   */
  way?: (item: string) => StepWay;
}

/** The teeth each planned option gained between two versions of the chart (an option that gained nothing is left out), in the chart's order. */
export function gainedTeeth(before: ToothPlanData, after: ToothPlanData, tree: ToothOptionTree): Array<{ item: string; teeth: string[] }> {
  const was = new Map(summarizePlan(before, tree).map((s) => [s.item, new Set(s.teeth)]));
  return summarizePlan(after, tree)
    .map((s) => ({ item: s.item, teeth: s.teeth.filter((f) => !was.get(s.item)?.has(f)) }))
    .filter((x) => x.teeth.length);
}

/** The suggestion for exactly these teeth of one planned option, with the stage the app would put it in (and whether that stage is sure). Undefined: not planned, or no stage at all. */
export function suggestionFor(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, item: string, teeth: readonly string[], opts: DecideOptions): { suggestion: PlanStepSuggestion; sure: boolean } | undefined {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const s = summarizePlan(plan, tree).find((x) => x.item === item);
  if (!s || !teeth.length) return undefined;
  const system: NumberingSystem = storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem();
  const how = { ...chartTeeth(c, plan, tree, system), lang: opts.lang };
  const view = deriveJourney(c, sp, opts.untitled ? { untitled: opts.untitled } : {});
  const specialtyOf = opts.specialtyOf ?? ((id: string) => BUILT_IN_SPECIALTIES[id] ?? sp);
  const names = (s.item === s.root ? [s.root] : [s.root, s.item]).flatMap((id) => [segmentLabel(tree.plan, plan.labels, id, 'en'), segmentLabel(tree.plan, plan.labels, id, 'ar')]);
  const match = matchStage(view.stages, s.root, names, (stage) => stagePresets(stage, sp, specialtyOf));
  if (!match) return undefined;
  const own = s.teeth.filter((f) => teeth.includes(f));
  return {
    sure: match.sure,
    suggestion: {
      id: planStepSuggestionId(s.item, own),
      optionId: s.item,
      root: s.root,
      text: pick(s.path, opts.lang),
      teeth: own,
      teethText: stepTeethWording(plan, s.item, own, how),
      stageId: match.stage.id,
      stageTitle: match.stage.title,
      sure: match.sure,
    },
  };
}

/**
 * Every treatment that gained teeth gets its step now. The teeth it gained together make ONE step, or one step per tooth when `opts.way` says so for that treatment (a
 * tooth chosen later is another step either way); a tooth that an OPEN step naming the
 * treatment already holds is not given a second one. A ticked or skipped step covers nothing: a tooth planned again after its step was finished gets a new open step
 * (worded with a counter when the words are the same, see `applyPlanStep`). The stage is the one `matchStage` finds; when it is only a guess the record carries the
 * "check stage" mark. "Other" brings no step (a step called Other says nothing).
 */
export function ensureSteps(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, gained: ReadonlyArray<{ item: string; teeth: readonly string[] }>, opts: DecideOptions): CaseRecord {
  let next = c;
  for (const g of gained) {
    if (g.item === 'other') continue;
    const plan = parseToothPlan(next.widgets?.[PLAN_KEY], tree);
    const open = namedSteps(deriveJourney(next, sp, opts.untitled ? { untitled: opts.untitled } : {}), plan, tree).filter((x) => x.named.has(g.item) && !isClosed(x.step));
    const teeth = g.teeth.filter((t) => !open.some((x) => x.step.teeth.includes(t)));
    // one step per tooth: each tooth is made in turn, in the stage the first one found (the stage depends on the treatment, not on the tooth)
    const groups = teeth.length > 1 && opts.way?.(g.item) === 'each' ? teeth.map((t) => [t]) : [teeth];
    for (const group of groups) {
      const made = suggestionFor(next, sp, tree, g.item, group, opts);
      if (!made) break;
      next = applyPlanStep(next, sp, tree, made.suggestion, made.suggestion.stageId, { guess: !made.sure });
    }
  }
  return next;
}

/* ------------------------------ reading: the step(s) of one planned option ------------------------------ */

export interface TreatmentStep {
  stageId: string;
  stageTitle: string;
  /** The stage's place in the journey, from 1 (what the menus print before its name). */
  stageNo: number;
  text: string;
  status: StepStatus;
  /** Ticked or skipped: history. Its stage cannot be changed from here and its "check stage" mark no longer counts. */
  closed: boolean;
  /** The app guessed the stage and the dentist has not confirmed it yet (never on a closed step). */
  guess: boolean;
  teeth: string[];
  /** The key of the chart's record for this step (`<optionId>@<teeth>`), when the plan made it: the id of its group of teeth. */
  key?: string;
  /** The teeth the chart made the step for (the record's, which follow the plan), when the plan made it. The step's own `teeth` also hold teeth the dentist added by hand. */
  made?: string[];
}

/**
 * The steps that belong to one planned option: the ones the chart remembers making for it (`_steps`), then any other step whose words name the option and that holds one
 * of its teeth (a step the dentist wrote or an older case has). Ticked ones are listed too (they are the treatment's history); they are told apart by `closed`.
 */
export function stepsOfOption(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, item: string, teeth: readonly string[], opts: Pick<DecideOptions, 'untitled'> = {}): TreatmentStep[] {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const view = deriveJourney(c, sp, opts.untitled ? { untitled: opts.untitled } : {});
  const out: TreatmentStep[] = [];
  const seen = new Set<string>();
  const add = (stage: StageView, index: number, stepKey: string, guess: boolean, rec?: { key: string; teeth: readonly string[] }) => {
    const step = stage.steps.find((x) => x.key === stepKey);
    if (!step || seen.has(`${stage.id}|${stepKey}`)) return;
    seen.add(`${stage.id}|${stepKey}`);
    out.push({ stageId: stage.id, stageTitle: stage.title, stageNo: index + 1, text: step.text, status: step.status, closed: isClosed(step), guess: guess && !isClosed(step), teeth: [...step.teeth], ...(rec ? { key: rec.key, made: [...rec.teeth] } : {}) });
  };
  for (const [key, rec] of Object.entries(plan._steps ?? {})) {
    if (planStepOptionOf(key) !== item || !rec.teeth.some((t) => teeth.includes(t))) continue;
    const at = view.stages.findIndex((x) => x.id === rec.stage);
    if (at >= 0) add(view.stages[at]!, at, chipKey(rec.text), rec.guess === true, { key, teeth: rec.teeth });
  }
  for (const x of namedSteps(view, plan, tree)) {
    if (!x.named.has(item) || !x.step.teeth.some((t) => teeth.includes(t))) continue;
    add(x.stage, view.stages.indexOf(x.stage), x.step.key, false);
  }
  return out.sort((a, b) => a.stageNo - b.stageNo);
}

/* ------------------------------ changing the stage ------------------------------ */

/** The record the chart keeps for the step in this stage with these words, if it made it. */
export function recordOf(plan: ToothPlanData, stageId: string, text: string): [string, PlanStepMemory] | undefined {
  return Object.entries(plan._steps ?? {}).find(([, r]) => r.stage === stageId && chipKey(r.text) === chipKey(text));
}

/**
 * The open step goes to another stage of the case (its photos and teeth go with it), and the "check stage" mark is cleared: the dentist has chosen. A step that is ticked or
 * skipped never moves, and a stage the case does not have changes nothing. When the new stage already has a step with these words, the moved step gets a counter ("Crown: 22 (2)"),
 * so it never joins that step. The chart's record follows (stage and wording), so the step still follows the plan's teeth.
 *
 * Options (the callers above that pick a stage from a list use none): `at` is the place among the new stage's steps (0 = first; missing, or past the end: last), and `closed`
 * lets a ticked or skipped step move too, taking its tick and its date with it.
 */
export interface MoveStepOptions {
  at?: number;
  closed?: boolean;
}

export function moveStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, from: { stageId: string; text: string }, toStageId: string, opts: MoveStepOptions = {}): CaseRecord {
  if (from.stageId === toStageId) return confirmStep(c, tree, from.stageId, from.text);
  const view = deriveJourney(c, sp);
  const stage = view.stages.find((x) => x.id === from.stageId);
  const step = stage?.steps.find((x) => x.key === chipKey(from.text));
  if (!stage || !step || (isClosed(step) && !opts.closed) || !view.stages.some((x) => x.id === toStageId)) return c;
  const destTags = tagsOf(c, toStageId);
  const taken = (text: string) => destTags.some((x) => chipKey(x.text) === chipKey(text));
  let text = step.text;
  for (let n = 2; taken(text); n++) text = `${step.text} (${n})`;
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const rec = recordOf(plan, from.stageId, step.text);
  let next = withJourney(c, moveStepMarks(c.journey, from.stageId, step.text, toStageId, text, opts.closed === true));
  next = withTags(next, from.stageId, tagsOf(c, from.stageId).filter((x) => chipKey(x.text) !== chipKey(step.text)));
  const place = opts.at === undefined || !Number.isFinite(opts.at) ? destTags.length : Math.max(0, Math.min(destTags.length, Math.trunc(opts.at)));
  next = withTags(next, toStageId, [...destTags.slice(0, place), { text, hl: !!step.hl }, ...destTags.slice(place)]);
  writeJourney(next, pruneMarks({ steps: next.steps, specialty: next.specialty, journey: next.journey }, sp));
  if (!rec) return next;
  const { guess: _drop, ...kept } = rec[1];
  return withPlan(next, remember(plan, { ...(plan._steps ?? {}), [rec[0]]: { ...kept, stage: toStageId, text } }, plan._stepsDismissed));
}

/** The dentist confirms the stage the app guessed: the "check stage" mark goes, nothing else changes. */
export function confirmStep(c: CaseRecord, tree: ToothOptionTree, stageId: string, text: string): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const rec = recordOf(plan, stageId, text);
  if (!rec?.[1].guess) return c;
  const { guess: _drop, ...kept } = rec[1];
  return withPlan(c, remember(plan, { ...(plan._steps ?? {}), [rec[0]]: kept }, plan._stepsDismissed));
}
