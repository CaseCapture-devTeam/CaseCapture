import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, planTeethText, summarizePlan, type PlanItemId, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { chipKey } from '@/lib/chipAlias';
import { deriveJourney, markKey, pruneMarks, setAddedSteps, setStepTeeth, stepTeethOf, writeJourney, type StageView } from './journey';
import { planOptionsNamed } from './suggestStepTeeth';

/**
 * "From your plan": the treatment steps the planned-treatment chart suggests. The plan says WHAT is going to be done to which teeth; each planned
 * option can become a step of the journey ("Crown · zirconia", with its teeth already linked) in one tap. Nothing is ever added by itself.
 *
 * The chart remembers two things, as top-level keys of its data (an older app version keeps keys it does not know):
 *   `_steps`           per option: the step that was added from it (stage, the chip's text, the teeth written on it);
 *   `_stepsDismissed`  the suggestions the dentist dismissed (an id holds the option AND its teeth, so a change of the teeth makes one new again).
 * Every function here is pure: it takes a case and returns the next one (the same object when nothing changed), and never changes its input. The
 * editor actions write the result back in one update, so one Undo takes everything back.
 */

const PLAN_KEY = 'teethPlan';
const DISMISSED_MAX = 100;

/** Where a treatment usually sits in a journey of three parts: early (0), in the middle (1), at the end (2). */
type Bucket = 0 | 1 | 2;
export const ROOT_PHASE: Readonly<Record<Exclude<PlanItemId, 'other'>, Bucket>> = {
  // early: get the mouth healthy and settled
  scaling: 0,
  extraction: 0,
  rct: 0,
  retreatment: 0,
  pulpotomy: 0,
  observe: 0,
  // middle: rebuild and prepare
  restoration: 1,
  postCore: 1,
  implant: 1,
  perioSurgery: 1,
  orthoMove: 1,
  spaceMaintainer: 1,
  sealant: 1,
  ssc: 1,
  // final: the finished work the patient sees
  crown: 2,
  onlay: 2,
  veneer: 2,
  bridgeAbutment: 2,
  bridgePontic: 2,
  whitening: 2,
};
const BUCKET_OF = ROOT_PHASE as Readonly<Record<string, Bucket | undefined>>;

export interface PlanStepSuggestion {
  /** The option and its teeth: a change of the teeth is a new suggestion. */
  id: string;
  /** The option's full id in the plan chart ("crown.zirconia"). */
  optionId: string;
  root: string;
  /** The step's wording: the option's name path in the language asked for ("Crown · zirconia"). */
  text: string;
  /** FDI numbers, in chart order. */
  teeth: string[];
  /** The same teeth in the case's numbering system ("16, 26"). */
  teethText: string;
  /** The stage it is suggested for (a stage of the case right now) and that stage's name. */
  stageId: string;
  stageTitle: string;
}

/** One planned option as the strip shows it: open (to add), or already added from the plan. */
export interface PlanStepItem extends PlanStepSuggestion {
  added: boolean;
  dismissed: boolean;
}

export interface PlanStepOptions {
  /** The numbering of the teeth text when the case has no tooth chart that states it (default FDI). */
  system?: NumberingSystem;
  /** The name of a stage that has none. */
  untitled?: (n: number) => string;
}

export const planStepSuggestionId = (optionId: string, teeth: readonly string[]): string => `${optionId}@${teeth.join(',')}`;

/* ------------------------------ small helpers ------------------------------ */

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The steps a stage holds: a phase's chips are in `steps`, an added stage's in the journey. */
function tagsOf(c: Pick<CaseRecord, 'steps' | 'journey'>, stageId: string): Tag[] {
  if (stageId.startsWith('x:')) return c.journey?.added?.find((a) => a.id === stageId)?.steps ?? [];
  return c.steps?.[stageId.slice(2)] ?? [];
}

function withJourney(c: CaseRecord, j: CaseRecord['journey']): CaseRecord {
  const next = { ...c };
  writeJourney(next, j);
  return next;
}

/** The case with a stage's chips replaced (the journey's own bookkeeping is the caller's). */
function withTags(c: CaseRecord, stageId: string, tags: Tag[]): CaseRecord {
  const list = tags.map((x) => ({ text: x.text, hl: !!x.hl }));
  if (stageId.startsWith('x:')) return withJourney(c, setAddedSteps(c.journey, stageId, list));
  return { ...c, steps: { ...c.steps, [stageId.slice(2)]: list } };
}

const withPlan = (c: CaseRecord, plan: ToothPlanData): CaseRecord => ({ ...c, widgets: { ...(c.widgets ?? {}), [PLAN_KEY]: plan } });

