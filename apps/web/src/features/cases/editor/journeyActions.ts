import type { TFunction } from 'i18next';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, Tag } from '@/domain/types';
import { confirmDialog } from '@/ui/overlays';
import { usePagePrompt, type PagePromptReason } from '@/features/patientPage/store';
import { armShareUpdate } from '@/features/share/updatePrompt';
import { parseToothPlan, setToothOverride, toothOverride, type ToothOverride } from '@/features/specialties/widgets/teeth/planModel';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import type { DentistMatch } from '@casecapture/shared';
import { trackJourneyCompleted, trackJourneyMark, trackJourneyOwner, trackJourneySpecialistInvite, trackJourneySpecialistPick, trackJourneyStageAdd, trackJourneyStageRename, trackJourneyStepPhoto, trackJourneyStepTeeth } from '@/features/sync/caseEvents';
import {
  addStage,
  addStepPhoto,
  carryRename,
  cycleMark,
  deriveJourney,
  fromDateInput,
  lastAddedId,
  moveStage,
  pruneMarks,
  removeStage,
  restoreSlots,
  restoreStage,
  removeStepPhoto,
  renamedChip,
  setAddedSteps,
  setDoneDate,
  setNextVisit,
  setNote,
  setOwner,
  markSpecialistNotified,
  setSpecialist,
  setStageTitle,
  setStepCare,
  setStepPhotoRole,
  setStepTeeth,
  stepOfPhoto,
  unlinkPhoto,
  writeJourney,
  type CareChoice,
  type StepPhotoRole,
} from '../journey';
import { setCaseStatus } from '../status';
import { carryStepRenameOnDraft } from '../stepRename';
import { toothJourney } from '../toothJourney';
import type { Specialty } from '@/features/specialties/catalog';
import type { Lang } from '@/features/specialties/widgets/schema';
import i18n from '@/i18n';
import { moveStep } from '../planDecide';
import { readProtoCalm } from '@/app/diagnoseProto';
import { isGrouped } from '../journey';
import { applyPlanStep, dismissPlanStep, planStepGone, planStepItems, removePlanStep, restorePlanStep, writePlanStepCase, type PlanStepOptions } from '../planSteps';

/**
 * What the journey screen does to the case open in the editor. Every change goes through the editor store's `update` (so it is saved, can be
 * undone, and reaches Drive like any other edit) and through the pure functions of `journey.ts`. The usage events carry the specialty id only.
 */

const editor = () => useEditor.getState();
const current = (): CaseRecord => editor().c!;

/** The journey of the case, derived the way the screen shows it. */
const viewOf = (c: CaseRecord) => deriveJourney(c, getSpecialty(c.specialty));

/**
 * One tap on a step's status: not done -> done -> not done (a step an older version left as skipped goes back to not done). When this tap settles the LAST planned step, the dentist is asked whether the
 * case is completed (never decided silently). The question is asked on the change from "not complete" to "complete", so it comes once per
 * completion: "Not yet" is not asked again until a step is un-done and done again.
 */
export function tapStep(t: TFunction, stageId: string, text: string): void {
  const before = current();
  const viewBefore = viewOf(before);
  const wasComplete = viewBefore.complete;
  editor().update((d) => writeJourney(d, cycleMark(d.journey, stageId, text)));
  const after = current();
  const view = viewOf(after);
  const stage = view.stages.find((s) => s.id === stageId);
  const step = stage?.steps.find((s) => s.text === text);
  if (step && step.status !== 'planned') void trackJourneyMark(after);
  // Something was finished by this tap (a tooth, a whole stage) or a step was marked DONE on a case with a patient page: the update bar may ask whether to
  // tell the patient / send the page (never silent). Without a page only a finished tooth or stage is worth a word (the bar then offers to make the page).
  const reason = finishedBy(before, viewBefore, after, view, stageId);
  if (reason.kind !== 'step' || (step?.status === 'done' && after.patientPage)) usePagePrompt.getState().arm(after.id, reason);
  // And a case with a shared link that is behind may offer to update it (the bar looks for a live link; with none it says nothing).
  if (step?.status === 'done' || reason.kind !== 'step') armShareUpdate(after.id);
  if (!wasComplete && view.complete && after.status !== 'completed') void askToComplete(t, after.id);
  // A shared case: when this tap finished the stage, the colleagues who are next hear that it is their turn (quiet, once per stage; see team/lead/turn.ts).
  if (after.team && viewBefore.stages.find((s) => s.id === stageId)?.state !== 'done' && stage?.state === 'done') {
    void import('@/features/team/lead/turn').then((m) => m.notifyLeadStageDone(after.id, stageId)).catch(() => undefined);
  }
}

