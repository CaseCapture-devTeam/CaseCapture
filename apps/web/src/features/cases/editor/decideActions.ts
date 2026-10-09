import { getSpecialty, useEditor } from '@/app/stores';
import { useLearning, whyField } from '@/features/learning/engine';
import { matchPlanRow } from '@/features/templates/identity';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { trackJourneyStepTeeth } from '@/features/sync/caseEvents';
import { moveStep, type DecideOptions } from '../planDecide';
import { writePlanStepCase } from '../planSteps';
import { addMissingSteps, lineOf, planTreatments, withReasons } from '../planTreatments';

/**
 * What the decide-at-the-tooth screens do to the case open in the editor (the pop-up's block, the problem rows, Track's safety net). Every change is ONE editor update, so one
 * Undo takes it back; the pure work is in `planDecide.ts` and `planTreatments.ts`.
 */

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
 * "Add its step": the planned treatments that have no step (the ones in `items`, else all of them) get one, with the rules of choosing a treatment. Returns how many treatments
 * got a step and the stage of the first, or a count of 0 when nothing was added.
 */
export function addMissingStepsNow(ctx: DecideOptions, items?: readonly string[]): { count: number; stageId: string | null } {
  const c = useEditor.getState().c;
  if (!c) return { count: 0, stageId: null };
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const before = planTreatments(c, sp, tree, ctx).filter((t) => t.needsStep && (!items || items.includes(t.item)));
  if (addMissingSteps(c, sp, tree, ctx, items) === c) return { count: 0, stageId: null };
  useEditor.getState().update((d) => writePlanStepCase(d, addMissingSteps(d, sp, tree, ctx, items)));
  const after = useEditor.getState().c!;
  const now = planTreatments(after, sp, tree, ctx);
  const made = before.filter((t) => now.find((x) => x.item === t.item)?.steps.length);
  void trackJourneyStepTeeth(c);
  const first = made[0] ? now.find((x) => x.item === made[0]!.item)?.steps[0]?.stageId : undefined;
  return { count: made.length, stageId: first ?? null };
}

/**
 * The reasons of a treatment's plan line, replaced by `reasons`. `learn` is a reason the dentist has just chosen or typed: the device remembers it as one of his usual
 * reasons for that kind of treatment (vocabulary only, never sent anywhere). Does nothing when the treatment has no plan line of the app's (the dentist made it his own).
 */
export function setReasons(item: string, reasons: readonly string[], learn?: string): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const tree = treeFor(c);
  const line = lineOf(c, item, tree);
  if (!line || withReasons(c, line, reasons) === c) return false;
  useEditor.getState().update((d) => {
    const at = lineOf(d, item, tree);
    if (at) d.justify = withReasons(d, at, reasons).justify;
  });
  if (learn) {
    const sp = getSpecialty(c.specialty);
    const match = matchPlanRow(sp.plan, line.row);
    useLearning.getState().use(whyField(c.specialty, match?.key ?? line.row, line.text), learn, match?.why ?? []);
  }
  return true;
}

/** The Undo of a toast: only while the change it names is still the last one (a later edit would otherwise be undone instead). Call it BEFORE the change. */
export function undoIfLast(): () => void {
  const store = useEditor.getState();
  const [caseId, depth] = [store.c?.id, store.past.length];
  return () => {
    const now = useEditor.getState();
    if (now.c?.id === caseId && now.past.length === depth + 1) now.undo();
  };
}
