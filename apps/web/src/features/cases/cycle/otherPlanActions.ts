import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord, type ProblemPlanItem } from '@/domain/types';
import i18n from '@/i18n';
import { useLearning, whyField } from '@/features/learning/engine';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { matchPlanRow, slotKey } from '@/features/templates/identity';
import { toast, confirmDialog } from '@/ui/overlays';
import { sameChip } from '@/lib/chipAlias';
import { undoIfLast } from '../editor/decideActions';
import { chartHowOf, unplanLinkOnDraft, type ChartHow } from './toothForProblem';
import { deriveJourney } from '../journey';
import { splitReasons } from '../justifyText';
import { moveStep } from '../planDecide';
import { writePlanStepCase } from '../planSteps';
import { itemsOfAny, usedByOther, writeProblemPlans } from '../problemPlans';
import type { CoverageRow } from './coverage';
import { allPlanItems, chooseOther, confirmOtherStage, defaultStage, dropLine, findStep, foldOther, setOtherReasons, unchooseOther, writeTreatment, type OtherPick } from './otherPlan';

/**
 * What the pop-up of "Choose a treatment" does to the case open in the editor, for ONE problem or for several ticked together. Every change is ONE editor update (so one Undo takes it
 * back); the pure work is in `otherPlan.ts`. Choosing a treatment for several problems writes its plan line, its reason and its step once: the first problem makes them, the others
 * only link to them.
 */

/** A problem as the actions need it. */
export interface OtherTarget {
  key: string;
  text: string;
  /** The problem column's slot (or the tool of a reading): the field the choice is counted under. */
  slot: string;
  /** The older keys the same problem was told by (a reading it joined): their treatments move under `key` the first time the problem is changed. */
  also?: readonly string[];
  /** Only for a reading of a clinical tool: kept with the link so it can still be told after the reading is back in its norm. */
  about?: { label: string; group?: string };
}

export function targetOf(row: Pick<CoverageRow, 'id' | 'key' | 'text' | 'column' | 'reading' | 'alsoKeys'>): OtherTarget {
  return { key: row.key, text: row.text, slot: row.id.split('|')[1] ?? '', ...(row.alsoKeys?.length ? { also: row.alsoKeys } : {}), ...(row.reading ? { about: { label: row.text, ...(row.column ? { group: row.column } : {}) } } : {}) };
}

/** Write a case computed from the draft back into the draft, so the whole change is one editor update. */
function writeAll(d: CaseRecord, next: CaseRecord): void {
  if (next === d) return;
  writePlanStepCase(d, next);
  d.plan = next.plan;
  d.justify = next.justify;
  writeProblemPlans(d, next.problemPlans);
}

const untitled = (n: number): string => i18n.t('journey.untitled', { n });

/**
 * These problems get the treatment `pick`; its step goes into `stageId` (missing: the stage the app finds, "check stage" when it is only a guess). Returns whether anything changed.
 */
export function chooseOtherNow(targets: readonly OtherTarget[], pick: OtherPick, stageId?: string): boolean {
  const c = useEditor.getState().c;
  if (!c || !targets.length) return false;
  const sp = getSpecialty(c.specialty);
  const stages = deriveJourney(c, sp, { untitled }).stages;
  const found = stageId ? { stage: stages.find((s) => s.id === stageId), sure: true } : defaultStage(stages, sp, getSpecialty, pick);
  const [at, id] = [Date.now(), found?.stage?.id ?? ''];
  const guess = !!found && !found.sure;
  const run = (x: CaseRecord): CaseRecord => targets.reduce((acc, t) => chooseOther(foldOther(acc, t.key, t.also, at), sp, t.key, pick, { stageId: id, guess, at, ...(t.about ? { about: t.about } : {}) }), x);
  if (run(c) === c) return false;
  useEditor.getState().update((d) => writeAll(d, run(d)));
  // the choice is counted for next time (vocabulary only: the problem's words and the treatment's words, never a patient)
  const row = matchPlanRow(sp.plan, pick.row);
  for (const t of targets) {
    const col = sp.problem.findIndex((x, i) => slotKey(x, i) === t.slot);
    useLearning.getState().learnProblemPick(sp.id, t.slot, t.text, row?.key ?? pick.row, pick.value, { problem: col >= 0 ? sp.problem[col]!.presets : [], value: row?.presets ?? [] });
  }
  return true;
}

/**
 * A WHOLE-MOUTH treatment chosen from a tooth's pop-up: its plan line and its step are written for the whole mouth (the tooth chart itself shows nothing for it). `targets` are the problems
 * it answers (the tooth problem the pop-up was opened from): they remember the link, and the coverage counts them as answered. With no problem named only the line and the step are written.
 * Returns whether anything changed.
 */
export function chooseMouthNow(targets: readonly OtherTarget[], pick: OtherPick): boolean {
  if (targets.length) return chooseOtherNow(targets, pick);
  const c = useEditor.getState().c;
  if (!c) return false;
  const sp = getSpecialty(c.specialty);
  const found = defaultStage(deriveJourney(c, sp, { untitled }).stages, sp, getSpecialty, pick);
  const how = { stageId: found?.stage?.id ?? '', guess: !!found && !found.sure };
  const run = (x: CaseRecord): CaseRecord => writeTreatment(x, sp, pick, how).c;
  if (run(c) === c) return false;
  useEditor.getState().update((d) => writeAll(d, run(d)));
  return true;
}