/** What this tap finished: teeth that were not finished and now are (the first, and how many), else a stage that now is done, else just a step. */
function finishedBy(before: CaseRecord, viewBefore: ReturnType<typeof viewOf>, after: CaseRecord, viewAfter: ReturnType<typeof viewOf>, stageId: string): PagePromptReason {
  const was = new Map(toothJourney(before, viewBefore).teeth.map((t) => [t.fdi, t.state]));
  const nowDone = toothJourney(after, viewAfter).teeth.filter((t) => t.state === 'done' && was.get(t.fdi) !== 'done');
  if (nowDone.length) return { kind: 'tooth', fdi: nowDone[0]!.fdi, count: nowDone.length };
  const stageWas = viewBefore.stages.find((s) => s.id === stageId)?.state;
  if (stageWas !== 'done' && viewAfter.stages.find((s) => s.id === stageId)?.state === 'done') return { kind: 'stage', stageId };
  return { kind: 'step' };
}

async function askToComplete(t: TFunction, caseId: string): Promise<void> {
  const yes = await confirmDialog({ title: t('journey.completeTitle'), body: t('journey.completeBody'), confirmLabel: t('journey.completeYes'), cancelLabel: t('journey.completeNo') });
  const c = editor().c;
  // The dentist may have left the case, or marked it by hand, while the question was open.
  if (!yes || !c || c.id !== caseId || c.status === 'completed') return;
  setCaseStatus('completed');
  void trackJourneyCompleted(c);
}

export function changeDoneDate(stageId: string, text: string, value: string): void {
  const at = fromDateInput(value);
  if (at === null) return;
  editor().update((d) => writeJourney(d, setDoneDate(d.journey, stageId, text, at)));
}

/** The chips of a stage changed. A renamed chip keeps its status; a removed chip loses it. */
export function setStageChips(stageId: string, next: Tag[]): void {
  const c = current();
  const sp = getSpecialty(c.specialty);
  editor().update((d) => {
    const prev = stageChips(d, stageId);
    const rename = renamedChip(prev.map((x) => x.text), next.map((x) => x.text));
    let j = d.journey;
    if (stageId.startsWith('x:')) j = setAddedSteps(j, stageId, next);
    else {
      d.steps[stageId.slice(2)] = next.map((x) => ({ text: x.text, hl: !!x.hl }));
      // Nothing is ever typed into a stage that is not shown: writing steps into a removed phase brings it back.
      if (next.length) j = restoreSlots(j, [stageId.slice(2)]);
    }
    if (rename) {
      j = carryRename(j, stageId, rename.from, rename.to);
      // the treatments of the problems (and the chart's memory of the step) follow the new words: a link never breaks on a rename
      carryStepRenameOnDraft(d, stageId, rename.from, rename.to);
    }
    writeJourney(d, pruneMarks({ steps: d.steps, specialty: d.specialty, journey: j }, sp));
  });
}

/** The steps a stage holds in a case: a phase's chips are in `steps`, an added stage's in the journey. */
export function stageChips(c: Pick<CaseRecord, 'steps' | 'journey'>, stageId: string): Tag[] {
  if (stageId.startsWith('x:')) return c.journey?.added?.find((a) => a.id === stageId)?.steps ?? [];
  return c.steps[stageId.slice(2)] ?? [];
}

export function changeOwner(stageId: string, value: string): void {
  const c = current();
  editor().update((d) => writeJourney(d, setOwner(d.journey, stageId, value)), `journey-owner|${stageId}`);
  if (value.trim()) void trackJourneyOwner(c);
}

