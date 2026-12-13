import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { syncLinesOnDraft } from '@/features/specialties/widgets/teeth/planLines';
import { parseToothPlan, planStepKey, planStepOptionOf, summarizePlan, type PlanStepMemory, type PlanSummary, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { PlanSyncContext } from '@/features/specialties/widgets/teeth/planSuggest';
import { chipKey } from '@/lib/chipAlias';
import { carryRename, deriveJourney, setStepPhotos, setStepTeeth, stepPhotosOf, type StageView, type StepView } from './journey';
import { recordOf, type DecideOptions } from './planDecide';
import { carryPlanRename } from './stepRename';
import { chartTeeth, isClosed, remember, renamedTo, stepTeethWording, stepWording, tagsOf, withJourney, withPlan, withTags, withoutStep } from './planSteps';
import { lineOfGroup } from './planTreatments';
import type { StepWay } from './stepWay';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * Split and join, by the dentist only. A step the plan made holds a GROUP of teeth; the group is what the dentist chose, so he can change it later: split a step into one step
 * per tooth, split some of its teeth off into a step of their own, or join an open step with another open step of the same treatment. Nothing in the app ever does this by
 * itself. Only a step that is still to do can be split or joined (a ticked or skipped step is history); a step the plan did not make has no treatment to split by.
 *
 * Everything is pure (a case in, the next case out, the same object when nothing can change) and the editor runs it in one update, so one Undo takes it all back. The plan
 * lines and their reasons follow (planLines.ts): the line of a split step is made again for each part with the old reason copied to each; joined lines become one, with both
 * reasons kept (joined by "; "). Photos: a split step's photos stay with the first part; a joined step has the photos of both.
 */

/** A step, as the screens name it. */
export interface StepRef {
  stageId: string;
  text: string;
}

interface Found {
  stage: StageView;
  step: StepView;
  /** The key of the chart's record for the step (`<optionId>@<teeth>`). */
  key: string;
  rec: PlanStepMemory;
  s: PlanSummary;
  plan: ToothPlanData;
}

/** The open step the plan made, with its record and the treatment it belongs to. Undefined for a ticked or skipped step, a step the plan did not make, or a treatment no longer planned. */
function find(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, ref: StepRef): Found | undefined {
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const stage = deriveJourney(c, sp).stages.find((x) => x.id === ref.stageId);
  const step = stage?.steps.find((x) => x.key === chipKey(ref.text));
  if (!stage || !step || isClosed(step)) return undefined;
  const found = recordOf(plan, ref.stageId, step.text);
  if (!found) return undefined;
  const s = summarizePlan(plan, tree).find((x) => x.item === planStepOptionOf(found[0]));
  return s ? { stage, step, key: found[0], rec: found[1], s, plan } : undefined;
}

const sorted = (teeth: Iterable<string>): string[] => [...new Set(teeth)].sort(compareFdi);

/** Can this step be split? It is open, the plan made it, and it holds two or more teeth. */
export const canSplit = (c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, ref: StepRef): boolean => (find(c, sp, tree, ref)?.step.teeth.length ?? 0) >= 2;

export interface JoinChoice extends StepRef {
  teeth: string[];
  stageTitle: string;
}

/** The other steps this one can be joined with: the open steps of the same treatment (the same option) in the case, in the order of the journey. */
export function joinChoices(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, ref: StepRef): JoinChoice[] {
  const here = find(c, sp, tree, ref);
  if (!here) return [];
  const view = deriveJourney(c, sp);
  const out: JoinChoice[] = [];
  for (const [key, rec] of Object.entries(here.plan._steps ?? {})) {
    if (key === here.key || planStepOptionOf(key) !== here.s.item) continue;
    const stage = view.stages.find((x) => x.id === rec.stage);
    const step = stage?.steps.find((x) => x.key === chipKey(rec.text));
    if (!stage || !step || isClosed(step)) continue;
    out.push({ stageId: stage.id, text: step.text, teeth: [...step.teeth], stageTitle: stage.title });
  }
  const at = (x: JoinChoice) => view.stages.findIndex((s) => s.id === x.stageId);
  return out.sort((a, b) => at(a) - at(b));
}

/** The context the plan lines are made with, for a case that is not the editor's draft (the same words the chart writes). */
function lineContext(c: CaseRecord, tree: ToothOptionTree, plan: ToothPlanData, opts: DecideOptions): PlanSyncContext {
  const how = chartTeeth(c, plan, tree, storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem());
  return { lang: c.output?.lang === 'ar' ? 'ar' : 'en', system: how.system, dentition: how.dentition, tree, auto: { lang: opts.lang } };
}

const isArabic = (text: string): boolean => /\p{Script=Arabic}/u.test(text);

/** The name a step gets: the wording itself, else with a counter until no chip of the stage has it. */
function unique(taken: readonly string[], base: string): string {
  const has = (t: string) => taken.some((x) => chipKey(x) === chipKey(t));
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base} (${n})`;
    if (!has(candidate)) return candidate;
  }
}

/** The reasons of a group's plan line, as written (one text; empty when none). */
function reasonText(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree, item: string, key: string): string {
  const line = lineOfGroup(c, sp, tree, item, key);
  return line ? (c.justify[line.key] ?? '') : '';
}

/** Run the line sync for the groups just made on a copy of the case, and give every new line the reasons of the line it came from (when it has none of its own). */
function withLines(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, opts: DecideOptions, item: string, keys: readonly string[], reasons: string): CaseRecord {
  const d = structuredClone(c);
  syncLinesOnDraft(d, sp, null, lineContext(d, tree, parseToothPlan(d.widgets?.teethPlan, tree), opts), { items: [item], keys });
  if (reasons) {
    for (const key of keys) {
      const line = lineOfGroup(d, sp, tree, item, key);
      if (line && !(d.justify[line.key] ?? '').trim()) d.justify[line.key] = reasons;
    }
  }
  return d;
}

/**
 * Split an open step. `'each'`: one step per tooth. `{ off }`: the teeth in `off` become ONE new step right after this one (same stage), the others stay in this step. The
 * first part keeps the step's place, its photos and (when its words were not the dentist's own) gets the plan's wording for its teeth ("Crown: 14, 15, 16" becomes "Crown: 14");
 * the others are new steps in the same stage, worded the same way. Photos stay with the first part. Does nothing for a step that cannot be split.
 */
export function splitStep(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, ref: StepRef, how: 'each' | { off: readonly string[] }, opts: DecideOptions): CaseRecord {
  const f = find(c, sp, tree, ref);
  if (!f) return c;
  const teeth = f.step.teeth;
  let parts: string[][];
  if (how === 'each') parts = teeth.map((t) => [t]);
  else {
    const off = teeth.filter((t) => how.off.includes(t));
    const rest = teeth.filter((t) => !how.off.includes(t));
    parts = off.length && rest.length ? [rest, off] : [];
  }
  if (parts.length < 2) return c;

  const lang: Lang = isArabic(f.step.text) ? 'ar' : 'en';
  const chart = chartTeeth(c, f.plan, tree, storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem());
  const words = (part: readonly string[]) => stepWording(pick(f.s.path, lang), stepTeethWording(f.plan, f.s.item, part, { ...chart, lang }));
  // the step's words are the plan's own (not reworded by the dentist): then each part is worded like the plan words it
  const own = renamedTo(f.plan, f.s, f.rec.teeth, f.rec.teeth, f.step.text, [], chart) !== null;
  const tags = tagsOf(c, f.stage.id);
  const at = tags.findIndex((x) => chipKey(x.text) === f.step.key);
  const taken = tags.filter((_, i) => i !== at).map((x) => x.text);
  const texts: string[] = [];
  parts.forEach((part, i) => {
    const text = i === 0 && !own ? f.step.text : unique(taken, words(part));
    texts.push(text);
    taken.push(text);
  });
  const reasons = reasonText(c, sp, tree, f.s.item, f.key);

  let next = c;
  if (texts[0] !== f.step.text) next = carryPlanRename(withJourney(next, carryRename(next.journey, f.stage.id, f.step.text, texts[0]!)), f.step.text, texts[0]!);
  const kept = tags.map((x, i) => (i === at ? { ...x, text: texts[0]! } : x));
  next = withTags(next, f.stage.id, [...kept.slice(0, at + 1), ...texts.slice(1).map((text) => ({ text, hl: false })), ...kept.slice(at + 1)]);
  parts.forEach((part, i) => {
    next = withJourney(next, setStepTeeth(next.journey, f.stage.id, texts[i]!, part));
  });
  const { [f.key]: _gone, ...others } = f.plan._steps ?? {};
  const made: Record<string, PlanStepMemory> = { ...others };
  const keys = parts.map((part) => planStepKey(f.s.item, part));
  parts.forEach((part, i) => {
    made[keys[i]!] = { stage: f.stage.id, text: texts[i]!, teeth: part, ...(f.rec.guess ? { guess: true as const } : {}) };
  });
  next = withPlan(next, remember(f.plan, made, f.plan._stepsDismissed));
  return withLines(next, sp, tree, opts, f.s.item, keys, reasons);
}

/**
 * Join `other` into `into`: both are open steps of the same treatment. The step `into` stays where it is (its stage, its place) and holds the teeth of both; `other` goes, and
 * its photos move to the joined step after the ones it had. The joined step is worded like the plan words its teeth when `into` had the plan's own words, else it keeps its
 * words. Their plan lines become one, with both reasons kept. Does nothing when the two cannot be joined.
 */
export function joinSteps(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, into: StepRef, other: StepRef, opts: DecideOptions): CaseRecord {
  const a = find(c, sp, tree, into);
  const b = find(c, sp, tree, other);
  if (!a || !b || a.key === b.key || a.s.item !== b.s.item) return c;
  const teeth = sorted([...a.step.teeth, ...b.step.teeth]);
  const lang: Lang = isArabic(a.step.text) ? 'ar' : 'en';
  const chart = chartTeeth(c, a.plan, tree, storedSystem(c.widgets?.teeth) ?? opts.system ?? defaultSystem());
  const own = renamedTo(a.plan, a.s, a.rec.teeth, a.rec.teeth, a.step.text, [], chart) !== null;
  const tags = tagsOf(c, a.stage.id);
  const taken = tags.filter((x) => chipKey(x.text) !== a.step.key).map((x) => x.text);
  const text = own ? unique(taken, stepWording(pick(a.s.path, lang), stepTeethWording(a.plan, a.s.item, teeth, { ...chart, lang }))) : a.step.text;
  const photos = [...stepPhotosOf(c.journey, `${a.stage.id}|${a.step.key}`), ...stepPhotosOf(c.journey, `${b.stage.id}|${b.step.key}`)];
  const reasons = [reasonText(c, sp, tree, a.s.item, a.key), reasonText(c, sp, tree, b.s.item, b.key)].filter(Boolean).join('; ');

  let next = c;
  if (text !== a.step.text) {
    next = carryPlanRename(withJourney(next, carryRename(next.journey, a.stage.id, a.step.text, text)), a.step.text, text);
    next = withTags(next, a.stage.id, tagsOf(next, a.stage.id).map((x) => (chipKey(x.text) === a.step.key ? { ...x, text } : x)));
  }
  next = withJourney(next, setStepTeeth(next.journey, a.stage.id, text, teeth));
  next = withJourney(next, setStepPhotos(next.journey, a.stage.id, text, photos));
  next = withoutStep(next, sp, b.stage.id, b.step.text);
  const { [a.key]: _a, [b.key]: _b, ...others } = a.plan._steps ?? {};
  const key = planStepKey(a.s.item, teeth);
  next = withPlan(next, remember(a.plan, { ...others, [key]: { stage: a.stage.id, text, teeth, ...(a.rec.guess ? { guess: true as const } : {}) } }, a.plan._stepsDismissed));
  return withLines(next, sp, tree, opts, a.s.item, [key], reasons);
}

/**
 * The pop-up's choice "one step for all · one step per tooth", for the steps its session made for a treatment (`teeth`: the teeth it gained). `'each'` splits every open step
 * that holds only those teeth into one step per tooth; `'all'` joins the open steps that hold only those teeth into the first of them. A step that is ticked or skipped, or that
 * holds other teeth too, is never touched. The same object when there is nothing to change.
 */
export function remakeSteps(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, item: string, teeth: readonly string[], way: StepWay, opts: DecideOptions): CaseRecord {
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const view = deriveJourney(c, sp);
  const mine: Array<{ ref: StepRef; teeth: string[]; at: number }> = [];
  for (const [key, rec] of Object.entries(plan._steps ?? {})) {
    if (planStepOptionOf(key) !== item) continue;
    const stageAt = view.stages.findIndex((x) => x.id === rec.stage);
    const step = view.stages[stageAt]?.steps.find((x) => x.key === chipKey(rec.text));
    if (!step || isClosed(step) || !step.teeth.length || !step.teeth.every((t) => teeth.includes(t))) continue;
    mine.push({ ref: { stageId: rec.stage, text: step.text }, teeth: [...step.teeth], at: stageAt });
  }
  let next = c;
  if (way === 'each') {
    for (const x of mine) if (x.teeth.length > 1) next = splitStep(next, sp, tree, x.ref, 'each', opts);
    return next;
  }
  const [first, ...rest] = mine.sort((a, b) => a.at - b.at);
  if (!first) return c;
  let into = first.ref;
  let held = first.teeth;
  for (const x of rest) {
    const joined = joinSteps(next, sp, tree, into, x.ref, opts);
    if (joined === next) continue;
    next = joined;
    held = sorted([...held, ...x.teeth]);
    // the survivor may have been worded again: its record is filed under the teeth it holds now
    const rec = parseToothPlan(next.widgets?.teethPlan, tree)._steps?.[planStepKey(item, held)];
    if (rec) into = { stageId: rec.stage, text: rec.text };
  }
  return next;
}

/** What the menus of a step offer: can it be split, and which other open steps of its treatment can it be joined with. */
export interface StepGroupInfo {
  canSplit: boolean;
  /** The teeth of the step (FDI, chart order). */
  teeth: string[];
  joins: JoinChoice[];
}

/** `stepGroupInfo` is keyed by this. */
export const stepGroupKey = (ref: StepRef): string => `${ref.stageId}|${chipKey(ref.text)}`;

/**
 * For every open step the plan made: what its menu offers (see `canSplit`, `joinChoices`), worked out for the whole case at once. A step not in the map has nothing to offer
 * (it is ticked or skipped, or the plan did not make it).
 */
export function stepGroupInfo(c: CaseRecord, sp: Pick<Specialty, 'steps'>, tree: ToothOptionTree): Map<string, StepGroupInfo> {
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const out = new Map<string, StepGroupInfo>();
  if (!plan._steps) return out;
  const view = deriveJourney(c, sp);
  const open: Array<{ item: string; ref: StepRef; teeth: number; at: number; stageTitle: string; list: string[] }> = [];
  for (const [key, rec] of Object.entries(plan._steps)) {
    const at = view.stages.findIndex((x) => x.id === rec.stage);
    const stage = view.stages[at];
    const step = stage?.steps.find((x) => x.key === chipKey(rec.text));
    if (!stage || !step || isClosed(step)) continue;
    open.push({ item: planStepOptionOf(key), ref: { stageId: stage.id, text: step.text }, teeth: step.teeth.length, at, stageTitle: stage.title, list: [...step.teeth] });
  }
  for (const x of open) {
    const joins = open
      .filter((y) => y !== x && y.item === x.item)
      .sort((a, b) => a.at - b.at)
      .map((y): JoinChoice => ({ ...y.ref, teeth: y.list, stageTitle: y.stageTitle }));
    out.set(stepGroupKey(x.ref), { canSplit: x.teeth >= 2, teeth: x.list, joins });
  }
  return out;
}
