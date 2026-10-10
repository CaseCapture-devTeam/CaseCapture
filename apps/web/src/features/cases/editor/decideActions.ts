import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useLearning, whyField } from '@/features/learning/engine';
import { matchPlanRow } from '@/features/templates/identity';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { trackJourneyStepTeeth } from '@/features/sync/caseEvents';
import { getWayTaught, useWayTaught } from '../cycle/wayTaught';
import { moveStep, type DecideOptions } from '../planDecide';
import { joinSteps, remakeSteps, splitStep, type StepRef } from '../planGroups';
import { writePlanStepCase } from '../planSteps';
import { addMissingSteps, lineOfGroup, planTreatments, withReasons } from '../planTreatments';
import { splitReasons } from '../justifyText';
import { offeredWay, type StepWay } from '../stepWay';

/**
 * What the decide-at-the-tooth screens do to the case open in the editor (the pop-up's block, the problem rows, Track's safety net). Every change is ONE editor update, so one
 * Undo takes it back; the pure work is in `planDecide.ts`, `planGroups.ts` and `planTreatments.ts`.
 */

/** The screens' wording options with the way teeth chosen together become steps: what the dentist last chose for the treatment, else the smart one (see stepWay.ts). */
export const withWay = (ctx: DecideOptions): DecideOptions => ({ ...ctx, way: (item) => offeredWay(item, getWayTaught()) });

/** Write a case computed from the draft back into the draft (steps, chart, journey, plan lines and reasons), so the whole change is one editor update. */
function writeAll(d: CaseRecord, next: CaseRecord): void {
  if (next === d) return;
  writePlanStepCase(d, next);
  d.plan = next.plan;
  d.justify = next.justify;
}

/** The open step moves to another stage (choosing the stage it is in only confirms it). */
export function changeStepStage(from: { stageId: string; text: string }, toStageId: string): void {
  const c = useEditor.getState().c;
  if (!c) return;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  if (moveStep(c, sp, tree, from, toStageId) === c) return;
  useEditor.getState().update((d) => writePlanStepCase(d, moveStep(d, sp, tree, from, toStageId)));
}

/**
 * A step goes to another stage by hand: dragged there or chosen in "Move to stage…". Unlike the stage picker above it may be ticked or skipped (the tick and its date go with it),
 * and it lands at `at` among the new stage's steps (missing: at the end). One editor update, so one Undo. Returns whether anything moved (the stage it is in, or one the case
 * does not have, moves nothing).
 */
export function moveStepTo(from: { stageId: string; text: string }, toStageId: string, at?: number): boolean {
  const c = useEditor.getState().c;
  if (!c || from.stageId === toStageId) return false;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const how = { closed: true, ...(at === undefined ? {} : { at }) };
  if (moveStep(c, sp, tree, from, toStageId, how) === c) return false;
  useEditor.getState().update((d) => writePlanStepCase(d, moveStep(d, sp, tree, from, toStageId, how)));
  return true;
}

/** Several open steps (the ones a pop-up session made, one per tooth) move to the same stage, in ONE editor update. */
export function changeStepsStage(from: ReadonlyArray<{ stageId: string; text: string }>, toStageId: string): void {
  const c = useEditor.getState().c;
  if (!c || !from.length) return;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const run = (x: CaseRecord): CaseRecord => from.reduce((acc, f) => moveStep(acc, sp, tree, f, toStageId), x);
  if (run(c) === c) return;
  useEditor.getState().update((d) => writePlanStepCase(d, run(d)));
}

/**
 * "Add its step": the planned treatments that have no step (the ones in `items`, else all of them) get one, with the rules of choosing a treatment. Returns how many treatments
 * got a step and the stage of the first, or a count of 0 when nothing was added.
 */
