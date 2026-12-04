import { segmentLabel, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import { BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import { DENTITIONS, NUMBERING_SYSTEMS, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { groupTextOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { PLAN_STEPS_MAX, parseToothPlan, planStepKey, planStepOptionOf, planTeethText, summarizePlan, type PlanItemId, type PlanSummary, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { chipKey } from '@/lib/chipAlias';
import { carryRename, deriveJourney, markKey, pruneMarks, setAddedSteps, setStepTeeth, stagePresets, stepTeethOf, writeJourney, type JourneyView, type StageView, type StepView } from './journey';
import { carryPlanRename } from './stepRename';
import { planNamer } from './suggestStepTeeth';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * "From your plan": the treatment steps the planned-treatment chart suggests. The plan says WHAT is going to be done to which teeth; each planned
 * option can become a step of the journey ("Crown · zirconia", with its teeth already linked) in one tap. Nothing is ever added by itself.
 *
 * The chart remembers two things, as top-level keys of its data (an older app version keeps keys it does not know):
 *   `_steps`           one record per step made from the plan (stage, the chip's text, the teeth written on it); the key is `<optionId>@<teeth>`, or the
 *                      option id alone in older data (see `planStepKey`);
 *   `_stepsDismissed`  the suggestions the dentist dismissed (an id holds the option AND its teeth, so a change of the teeth makes one new again).
 *
 * A step that is DONE or SKIPPED is history: it is closed. Its teeth never grow or shrink because the plan chart changed, and a tooth planned later never joins it
 * (that would turn a tooth that was only just planned into a finished one). Only an open step follows the plan; a tooth no step covers gets a step of its own.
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
  splint: 0,
  exposure: 0,
  lesionSurgery: 0,
  replant: 0,
  fluoride: 0,
  // middle: rebuild and prepare
  restoration: 1,
  postCore: 1,
  implant: 1,
  perioSurgery: 1,
  orthoMove: 1,
  spaceMaintainer: 1,
  sealant: 1,
  ssc: 1,
  rootResection: 1,
  // final: the finished work the patient sees
  crown: 2,
  onlay: 2,
  veneer: 2,
  bridgeAbutment: 2,
  bridgePontic: 2,
  whitening: 2,
  occlusalAdjust: 2,
  denture: 2,
  recontour: 2,
};
const BUCKET_OF = ROOT_PHASE as Readonly<Record<string, Bucket | undefined>>;

export interface PlanStepSuggestion {
  /** The option and its teeth: a change of the teeth is a new suggestion. */
  id: string;
  /** The option's full id in the plan chart ("crown.zirconia"). */
  optionId: string;
  /** An added item: the key of the chart's record for its step (`_steps`), what `removePlanStep` takes. */
  memoryKey?: string;
  root: string;
  /** The step's wording: the option's name path in the language asked for ("Crown · zirconia"). */
  text: string;
  /** FDI numbers, in chart order. */
  teeth: string[];
  /** The same teeth as the step's name says them: the words of the group they are ("full mouth"), else the numbers in the case's numbering system ("16, 26"). */
  teethText: string;
  /** The stage it is suggested for (a stage of the case right now) and that stage's name. */
  stageId: string;
  stageTitle: string;
  /** The stage was matched with confidence (by specialty or by words). False: it is only a guess by position, and the strip asks the dentist to choose. */
  sure: boolean;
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
  /** The specialty of an added stage (the app passes the one that knows the dentist's own templates; default: the built-in ones). */
  specialtyOf?: (id: string) => Pick<Specialty, 'steps'>;
}

export const planStepSuggestionId = (optionId: string, teeth: readonly string[]): string => `${optionId}@${teeth.join(',')}`;

/* ------------------------------ small helpers ------------------------------ */

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** A step that is ticked or skipped is closed: history, not part of what is still to be done. */
export const isClosed = (step: Pick<StepView, 'status'>): boolean => step.status !== 'planned';

/** Every step of the journey with the plan options its words name (computed once; see `planOptionsNamed`). */
export const namedSteps = (view: Pick<JourneyView, 'stages'>, plan: ToothPlanData, tree: ToothOptionTree) => {
  // the plan's names are read once for all the steps, not once per step (issue #17: a big case spent ~150 ms here on every tap)
  const name = planNamer(plan, tree);
  return view.stages.flatMap((stage) => stage.steps.map((step) => ({ stage, step, named: new Set(name(step.text)) })));
};
type NamedStep = ReturnType<typeof namedSteps>[number];

/** The wording of a step made from the plan: "Extraction: 16", "Extraction: 44, 45", "Crown: full mouth". */
export const stepWording = (name: string, teethText: string): string => `${name}: ${teethText}`;

/** The numbering and the dentition the planning chart shows for the case (the dentition decides which sets of teeth are a group). */
export function chartTeeth(c: Pick<CaseRecord, 'widgets' | 'specialty'>, plan: ToothPlanData, tree: ToothOptionTree, system?: NumberingSystem): { system: NumberingSystem; dentition: Dentition } {
  const ctx = planChartContext(c.widgets, plan, system ?? defaultSystem(), c.specialty === 'pedo' ? 'mixed' : 'permanent', tree);
  return { system: ctx.system, dentition: ctx.dentition };
}

/**
 * The teeth of a step as its name says them: the words of the group they are exactly ("full mouth", "upper arch", "upper right", in the step's language), else the
 * numbers in the case's numbering ("16, 26"). "Other" keeps its notes, so it is always numbers.
 */
export function stepTeethWording(plan: ToothPlanData, item: string, teeth: readonly string[], how: { system: NumberingSystem; dentition: Dentition; lang: Lang }): string {
  const group = item === 'other' ? null : groupTextOf(teeth, how.dentition, how.lang, true);
  return group ?? planTeethText(plan, { item, teeth: [...teeth] }, how.system);
}

/** The teeth of a step made from the plan as its name says them (see `stepTeethWording`), for the code that builds a suggestion itself (a colleague's step the lead approves). */
export function planStepTeethText(c: Pick<CaseRecord, 'widgets' | 'specialty'>, plan: ToothPlanData, tree: ToothOptionTree, item: string, teeth: readonly string[], lang: Lang, system?: NumberingSystem): string {
  return stepTeethWording(plan, item, teeth, { ...chartTeeth(c, plan, tree, system), lang });
}

/** The records with one added (a record with the same key is replaced in place; a new one goes last). */
const withRecord = (steps: ToothPlanData['_steps'], key: string, rec: NonNullable<ToothPlanData['_steps']>[string]): NonNullable<ToothPlanData['_steps']> => ({ ...(steps ?? {}), [key]: rec });

/** The teeth of an option that no step covers: a tooth is covered when a step that names the option has it linked (any status). */
const uncoveredOf = (steps: readonly NamedStep[], optionId: string, teeth: readonly string[]): string[] =>
  teeth.filter((t) => !steps.some((x) => x.named.has(optionId) && x.step.teeth.includes(t)));

/** The steps a stage holds: a phase's chips are in `steps`, an added stage's in the journey. */
export function tagsOf(c: Pick<CaseRecord, 'steps' | 'journey'>, stageId: string): Tag[] {
  if (stageId.startsWith('x:')) return c.journey?.added?.find((a) => a.id === stageId)?.steps ?? [];
  return c.steps?.[stageId.slice(2)] ?? [];
}

export function withJourney(c: CaseRecord, j: CaseRecord['journey']): CaseRecord {
  const next = { ...c };
  writeJourney(next, j);
  return next;
}

/** The case with a stage's chips replaced (the journey's own bookkeeping is the caller's). */
export function withTags(c: CaseRecord, stageId: string, tags: Tag[]): CaseRecord {
  const list = tags.map((x) => ({ text: x.text, hl: !!x.hl }));
  if (stageId.startsWith('x:')) return withJourney(c, setAddedSteps(c.journey, stageId, list));
  return { ...c, steps: { ...c.steps, [stageId.slice(2)]: list } };
}

export const withPlan = (c: CaseRecord, plan: ToothPlanData): CaseRecord => ({ ...c, widgets: { ...(c.widgets ?? {}), [PLAN_KEY]: plan } });

/** The chart data with `_steps` / `_stepsDismissed` set (an empty one is removed from the data). */
export function remember(plan: ToothPlanData, steps: ToothPlanData['_steps'], dismissed: string[] | undefined): ToothPlanData {
  const { _steps: _s, _stepsDismissed: _d, ...rest } = plan;
  const kept = steps ? Object.fromEntries(Object.entries(steps).slice(-PLAN_STEPS_MAX)) : undefined;
  return { ...rest, ...(kept && Object.keys(kept).length ? { _steps: kept } : {}), ...(dismissed?.length ? { _stepsDismissed: dismissed.slice(-DISMISSED_MAX) } : {}) };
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

/**
 * The specialties whose stages a root's treatment belongs in. A stage added from one of them (or a phase of a case of that specialty) is where the
 * step goes. "Observe" belongs nowhere in particular; a dentist's own root is not in the table.
 */
export const ROOT_SPECIALTIES: Readonly<Record<Exclude<PlanItemId, 'other'>, readonly string[]>> = {
  rct: ['endo'],
  retreatment: ['endo'],
  pulpotomy: ['pedo', 'endo'],
  ssc: ['pedo'],
  spaceMaintainer: ['pedo'],
  scaling: ['perio'],
  perioSurgery: ['perio'],
  extraction: ['surgery'],
  implant: ['implant', 'surgery'],
  orthoMove: ['ortho', 'aligner'],
  crown: ['prostho', 'fullrehab'],
  onlay: ['prostho', 'fullrehab'],
  bridgeAbutment: ['prostho', 'fullrehab'],
  bridgePontic: ['prostho', 'fullrehab'],
  postCore: ['prostho', 'fullrehab'],
  restoration: ['resto'],
  sealant: ['resto'],
  veneer: ['cosmetic'],
  whitening: ['cosmetic'],
  observe: [],
  rootResection: ['endo', 'perio'],
  splint: ['perio', 'ortho'],
  occlusalAdjust: ['prostho', 'fullrehab', 'tmd'],
  denture: ['prostho', 'fullrehab'],
  exposure: ['surgery', 'ortho'],
  lesionSurgery: ['surgery'],
  replant: ['surgery', 'pedo'],
  fluoride: ['pedo', 'resto'],
  recontour: ['cosmetic'],
};
const SPECIALTIES_OF = ROOT_SPECIALTIES as Readonly<Record<string, readonly string[] | undefined>>;

/* Words: a name word of 3 letters or more that equals (or starts) a word of a stage's title or of one of its preset steps is a match. */
const STOP_WORDS = new Set(['and', 'the', 'for', 'with', 'other', 'من', 'في', 'على', 'مع']);

/** Light spelling clean-up so the same word written two ways compares equal: case, Arabic marks, alef forms, ta marbuta, the Arabic "al". */
function normWord(w: string): string {
  let x = w
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
  if (x.length > 4 && x.startsWith('ال')) x = x.slice(2);
  return x;
}
/** A word and its singular forms ("crowns" and "bridges" both give "crown" / "bridge"). */
function variantsOf(w: string): string[] {
  const out = [w];
  if (/^[a-z]/.test(w)) {
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) out.push(w.slice(0, -1));
    if (w.length > 4 && w.endsWith('es')) out.push(w.slice(0, -2));
    if (w.length > 4 && w.endsWith('ies')) out.push(`${w.slice(0, -3)}y`);
  }
  return out;
}
const wordsOf = (text: string): string[] => text.split(/[^\p{L}\p{N}]+/u).map(normWord).filter(Boolean);

/** How many of the names' words (each counted once) a stage's title and presets contain. */
function wordScore(nameWords: ReadonlySet<string>, stageTexts: readonly string[]): number {
  const have = stageTexts.flatMap(wordsOf).flatMap(variantsOf);
  let score = 0;
  for (const n of nameWords) if (variantsOf(n).some((v) => v.length >= 3 && have.some((h) => h === v || h.startsWith(v)))) score++;
  return score;
}

/** The words of an option's names (its root's and its own, in both languages) that can be matched: 3 letters or more, no filler words. */
function nameWordsOf(names: readonly string[]): Set<string> {
  return new Set(names.flatMap(wordsOf).filter((w) => w.length >= 3 && !STOP_WORDS.has(w)));
}

/**
 * The stage a root's step is best suggested for. `names` are the option's names (root and leaf, English and Arabic); `presetsOf` gives a stage's preset steps.
 * Only stages that are not done are considered.
 *   1. The root's specialty: stages of that specialty (a phase of a case of that specialty, or a stage added from it). The best word match among
 *      them wins (a tie: the stage the position rule picks when it is among them, else the earliest). It is sure.
 *   2. No such stage: the best word match among all open stages, when it matches anything. Sure.
 *   3. Otherwise the position rule (`suggestedStage`), which is only a guess: not sure.
 */
export function matchStage(
  stages: readonly StageView[],
  root: string,
  names: readonly string[],
  presetsOf: (stage: StageView) => readonly string[],
): { stage: StageView; sure: boolean } | undefined {
  const open = stages.filter((s) => s.state !== 'done');
  const nameWords = nameWordsOf(names);
  const best = (list: readonly StageView[]): { stage: StageView; score: number } | undefined => {
    const rows = list.map((stage) => ({ stage, score: wordScore(nameWords, [stage.title, ...presetsOf(stage)]) }));
    if (!rows.length) return undefined;
    const top = Math.max(...rows.map((r) => r.score));
    const tied = rows.filter((r) => r.score === top);
    const guess = suggestedStage(stages, root)?.id;
    return tied.find((r) => r.stage.id === guess) ?? tied[0];
  };
  const own = SPECIALTIES_OF[root] ?? [];
  const bySpecialty = own.length ? best(open.filter((s) => own.includes(s.specialty))) : undefined;
  if (bySpecialty) return { stage: bySpecialty.stage, sure: true };
  const anywhere = best(open);
  if (anywhere && anywhere.score > 0) return { stage: anywhere.stage, sure: true };
  const guess = suggestedStage(stages, root);
  return guess ? { stage: guess, sure: false } : undefined;
}

/* ------------------------------ reading ------------------------------ */

/**
 * What the strip shows, option by option in the chart's order: each OPEN step already made from the option (`added: true`, with the teeth it holds), then, when
 * some of the option's teeth are in no step, ONE suggestion for those teeth together (`added: false`). Coverage is per tooth: a tooth is covered when a step that
 * names the option (in its words) has it linked, whatever the step's status; so teeth planned together arrive as one suggestion, and a tooth planned later is
 * alone. The suggestion's `teeth`, `teethText` and id are those uncovered teeth, so adding it makes a step for exactly them. A step that is done or skipped is
 * history: it covers its teeth and is not shown. "Other" is not offered (a step called "Other" says nothing).
 */
export function planStepItems(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree = BUILTIN_TREE, lang: Lang = 'en', opts: PlanStepOptions = {}): PlanStepItem[] {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const planned = summarizePlan(plan, tree).filter((s) => s.root !== 'other');
  if (!planned.length) return [];
  const system: NumberingSystem = storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem();
  const how = { ...chartTeeth(c, plan, tree, system), lang };
  const view = deriveJourney(c, sp, opts.untitled ? { untitled: opts.untitled } : {});
  const dismissed = new Set(plan._stepsDismissed ?? []);
  const specialtyOf = opts.specialtyOf ?? ((id: string) => BUILT_IN_SPECIALTIES[id] ?? sp);
  const presetCache = new Map<string, string[]>();
  const presetsOf = (stage: StageView): string[] => {
    let list = presetCache.get(stage.id);
    if (!list) presetCache.set(stage.id, (list = stagePresets(stage, sp, specialtyOf)));
    return list;
  };
  /** The names the words are matched with: the root's and the option's own (it is the root itself for a root), English and Arabic. */
  const namesOf = (s: { item: string; root: string }): string[] =>
    (s.item === s.root ? [s.root] : [s.root, s.item]).flatMap((id) => [segmentLabel(tree.plan, plan.labels, id, 'en'), segmentLabel(tree.plan, plan.labels, id, 'ar')]);
  // What every step of the journey names, and the teeth it holds (computed once).
  const steps = namedSteps(view, plan, tree);
  const out: PlanStepItem[] = [];
  for (const s of planned) {
    // The steps already made from this option and still open: each shows as added, with the teeth it holds (other options' teeth are not its).
    for (const [key, rec] of Object.entries(plan._steps ?? {})) {
      if (planStepOptionOf(key) !== s.item) continue;
      const at = view.stages.find((x) => x.id === rec.stage);
      const step = at?.steps.find((x) => x.key === chipKey(rec.text));
      if (!at || !step || isClosed(step)) continue;
      const held = s.teeth.filter((t) => step.teeth.includes(t));
      const teeth = held.length ? held : s.teeth;
      out.push({
        id: planStepSuggestionId(s.item, teeth),
        optionId: s.item,
        memoryKey: key,
        root: s.root,
        text: pick(s.path, lang),
        teeth: [...teeth],
        teethText: stepTeethWording(plan, s.item, teeth, how),
        stageId: at.id,
        stageTitle: at.title,
        sure: true,
        added: true,
        dismissed: false,
      });
    }
    // The teeth of the option that no step holds: one suggestion for them together.
    const missing = uncoveredOf(steps, s.item, s.teeth);
    if (!missing.length) continue;
    const match = matchStage(view.stages, s.root, namesOf(s), presetsOf);
    if (!match) continue;
    const id = planStepSuggestionId(s.item, missing);
    out.push({
      id,
      optionId: s.item,
      root: s.root,
      text: pick(s.path, lang),
      teeth: [...missing],
      teethText: stepTeethWording(plan, s.item, missing, how),
      stageId: match.stage.id,
      stageTitle: match.stage.title,
      sure: match.sure,
      added: false,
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
 * Add the suggestion as a step: the chip goes into `stageId` (default: the suggested stage), the suggestion's teeth are linked to it, and the chart remembers it.
 * The step is worded "treatment: teeth" ("Extraction: 16", "Extraction: 44, 45"; the teeth in the case's numbering), so the same treatment on other teeth is
 * another step. Nothing joins an existing step: only a chip with exactly that wording that is still OPEN is reused (never a duplicate); one that is done or
 * skipped is history, so the wording gets a counter ("Extraction: 16 (2)") and a new open step is added. A stage the case does not have changes nothing.
 */
export function applyPlanStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, s: PlanStepSuggestion, stageId: string = s.stageId, opts: { guess?: boolean } = {}): CaseRecord {
  const stage = deriveJourney(c, sp).stages.find((x) => x.id === stageId);
  if (!stage) return c;
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const tags = tagsOf(c, stageId);
  const closed = new Set(stage.steps.filter(isClosed).map((x) => x.key));
  const find = (text: string) => tags.find((x) => chipKey(x.text) === chipKey(text));
  const base = stepWording(s.text, s.teethText || s.teeth.join(', '));
  /** The wording itself, else with a counter, until the chip is not there or is not closed. */
  const wording = (): string => {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? base : `${base} (${n})`;
      const have = find(candidate);
      if (!have || !closed.has(chipKey(have.text))) return have?.text ?? candidate;
    }
  };
  const text = wording();
  const have = find(text);
  let next = have ? c : withTags(c, stageId, [...tags, { text, hl: false }]);
  const key = markKey(stageId, text);
  next = withJourney(next, setStepTeeth(next.journey, stageId, text, [...(have ? stepTeethOf(next.journey, key) : []), ...s.teeth]));
  const written = stepTeethOf(next.journey, key);
  return withPlan(next, remember(plan, withRecord(plan._steps, planStepKey(s.optionId, s.teeth), { stage: stageId, text, teeth: written, ...(opts.guess ? { guess: true as const } : {}) }), (plan._stepsDismissed ?? []).filter((x) => x !== s.id)));
}

/**
 * A step of the dentist's own words (a treatment that has no tooth, such as a palatal expander for a crossbite) goes into `stageId`. Like `applyPlanStep`, nothing joins an existing step
 * except an OPEN one with exactly the same wording anywhere in the journey (the same treatment chosen for a second problem is the same piece of work, so it is never a duplicate);
 * a step with these words that is done or skipped is history, so the new one gets a counter ("Expander (2)"). Returns the case and the step's words, or null when the stage is not one of the case's.
 */
export function addTextStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, stageId: string, base: string): { c: CaseRecord; text: string } | null {
  const view = deriveJourney(c, sp);
  const stage = view.stages.find((x) => x.id === stageId);
  const word = base.trim();
  if (!stage || !word) return null;
  const open = view.stages.flatMap((s) => s.steps).find((x) => chipKey(x.text) === chipKey(word) && !isClosed(x));
  if (open) return { c, text: open.text };
  const tags = tagsOf(c, stageId);
  const taken = (text: string) => tags.some((x) => chipKey(x.text) === chipKey(text));
  let text = word;
  for (let n = 2; taken(text); n++) text = `${word} (${n})`;
  return { c: withTags(c, stageId, [...tags, { text, hl: false }]), text };
}

/** The case without one step (its chip, and what the journey holds for it). */
export function withoutStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, stageId: string, text: string): CaseRecord {
  const next = withTags(c, stageId, tagsOf(c, stageId).filter((x) => chipKey(x.text) !== chipKey(text)));
  writeJourney(next, pruneMarks({ steps: next.steps, specialty: next.specialty, journey: next.journey }, sp));
  return next;
}

/** Is the step still exactly as the plan made it: same wording, same teeth, open, no photo? Only such a step is taken out again. */
const untouched = (step: StepView, rec: { text: string; teeth: readonly string[] }): boolean => step.text === rec.text && step.status === 'planned' && !step.photos.length && sameList(step.teeth, rec.teeth);

/**
 * The opposite of `applyPlanStep`: the step comes out again, but only when it is still exactly the one that was added (same wording, same teeth, no tick,
 * no skip, no photo). A step the dentist has worked on stays; the chart just forgets that it came from the plan. `key` is the record's key in `_steps`
 * (`<optionId>@<teeth>`, or the option id alone in older data). Returns the case unchanged when the chart remembers nothing under it.
 */
export function removePlanStep(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, key: string): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  const rec = plan._steps?.[key];
  if (!rec) return c;
  const { [key]: _gone, ...others } = plan._steps!;
  const next = withPlan(c, remember(plan, others, plan._stepsDismissed));
  const step = deriveJourney(c, sp)
    .stages.find((x) => x.id === rec.stage)
    ?.steps.find((x) => x.key === chipKey(rec.text));
  if (!step || !untouched(step, rec)) return next;
  return withoutStep(next, sp, rec.stage, rec.text);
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
 * Keep what the chart remembers in step with the chart, after its teeth changed (the chart's commit calls it). It only ever SHRINKS, and only a step made from
 * the plan that is still OPEN: when a tooth the step was made for is no longer planned for the option, the step loses that tooth, and its wording follows when it
 * still is exactly (letter for letter) the one the plan gave it ("Extraction: 44, 45" becomes "Extraction: 44"; a step the dentist reworded keeps his words). When no tooth is left,
 * the step is taken out if nothing was done to it (as `removePlanStep` does), else it stays and is forgotten. It never adds a tooth to any step (a tooth planned
 * later gets a step of its own). A step that is done or skipped is closed: left exactly as it is, and forgotten. A step that is gone is forgotten too. Dismissed
 * suggestions whose option or teeth are no longer in the plan are forgotten.
 */
export function syncPlanSteps(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree = BUILTIN_TREE, opts: Pick<PlanStepOptions, 'system'> = {}): CaseRecord {
  const plan = parseToothPlan(c.widgets?.[PLAN_KEY], tree);
  if (!plan._steps && !plan._stepsDismissed) return c;
  const how = chartTeeth(c, plan, tree, storedSystem(c.widgets?.teeth) ?? opts.system);
  const planned = new Map(summarizePlan(plan, tree).map((s) => [s.item, s]));
  const view = deriveJourney(c, sp);
  let next = c;
  const steps: NonNullable<ToothPlanData['_steps']> = {};
  /** A record filed under new teeth: the memory of its plan line follows it (see `_applied`). */
  const refiled = new Map<string, string>();
  for (const [key, rec] of Object.entries(plan._steps ?? {})) {
    const optionId = planStepOptionOf(key);
    const s = planned.get(optionId);
    const step = view.stages.find((x) => x.id === rec.stage)?.steps.find((x) => x.key === chipKey(rec.text));
    if (!step || isClosed(step)) continue; // the step is gone, or done / skipped (history): forget, leave it
    const tracked = rec.teeth.filter((t) => s?.teeth.includes(t));
    if (tracked.length === rec.teeth.length) {
      steps[key] = rec; // every tooth it was made for is still planned: nothing to do
      continue;
    }
    if (!tracked.length) {
      if (untouched(step, rec)) next = withoutStep(next, sp, rec.stage, rec.text);
      continue; // no tooth left: the step is taken out when nothing was done to it, else it stays; the memory goes either way
    }
    // Some teeth are no longer planned: the step loses exactly those (teeth the dentist added by hand stay).
    const remaining = step.teeth.filter((t) => tracked.includes(t) || !rec.teeth.includes(t));
    const wording = renamedTo(plan, s!, rec.teeth, tracked, step.text, tagsOf(next, rec.stage), how);
    let text = step.text;
    if (wording) {
      next = withTags(next, rec.stage, tagsOf(next, rec.stage).map((x) => (chipKey(x.text) === chipKey(step.text) ? { ...x, text: wording } : x)));
      next = withJourney(next, carryRename(next.journey, rec.stage, step.text, wording));
      next = carryPlanRename(next, step.text, wording);
      text = wording;
    }
    next = withJourney(next, setStepTeeth(next.journey, rec.stage, text, remaining));
    // The record is filed under the teeth it has now, unless another record already has that key.
    const fresh = planStepKey(optionId, tracked);
    const filed = fresh in steps || fresh in (plan._steps ?? {}) ? key : fresh;
    if (filed !== key) refiled.set(key, filed);
    steps[filed] = { stage: rec.stage, text, teeth: tracked, ...(rec.guess ? { guess: true as const } : {}) };
  }
  // A suggestion is live while the option has it: for all its teeth, or for the ones no step covers (after the changes above).
  const after = namedSteps(next === c ? view : deriveJourney(next, sp), plan, tree);
  const live = new Set<string>();
  for (const s of planned.values()) {
    live.add(planStepSuggestionId(s.item, s.teeth));
    const missing = uncoveredOf(after, s.item, s.teeth);
    if (missing.length) live.add(planStepSuggestionId(s.item, missing));
  }
  const dismissed = (plan._stepsDismissed ?? []).filter((id) => live.has(id));
  const nextPlan = followRefiled(remember(plan, steps, dismissed), refiled);
  const changed = next !== c || JSON.stringify(nextPlan._steps ?? null) !== JSON.stringify(plan._steps ?? null) || !sameList(dismissed, plan._stepsDismissed ?? []) || JSON.stringify(nextPlan._applied ?? null) !== JSON.stringify(plan._applied ?? null) || JSON.stringify(nextPlan._lineOff ?? null) !== JSON.stringify(plan._lineOff ?? null);
  if (!changed) return c;
  return withPlan(next, nextPlan);
}

/** The memory of plan lines (`_applied`, `_lineOff`) under the new keys of step records that were filed again. A key already taken is left as it is. */
function followRefiled(plan: ToothPlanData, refiled: ReadonlyMap<string, string>): ToothPlanData {
  if (!refiled.size) return plan;
  const { _applied, _lineOff, ...rest } = plan;
  const applied = Object.fromEntries(Object.entries(_applied ?? {}).map(([k, v]) => [refiled.get(k) && !(refiled.get(k)! in (_applied ?? {})) ? refiled.get(k)! : k, v]));
  const off = [...new Set((_lineOff ?? []).map((k) => (refiled.get(k) && !(_lineOff ?? []).includes(refiled.get(k)!) ? refiled.get(k)! : k)))];
  return { ...rest, ...(Object.keys(applied).length ? { _applied: applied } : {}), ...(off.length ? { _lineOff: off } : {}) };
}

/**
 * The new wording of a step that lost teeth, when its wording is still exactly the one the plan gave it (in either language, any numbering of the teeth, or the
 * words of the group the teeth were: "Crown: full mouth"): the same wording for the teeth that are left (the words of the group they are now, else their numbers).
 * Null when the dentist reworded it, or when the new wording is already another step of the stage.
 */
export function renamedTo(plan: ToothPlanData, s: Pick<PlanSummary, 'item' | 'path'>, was: readonly string[], now: readonly string[], text: string, tags: readonly Tag[], how: { system: NumberingSystem; dentition: Dentition }): string | null {
  const taken = (fresh: string) => tags.some((x) => chipKey(x.text) === chipKey(fresh));
  for (const lang of ['en', 'ar'] as const) {
    const name = pick(s.path, lang);
    // written as numbers, in any numbering system
    for (const system of NUMBERING_SYSTEMS) {
      if (stepWording(name, planTeethText(plan, { item: s.item, teeth: [...was] }, system)) !== text) continue;
      const fresh = stepWording(name, stepTeethWording(plan, s.item, now, { system, dentition: how.dentition, lang }));
      return taken(fresh) ? null : fresh;
    }
    // written as the words of a group (the chart may have had another dentition then)
    for (const dentition of DENTITIONS) {
      const group = s.item === 'other' ? null : groupTextOf(was, dentition, lang, true);
      if (!group || stepWording(name, group) !== text) continue;
      const fresh = stepWording(name, stepTeethWording(plan, s.item, now, { system: how.system, dentition: how.dentition, lang }));
      return taken(fresh) ? null : fresh;
    }
  }
  return null;
}