/** The treatment comes off these problems. Returns the plan line when no problem uses it any more (the caller may offer to take it out too). */
export function removeOtherNow(targets: readonly OtherTarget[], pick: OtherPick, how?: ChartHow): ProblemPlanItem | null {
  const c = useEditor.getState().c;
  if (!c) return null;
  const sp = getSpecialty(c.specialty);
  const at = Date.now();
  let last: ProblemPlanItem | undefined;
  const run = (x: CaseRecord): CaseRecord =>
    targets.reduce((acc, t) => {
      const r = unchooseOther(foldOther(acc, t.key, t.also, at), t.key, pick, at, sp);
      if (r.item) last = r.item;
      return r.c;
    }, x);
  const after = run(c);
  if (after === c) return null;
  // (a link to a step that already existed wrote nothing, so letting it go leaves nothing to take out)
  const orphan = last && !last.link && !usedByOther(after.problemPlans, last.row, last.value, '') ? last : null;
  useEditor.getState().update((d) => {
    writeAll(d, run(d));
    // a TOOTH treatment chosen for this problem comes off the chart too (its line and step follow the chart), unless another problem still stands behind it
    if (orphan?.item) unplanLinkOnDraft(d, orphan, how ?? chartHowOf(d, i18n.language.startsWith('ar') ? 'ar' : 'en'));
  });
  return orphan;
}

/** The plan line of a treatment and its untouched step come out of the case (one editor update). */
export function dropLineNow(item: ProblemPlanItem): void {
  const c = useEditor.getState().c;
  if (!c) return;
  const sp = getSpecialty(c.specialty);
  if (dropLine(c, sp, item) === c) return;
  useEditor.getState().update((d) => writeAll(d, dropLine(d, sp, item)));
}

/**
 * The pop-up took a treatment off some problems: say so with an Undo, and when no problem needs its plan line any more ask once whether the line and its step go too. Undo of the first
 * change is only offered while it is still the last one.
 */
export async function removeOtherAsk(targets: readonly OtherTarget[], pick: OtherPick, how?: ChartHow): Promise<void> {
  const undo = undoIfLast();
  const orphan = removeOtherNow(targets, pick, how);
  const t = i18n.t.bind(i18n);
  toast(t('cycle.other.removed', { treatment: pick.value }), { action: { label: t('common.undo'), run: undo } });
  // a tooth treatment went off the chart together with its line and step: nothing left to ask
  if (!orphan || orphan.item) return;
  const yes = await confirmDialog({ title: t('cycle.other.dropTitle'), body: t('cycle.other.dropBody', { treatment: orphan.value }), confirmLabel: t('cycle.other.dropYes'), cancelLabel: t('cycle.other.dropNo') });
  if (!yes) return;
  const again = undoIfLast();
  dropLineNow(orphan);
  toast(t('cycle.other.dropped', { treatment: orphan.value }), { action: { label: t('common.undo'), run: again } });
}

/** The step of a treatment goes to another stage (choosing the stage it is in only confirms it): one editor update. */
export function changeOtherStageNow(targets: readonly OtherTarget[], pick: OtherPick, toStageId: string): void {
  const c = useEditor.getState().c;
  if (!c) return;
  const sp = getSpecialty(c.specialty);
  const tree = treeFor(c);
  const at = Date.now();
  const run = (x: CaseRecord): CaseRecord => {
    const item = targets.flatMap((t) => itemsOfAny(x.problemPlans, [t.key, ...(t.also ?? [])])).find((i) => sameChip(i.row, pick.row) && sameChip(i.value, pick.value));
    const here = item ? findStep(deriveJourney(x, sp).stages, item, allPlanItems(x.problemPlans)) : undefined;
    let next = here ? moveStep(x, sp, tree, { stageId: here.stage.id, text: here.step.text }, toStageId) : x;
    for (const t of targets) next = confirmOtherStage(foldOther(next, t.key, t.also, at), t.key, pick, at);
    return next;
  };
  if (run(c) === c) return;
  useEditor.getState().update((d) => writeAll(d, run(d)));
}

/** The reasons of a treatment's plan line, each changed by `change`. `learn` is a reason the dentist has just chosen or typed: remembered as one of his usual reasons (vocabulary only). */
export function changeOtherReasonsNow(pick: OtherPick, change: (cur: string[]) => string[], learn?: string): void {
  const c = useEditor.getState().c;
  if (!c) return;
  const sp = getSpecialty(c.specialty);
  const run = (x: CaseRecord): CaseRecord => {
    const row = matchPlanRow(x.plan, pick.row);
    const value = row?.values.find((v) => sameChip(v, pick.value));
    if (!row || !value) return x;
    const key = justifyKey(row.label, value);
    return setOtherReasons(x, pick, change(splitReasons(x.justify[key] ?? '')));
  };
  if (run(c) === c) return;
  useEditor.getState().update((d) => {
    d.justify = run(d).justify;
  });
  if (learn) {
    const match = matchPlanRow(sp.plan, pick.row);
    useLearning.getState().use(whyField(c.specialty, match?.key ?? pick.row, pick.value), learn, match?.why ?? []);
  }
}