export function addMissingStepsNow(ctx: DecideOptions, items?: readonly string[]): { count: number; stageId: string | null } {
  const c = useEditor.getState().c;
  if (!c) return { count: 0, stageId: null };
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const how = withWay(ctx);
  const before = planTreatments(c, sp, tree, how).filter((t) => t.needsStep && (!items || items.includes(t.item)));
  if (addMissingSteps(c, sp, tree, how, items) === c) return { count: 0, stageId: null };
  useEditor.getState().update((d) => writePlanStepCase(d, addMissingSteps(d, sp, tree, how, items)));
  const after = useEditor.getState().c!;
  const now = planTreatments(after, sp, tree, how);
  const made = before.filter((t) => now.find((x) => x.item === t.item)?.steps.length);
  void trackJourneyStepTeeth(c);
  const first = made[0] ? now.find((x) => x.item === made[0]!.item)?.steps[0]?.stageId : undefined;
  return { count: made.length, stageId: first ?? null };
}

/**
 * The reasons of the plan lines of some groups of a treatment, each changed by `change` (given the group's reasons now). `learn` is a reason the dentist has just chosen or
 * typed: the device remembers it as one of his usual reasons for that kind of treatment (vocabulary only, never sent anywhere). A group that has no plan line of the app's
 * (the dentist made it his own) is skipped. Returns whether anything was written.
 */
export function changeReasons(item: string, keys: readonly string[], change: (reasons: string[]) => string[], learn?: string): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const apply = (x: CaseRecord): CaseRecord =>
    keys.reduce((acc, key) => {
      const line = lineOfGroup(acc, sp, tree, item, key);
      return line ? withReasons(acc, line, change(splitReasons(acc.justify[line.key] ?? ''))) : acc;
    }, x);
  if (apply(c) === c) return false;
  useEditor.getState().update((d) => {
    d.justify = apply(d).justify;
  });
  if (learn) {
    for (const key of keys) {
      const line = lineOfGroup(c, sp, tree, item, key);
      if (!line) continue;
      const match = matchPlanRow(sp.plan, line.row);
      useLearning.getState().use(whyField(c.specialty, match?.key ?? line.row, line.text), learn, match?.why ?? []);
    }
  }
  return true;
}

/** The reasons of ONE group's plan line replaced by `reasons` (see `changeReasons`). */
export const setReasons = (item: string, key: string, reasons: readonly string[], learn?: string): boolean => changeReasons(item, [key], () => [...reasons], learn);

/** The Undo of a toast: only while the change it names is still the last one (a later edit would otherwise be undone instead). Call it BEFORE the change. */
export function undoIfLast(): () => void {
  const store = useEditor.getState();
  const [caseId, depth] = [store.c?.id, store.past.length];
  return () => {
    const now = useEditor.getState();
    if (now.c?.id === caseId && now.past.length === depth + 1) now.undo();
  };
}

/* ------------------------------ split and join, by the dentist only ------------------------------ */

function runGroupChange(make: (c: CaseRecord, sp: ReturnType<typeof getSpecialty>, tree: ReturnType<typeof treeFor>) => CaseRecord): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  if (make(c, sp, tree) === c) return false;
  useEditor.getState().update((d) => writeAll(d, make(d, sp, tree)));
  return true;
}

/** Split an open step into one step per tooth, or split some of its teeth off into a step of their own (see `splitStep`). One editor update. Returns whether anything changed. */
export const splitStepNow = (ref: StepRef, how: 'each' | { off: readonly string[] }, ctx: DecideOptions): boolean => runGroupChange((c, sp, tree) => splitStep(c, sp, tree, ref, how, ctx));

/** Join the open step `other` into the open step `into` (see `joinSteps`). One editor update. Returns whether anything changed. */
export const joinStepsNow = (into: StepRef, other: StepRef, ctx: DecideOptions): boolean => runGroupChange((c, sp, tree) => joinSteps(c, sp, tree, into, other, ctx));

/**
 * The pop-up's choice "one step for all · one step per tooth": the steps its session made for a treatment are re-made that way (see `remakeSteps`), in one editor update, and
 * the choice is what the app offers first for this kind of treatment next time (kept on this device). Returns whether anything changed.
 */
export function remakeStepsNow(item: string, root: string, teeth: readonly string[], way: StepWay, ctx: DecideOptions): boolean {
  useWayTaught.getState().teach(root, way);
  return runGroupChange((c, sp, tree) => remakeSteps(c, sp, tree, item, teeth, way, ctx));
}