/** A colleague on CaseCapture was picked from the list: their name is printed for the stage and the colleague is remembered next to it. */
export function pickSpecialist(stageId: string, match: DentistMatch): void {
  const c = current();
  editor().update((d) => writeJourney(d, setSpecialist(d.journey, stageId, { userId: match.id, name: match.name, ...(match.specialty ? { specialty: match.specialty } : {}) })), `journey-specialist|${stageId}`);
  void trackJourneyOwner(c);
  void trackJourneySpecialistPick(c);
}

/** The chip's clear button: no specialist and no printed name (the stage is the dentist's own again). */
export function clearSpecialist(stageId: string): void {
  editor().update((d) => writeJourney(d, setSpecialist(d.journey, stageId, null)), `journey-specialist|${stageId}`);
}

/**
 * "Notify" worked for the colleague picked on a stage: the stage remembers WHEN (so the button reads "Notified" from now on, on every device the case
 * reaches). A colleague who is no longer the stage's specialist (cleared or replaced while the notice was on its way) changes nothing. Counted once per
 * notice really sent (the event holds no name), like the invite.
 */
export function specialistNotified(stageId: string, userId: string, at: number, sent: boolean): void {
  const c = current();
  editor().update((d) => writeJourney(d, markSpecialistNotified(d.journey, stageId, userId, at)), `journey-notified|${stageId}`);
  if (sent) void trackJourneySpecialistInvite(c);
}

/** The WhatsApp invite for a typed specialist name was opened (counted once per tap; the event holds no name). */
export function inviteSpecialist(): void {
  void trackJourneySpecialistInvite(current());
}

export function changeNote(stageId: string, value: string): void {
  editor().update((d) => writeJourney(d, setNote(d.journey, stageId, value)), `journey-note|${stageId}`);
}

export function changeNextVisit(value: string | null): void {
  editor().update((d) => writeJourney(d, setNextVisit(d.journey, value)), 'journey-next-visit');
}

/** Add a stage taken from another specialty (its title in the language the dentist uses). Returns the new stage's id. */
export function addStageFrom(sp: Specialty, lang: string): string | null {
  const c = current();
  editor().update((d) => writeJourney(d, addStage(d.journey, sp, { title: (lang === 'ar' && sp.nameAr ? sp.nameAr : sp.name) })));
  void trackJourneyStageAdd(c);
  return lastAddedId(current().journey);
}

/**
 * "Write my own stage": a stage with a name the dentist typed. `from` is the specialty whose usual steps are offered as suggestions, or null for
 * "No suggestions" (the stage then offers no presets; its specialty is only a placeholder, `general`). Returns the new stage's id.
 */
export function addOwnStage(title: string, from: Specialty | null): string | null {
  const name = title.replace(/\s+/g, ' ').trim();
  if (!name) return null;
  const c = current();
  const sp = from ?? { id: 'general', name: 'General dentistry' };
  // PROTOTYPE (simple steps): while the steps are ONE flat list, the template's phases are only hidden bookkeeping. The first stage the dentist adds must not bring them out as three
  // stages of their own: every step gathers into the first phase that holds steps, the other (now empty) phases go off this case, and only then the new stage is added. One update, one Undo.
  const flat = readProtoCalm() && !isGrouped(viewOf(c));
  editor().update((d) => {
    if (flat) gatherFlatSteps(d);
    writeJourney(d, addStage(d.journey, sp, { title: name, suggest: from ? undefined : false }));
  });
  void trackJourneyStageAdd(c);
  return lastAddedId(current().journey);
}

/**
 * Give a stage a name of the dentist's own in THIS case (any stage). A name equal to the standard one (the template's label, or the title the
 * stage was added with) is the standard name: nothing is stored. An empty name does the same ("Use the standard name").
 */