/** The chart data with `_steps` / `_stepsDismissed` set (an empty one is removed from the data). */
function remember(plan: ToothPlanData, steps: ToothPlanData['_steps'], dismissed: string[] | undefined): ToothPlanData {
  const { _steps: _s, _stepsDismissed: _d, ...rest } = plan;
  return { ...rest, ...(steps && Object.keys(steps).length ? { _steps: steps } : {}), ...(dismissed?.length ? { _stepsDismissed: dismissed.slice(-DISMISSED_MAX) } : {}) };
}

/** Write the result of the functions below into the case being edited (the editor's draft). */
export function writePlanStepCase(d: CaseRecord, next: CaseRecord): void {
  if (next === d) return;
  d.steps = next.steps;
  d.widgets = next.widgets;
  if (next.journey) d.journey = next.journey;
  else delete d.journey;
}

/* ------------------------------ which stage ------------------------------ */

/**
 * The stage a root's step is suggested for. The stages the case has now are laid over the three parts of a journey (early, middle, end): with 3 or more
 * phases the parts sit at the first, a third of the way, and two thirds of the way along (6 phases: 1st, 3rd and 5th), with 1 or 2 phases the part number is
 * clamped to the last. A stage that is done is skipped forward to the next one that is not. A root the table does not know (a dentist's own) goes to the
 * stage in progress, else the first one that is not done. A phase the dentist removed is not a stage, so it is never offered; added stages are used only
 * when the case has no phases left.
 */
export function suggestedStage(stages: readonly StageView[], root: string): StageView | undefined {
  const phases = stages.filter((s) => s.kind === 'phase');
  const pool = phases.length ? phases : stages;
  if (!pool.length) return undefined;
  const open = (s: StageView) => s.state !== 'done';
  const fallback = () => pool.find((s) => s.state === 'current') ?? pool.find(open) ?? pool[pool.length - 1]!;
  const bucket = BUCKET_OF[root];
  if (bucket === undefined) return fallback();
  const at = pool.length < 3 ? Math.min(bucket, pool.length - 1) : Math.floor((bucket * pool.length) / 3);
  return pool.slice(at).find(open) ?? fallback();
}

/* ------------------------------ reading ------------------------------ */

/**
 * Every planned option of the plan chart, in the chart's order: open to add (`added: false`, the option no step covers yet) or already added from the
 * plan (`added: true`: the step is still there). An option is left out when a step of the journey covers it: one that names it in its words AND whose linked
 * teeth hold all the option's teeth. "Other" is not offered (a step called "Other" says nothing).
 */
export function planStepItems(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree = BUILTIN_TREE, lang: Lang = 'en', opts: PlanStepOptions = {}): PlanStepItem[] {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const planned = summarizePlan(plan, tree).filter((s) => s.root !== 'other');
  if (!planned.length) return [];
  const system: NumberingSystem = storedSystem(c.widgets?.teeth) ?? opts.system ?? 'FDI';
  const view = deriveJourney(c, sp, opts.untitled ? { untitled: opts.untitled } : {});
  const dismissed = new Set(plan._stepsDismissed ?? []);
  // What every step of the journey names, and the teeth it holds (computed once).
  const steps = view.stages.flatMap((stage) => stage.steps.map((step) => ({ stage, step, named: new Set(planOptionsNamed(step.text, plan, tree)) })));
  const out: PlanStepItem[] = [];
  for (const s of planned) {
    const rec = plan._steps?.[s.item];
    const recStage = rec ? view.stages.find((x) => x.id === rec.stage) : undefined;
    const recorded = rec && recStage?.steps.some((x) => x.key === chipKey(rec.text));
    const covered = !recorded && steps.some(({ step, named }) => named.has(s.item) && s.teeth.every((t) => step.teeth.includes(t)));
    if (covered) continue;
    const at = recorded ? recStage : suggestedStage(view.stages, s.root);
    if (!at) continue;
    const id = planStepSuggestionId(s.item, s.teeth);
    out.push({
      id,
      optionId: s.item,
      root: s.root,
      text: pick(s.path, lang),
      teeth: [...s.teeth],
      teethText: planTeethText(plan, s, system),
      stageId: at.id,
      stageTitle: at.title,
      added: !!recorded,
      dismissed: dismissed.has(id),
    });
  }
  return out;
}

/** The planned options that can still be added as steps (dismissed ones included: the strip hides them). */
export const planStepSuggestions = (c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree = BUILTIN_TREE, lang: Lang = 'en', opts: PlanStepOptions = {}): PlanStepSuggestion[] =>
  planStepItems(c, sp, tree, lang, opts).filter((x) => !x.added);

/* ------------------------------ writing ------------------------------ */

/**
 * Add the suggestion as a step: the chip goes into `stageId` (default: the suggested stage), the option's teeth are linked to it, and the chart
 * remembers it. A chip with the same wording already in that stage is reused (never a duplicate), and the option's teeth are added to the ones it has.
 * A stage the case does not have changes nothing.
 */
export function applyPlanStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, s: PlanStepSuggestion, stageId: string = s.stageId): CaseRecord {
  if (!deriveJourney(c, sp).stages.some((x) => x.id === stageId)) return c;
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const tags = tagsOf(c, stageId);
  const have = tags.find((x) => chipKey(x.text) === chipKey(s.text));
  const text = have?.text ?? s.text;
  let next = have ? c : withTags(c, stageId, [...tags, { text, hl: false }]);
  const key = markKey(stageId, text);
  next = withJourney(next, setStepTeeth(next.journey, stageId, text, [...stepTeethOf(next.journey, key), ...s.teeth]));
  const written = stepTeethOf(next.journey, key);
  return withPlan(next, remember(plan, { ...(plan._steps ?? {}), [s.optionId]: { stage: stageId, text, teeth: written } }, (plan._stepsDismissed ?? []).filter((x) => x !== s.id)));
}

/**
 * The opposite of `applyPlanStep`: the step comes out again, but only when it is still exactly the one that was added (same wording, same teeth, no tick,
 * no skip, no photo). A step the dentist has worked on stays; the chart just forgets that it came from the plan. Returns the case unchanged when the chart
 * remembers nothing for this option.
 */
export function removePlanStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, optionId: string): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const rec = plan._steps?.[optionId];
  if (!rec) return c;
  const { [optionId]: _gone, ...others } = plan._steps!;
  let next = withPlan(c, remember(plan, others, plan._stepsDismissed));
  const step = deriveJourney(c, sp)
    .stages.find((x) => x.id === rec.stage)
    ?.steps.find((x) => x.key === chipKey(rec.text));
  if (!step || step.text !== rec.text || step.status !== 'planned' || step.photos.length || !sameList(step.teeth, rec.teeth)) return next;
  next = withTags(next, rec.stage, tagsOf(next, rec.stage).filter((x) => chipKey(x.text) !== chipKey(rec.text)));
  writeJourney(next, pruneMarks({ steps: next.steps, specialty: next.specialty, journey: next.journey }, sp));
  return next;
}

/** Did `removePlanStep` take the step out (true), or only forget it because the dentist had worked on it (false)? */
export function planStepGone(before: CaseRecord, after: CaseRecord, rec: { stage: string; text: string }): boolean {
  return tagsOf(before, rec.stage).length !== tagsOf(after, rec.stage).length;
}

/** Hide a suggestion (it comes back when the option's teeth change). */
export function dismissPlanStep(c: CaseRecord, tree: ToothOptionTree, id: string): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  if (plan._stepsDismissed?.includes(id)) return c;
  return withPlan(c, remember(plan, plan._steps, [...(plan._stepsDismissed ?? []), id]));
}

/** Bring a dismissed suggestion back. */
export function restorePlanStep(c: CaseRecord, tree: ToothOptionTree, id: string): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  if (!plan._stepsDismissed?.includes(id)) return c;
  return withPlan(c, remember(plan, plan._steps, plan._stepsDismissed.filter((x) => x !== id)));
}

/**
 * Keep what the chart remembers in step with the chart, after its teeth changed (the chart's commit calls it). A step added from an option gets the
 * option's new teeth, unless the dentist changed the step's teeth themself. When the option is no longer planned, or the step is gone or reworded, the
 * memory is dropped and the step is left alone. Dismissed suggestions whose option or teeth are no longer in the plan are forgotten.
 */
export function syncPlanSteps(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree = BUILTIN_TREE): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  if (!plan._steps && !plan._stepsDismissed) return c;
  const planned = new Map(summarizePlan(plan, tree).map((s) => [s.item, s]));
  const view = plan._steps ? deriveJourney(c, sp) : undefined;
  let journey = c.journey;
  const steps: NonNullable<ToothPlanData['_steps']> = {};
  for (const [optionId, rec] of Object.entries(plan._steps ?? {})) {
    const s = planned.get(optionId);
    const step = view!.stages.find((x) => x.id === rec.stage)?.steps.find((x) => x.key === chipKey(rec.text));
    if (!s || !step) continue; // not planned any more, or the step is gone: forget, leave the step
    if (sameList(step.teeth, rec.teeth) && !sameList(s.teeth, rec.teeth)) {
      journey = setStepTeeth(journey, rec.stage, step.text, s.teeth);
      steps[optionId] = { ...rec, text: step.text, teeth: stepTeethOf(journey, markKey(rec.stage, step.text)) };
    } else steps[optionId] = rec;
  }
  const live = new Set([...planned.values()].map((s) => planStepSuggestionId(s.item, s.teeth)));
  const dismissed = (plan._stepsDismissed ?? []).filter((id) => live.has(id));
  const nextPlan = remember(plan, steps, dismissed);
  const changed = JSON.stringify(nextPlan._steps ?? null) !== JSON.stringify(plan._steps ?? null) || !sameList(dismissed, plan._stepsDismissed ?? []);
  if (!changed) return c;
  return withPlan(withJourney(c, journey), nextPlan);
}