export function renameStage(stageId: string, title: string): void {
  const c = current();
  const typed = title.replace(/\s+/g, ' ').trim();
  const standard = deriveJourney({ ...c, journey: setStageTitle(c.journey, stageId, '') }, getSpecialty(c.specialty)).stages.find((s) => s.id === stageId)?.title;
  const clear = !typed || typed === standard;
  editor().update((d) => writeJourney(d, setStageTitle(d.journey, stageId, clear ? '' : typed)));
  if (!clear) void trackJourneyStageRename(c);
}

/** A draft inside an editor update: all steps of the template's phases go into the first phase that holds steps; the other phases are taken out of this case (see addOwnStage). */
function gatherFlatSteps(d: CaseRecord): void {
  const sp = getSpecialty(d.specialty);
  const tree = treeFor(d);
  const view = deriveJourney(d, sp);
  const phases = view.stages.filter((s) => s.kind === 'phase');
  const target = phases.find((s) => s.steps.length) ?? phases[0];
  if (!target) return;
  let acc: CaseRecord = d;
  for (const s of phases) {
    if (s.id === target.id) continue;
    for (const st of s.steps) acc = moveStep(acc, sp, tree, { stageId: s.id, text: st.text }, target.id, { closed: true });
  }
  if (acc !== d) writePlanStepCase(d, acc);
  for (const s of phases) {
    if (s.id === target.id) continue;
    writeJourney(d, removeStage(d.journey, s.id));
  }
}

/**
 * "Remove stage" (any stage). An added stage is deleted; a phase of the specialty is taken out of THIS case only (the template is untouched):
 * its steps are cleared and it goes on the journey's `hidden` list. One editor update, so ONE Undo brings back the steps, ticks, dates and
 * photo links exactly. A patient page that already exists is asked whether to send the change (never silent).
 */
export function dropStage(stageId: string): void {
  const sp = getSpecialty(current().specialty);
  editor().update((d) => {
    const j = removeStage(d.journey, stageId);
    if (stageId.startsWith('p:')) d.steps[stageId.slice(2)] = [];
    writeJourney(d, pruneMarks({ steps: d.steps, specialty: d.specialty, journey: j }, sp));
  });
  const after = current();
  if (after.patientPage) usePagePrompt.getState().arm(after.id);
}

/** "Bring back a removed stage": the phase returns to the case, empty (one editor update). */
export function bringBackStage(stageId: string): void {
  editor().update((d) => writeJourney(d, restoreStage(d.journey, stageId)));
}

export function shiftStage(stageId: string, by: -1 | 1): void {
  const ids = viewOf(current()).stages.map((s) => s.id);
  editor().update((d) => writeJourney(d, moveStage(d.journey, ids, stageId, by)));
}

/* ------------------------------ teeth on steps ------------------------------ */

/** Replace the teeth a step is about (FDI numbers; an empty list takes them all off). One editor update, so one Undo. Counted once per case, when a step first gets teeth. */
export function changeStepTeeth(stageId: string, text: string, fdiList: readonly string[]): void {
  const c = current();
  editor().update((d) => writeJourney(d, setStepTeeth(d.journey, stageId, text, fdiList)));
  if (fdiList.length) void trackJourneyStepTeeth(c);
}

/** Say what care the patient page gives after this step is ticked (`null` = automatic: read from the step's name). One editor update, so one Undo. */
export function changeStepCare(stageId: string, text: string, care: CareChoice | null): void {
  editor().update((d) => writeJourney(d, setStepCare(d.journey, stageId, text, care)));
}

/* ------------------------------ photos on steps ------------------------------ */

/** Put photos on a step (they move there from any other step), all with the same role. At most 40 stay in a step. */
export function linkStepPhotos(stageId: string, text: string, ids: readonly string[], role: StepPhotoRole): void {
  if (!ids.length) return;
  const c = current();
  editor().update((d) => {
    let j = d.journey;
    for (const id of ids) j = addStepPhoto(j, stageId, text, id, role);
    writeJourney(d, j);
  });
  void trackJourneyStepPhoto(c);
}

/**
 * The photo picker of one step ("From this case's photos"): the photos it ticked are put on the step (they move there from any other step), the ones that
 * were on the step and are no longer ticked come off it. One editor update, so one Undo. Counted as a step photo only when something was put on.
 */
export function pickStepPhotos(stageId: string, text: string, add: readonly string[], remove: readonly string[], role: StepPhotoRole): void {
  if (!add.length && !remove.length) return;
  const c = current();
  editor().update((d) => {
    let j = d.journey;
    for (const id of remove) j = removeStepPhoto(j, stageId, text, id);
    for (const id of add) j = addStepPhoto(j, stageId, text, id, role);
    writeJourney(d, j);
  });
  if (add.length) void trackJourneyStepPhoto(c);
}

/** Take a photo off the step it is on (the photo stays in the case). */
export function unlinkStepPhoto(stageId: string, text: string, id: string): void {
  editor().update((d) => writeJourney(d, removeStepPhoto(d.journey, stageId, text, id)));
}

/** What a linked photo shows: before, during or after. */
export function changeStepPhotoRole(stageId: string, text: string, id: string, role: StepPhotoRole): void {
  editor().update((d) => writeJourney(d, setStepPhotoRole(d.journey, stageId, text, id, role)));
}

/**
 * The Photos step's "Which step?": put a photo on a step, or take it off its step (`to` null). A photo that only moves to another step keeps
 * the role it had.
 */
export function moveStepPhoto(id: string, to: { stageId: string; text: string } | null, role?: StepPhotoRole): void {
  const c = current();
  const was = stepOfPhoto(c.journey, id);
  if (!to) {
    if (was) editor().update((d) => writeJourney(d, unlinkPhoto(d.journey, id)));
    return;
  }
  editor().update((d) => writeJourney(d, addStepPhoto(d.journey, to.stageId, to.text, id, role ?? was?.role ?? 'during')));
  void trackJourneyStepPhoto(c);
}

/* ------------------------------ steps suggested from the plan ("From your plan") ------------------------------ */

/** What the strip and these actions both need to word a suggestion the same way: the language of the step text, and the numbering of its teeth. */
export interface PlanStepsContext extends PlanStepOptions {
  lang: Lang;
}
const planStepsContext = (): PlanStepsContext => ({ lang: i18n.language === 'ar' ? 'ar' : 'en', specialtyOf: getSpecialty });

/**
 * The suggestion with this id becomes a step (in `stageId`, default the suggested stage), with its teeth linked. One editor update, so one Undo.
 * Returns the stage it went to, or null when there was nothing to add.
 */
export function addPlanStep(suggestionId: string, stageId?: string, ctx: PlanStepsContext = planStepsContext()): string | null {
  const c = current();
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const s = planStepItems(c, sp, tree, ctx.lang, ctx).find((x) => x.id === suggestionId && !x.added);
  if (!s) return null;
  const to = stageId ?? s.stageId;
  if (applyPlanStep(c, sp, tree, s, to) === c) return null;
  editor().update((d) => writePlanStepCase(d, applyPlanStep(d, sp, tree, s, to)));
  void trackJourneyStepTeeth(c);
  return to;
}

/**
 * "Add all": every open suggestion whose stage is sure becomes a step in that stage, in ONE editor update. The ones that need the dentist to choose a stage
 * stay open (`left` counts them). Returns how many were added, how many are left, and the first stage they went to (the strip does not scroll to it).
 */
export function addAllPlanSteps(ctx: PlanStepsContext = planStepsContext()): { count: number; left: number; stageId: string | null } {
  const c = current();
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const all = planStepItems(c, sp, tree, ctx.lang, ctx).filter((x) => !x.added && !x.dismissed);
  const open = all.filter((x) => x.sure);
  const left = all.length - open.length;
  if (!open.length) return { count: 0, left, stageId: null };
  editor().update((d) => {
    let next: CaseRecord = d;
    for (const s of open) next = applyPlanStep(next, sp, tree, s);
    writePlanStepCase(d, next);
  });
  void trackJourneyStepTeeth(c);
  return { count: open.length, left, stageId: open[0]!.stageId };
}

/**
 * The connected flow's Plan chapter: the suggestions with these ids become steps, in ONE editor update (so one Undo), each in its sure stage. Only the ones that are still open,
 * not dismissed, and whose stage is sure are added; anything else is left for the strip to ask about. Returns how many, and the stage of the first.
 */
function addPlanStepsById(ids: readonly string[], ctx: PlanStepsContext = planStepsContext()): { count: number; stageId: string | null } {
  const c = current();
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const open = planStepItems(c, sp, tree, ctx.lang, ctx).filter((x) => ids.includes(x.id) && !x.added && !x.dismissed && x.sure);
  if (!open.length) return { count: 0, stageId: null };
  editor().update((d) => {
    let next: CaseRecord = d;
    for (const s of open) next = applyPlanStep(next, sp, tree, s);
    writePlanStepCase(d, next);
  });
  void trackJourneyStepTeeth(c);
  return { count: open.length, stageId: open[0]!.stageId };
}

/** Take back a step added from the plan: out when untouched ('removed'), else it stays and is only forgotten ('kept'). Null when nothing was remembered. */
export function undoPlanStep(key: string): 'removed' | 'kept' | null {
  const c = current();
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const rec = parseToothPlan(c.widgets?.teethPlan, tree)._steps?.[key];
  const next = removePlanStep(c, sp, tree, key);
  if (!rec || next === c) return null;
  editor().update((d) => writePlanStepCase(d, removePlanStep(d, sp, tree, key)));
  return planStepGone(c, next, rec) ? 'removed' : 'kept';
}

/** Hide a suggestion (it returns when the option's teeth change). */
export function dismissPlanStepSuggestion(id: string): void {
  const c = current();
  const tree = treeFor(c);
  if (dismissPlanStep(c, tree, id) === c) return;
  editor().update((d) => writePlanStepCase(d, dismissPlanStep(d, tree, id)));
}

/** Bring a dismissed suggestion back. */
export function restorePlanStepSuggestion(id: string): void {
  const c = current();
  const tree = treeFor(c);
  if (restorePlanStep(c, tree, id) === c) return;
  editor().update((d) => writePlanStepCase(d, restorePlanStep(d, tree, id)));
}

/**
 * The dentist's own word on a tooth: `done` = finished (whatever its steps say), `open` = not finished (although its steps are ticked), null = follow the
 * steps again. Written into the plan chart's data (`teethPlan._state`; a case with no plan chart yet gets one with no teeth, which still counts as
 * empty), in ONE editor update (one Undo). A change that makes the tooth finished arms the patient-page bar, like a ticked step does.
 * No control of the app sets `done` or `open` any more (a tooth finishes by its steps; the tooth pop-up only offers `undoHandFinished` below); kept for the bar's tests.
 */
export function setToothFinished(fdi: string, value: ToothOverride | null): void {
  const before = current();
  const was = toothJourney(before, viewOf(before)).teeth.find((t) => t.fdi === fdi)?.state;
  if (value === null && !before.widgets?.teethPlan) return;
  editor().update((d) => {
    const plan = parseToothPlan(d.widgets?.teethPlan, treeFor(d));
    d.widgets = { ...(d.widgets ?? {}), teethPlan: setToothOverride(plan, fdi, value) };
  });
  const after = current();
  const now = toothJourney(after, viewOf(after)).teeth.find((t) => t.fdi === fdi)?.state;
  if (now === 'done' && was !== 'done') {
    usePagePrompt.getState().arm(after.id, { kind: 'tooth', fdi, count: 1 });
    armShareUpdate(after.id);
  }
}

/** Takes the "marked finished by hand" word off these teeth (an `open` correction is left alone), in ONE editor update (one Undo). Gives back the teeth it cleared. */
export function undoHandFinished(fdis: readonly string[]): string[] {
  const before = current();
  const plan = parseToothPlan(before.widgets?.teethPlan, treeFor(before));
  const cleared = fdis.filter((f) => toothOverride(plan, f) === 'done');
  if (!cleared.length) return [];
  editor().update((d) => {
    const p = parseToothPlan(d.widgets?.teethPlan, treeFor(d));
    d.widgets = { ...(d.widgets ?? {}), teethPlan: cleared.reduce((acc, f) => setToothOverride(acc, f, null), p) };
  });
  return cleared;
}
