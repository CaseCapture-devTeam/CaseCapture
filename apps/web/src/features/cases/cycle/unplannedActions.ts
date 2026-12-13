import { getSpecialty, useEditor } from '@/app/stores';
import i18n from '@/i18n';
import { toast } from '@/ui/overlays';
import { undoIfLast } from '../editor/decideActions';
import { isReadingKey, setProblemHide, setProblemSkip, writeProblemPlans } from '../problemPlans';
import type { CoverageRow } from './coverage';
import { foldOther, linkStepToProblem, unlinkStepFromProblem } from './otherPlan';
import { targetOf, type OtherTarget } from './otherPlanActions';
import { contextOf, removeProblemOnDraft } from './sync';

/**
 * What the ⋯ menu of a problem that still waits for a treatment does to the case open in the editor. Each one is ONE editor update (so one Undo takes it back), reversible, and kept in
 * `problemPlans` (or the problem list), so it merges between devices and reaches the team page, which counts the problem the way the editor does.
 */

const rowLabel = (): string => i18n.t('cycle.other.stepsRow');

/** "Not treating this" (or, with `false`, treating it again): the problem stops waiting and is in no count. Returns whether anything changed. */
export function skipProblemNow(target: OtherTarget, skip: boolean): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const at = Date.now();
  const run = (x: typeof c) => setProblemSkip(foldOther(x, target.key, target.also, at).problemPlans, target.key, skip, at, target.about);
  if (JSON.stringify(run(c)) === JSON.stringify(c.problemPlans)) return false;
  useEditor.getState().update((d) => writeProblemPlans(d, run(d)));
  return true;
}

/** "Not treating this" with its toast (the Undo is offered only while it is still the last change). */
export function skipProblemAsk(row: CoverageRow, said: string): void {
  const undo = undoIfLast();
  if (!skipProblemNow(targetOf(row), true)) return;
  toast(i18n.t('cycle.other.skippedNow', { text: said }), { action: { label: i18n.t('common.undo'), run: undo } });
}

/** "Remove from the list": a typed or recorded problem leaves the diagnosis like its own menu does; a reading stays in the records but stops being a problem here. */
export function removeFromListNow(row: CoverageRow): void {
  const c = useEditor.getState().c;
  if (!c) return;
  if (row.reading && isReadingKey(row.key)) {
    const at = Date.now();
    useEditor.getState().update((d) => writeProblemPlans(d, setProblemHide(d.problemPlans, row.key, true, at, targetOf(row).about)));
    return;
  }
  useEditor.getState().update((d) => removeProblemOnDraft(d, row.text, contextOf(d)));
}

/** "Remove from the list" with its toast and Undo. */
export function removeFromListAsk(row: CoverageRow, said: string): void {
  const undo = undoIfLast();
  removeFromListNow(row);
  toast(i18n.t('cycle.list.removed', { text: said }), { action: { label: i18n.t('common.undo'), run: undo } });
}

/** These steps (the case already has them) are what treats the problem: it counts as planned and each step is for it too. One editor update. Returns how many steps were linked. */
export function linkStepsNow(target: OtherTarget, refs: ReadonlyArray<{ stageId: string; text: string }>): number {
  const c = useEditor.getState().c;
  if (!c || !refs.length) return 0;
  const sp = getSpecialty(c.specialty);
  const at = Date.now();
  const run = (x: typeof c) => refs.reduce((acc, ref) => linkStepToProblem(acc, sp, target.key, ref, { at, rowLabel: rowLabel(), ...(target.about ? { about: target.about } : {}) }), foldOther(x, target.key, target.also, at));
  const before = JSON.stringify([c.problemPlans, c.journey]);
  const after = run(c);
  if (JSON.stringify([after.problemPlans, after.journey]) === before) return 0;
  useEditor.getState().update((d) => {
    const next = run(d);
    writeProblemPlans(d, next.problemPlans);
    if (next.journey) d.journey = next.journey;
    else delete d.journey;
  });
  return refs.length;
}

/** A link made by `linkStepsNow` comes off the problem (the step itself stays). One editor update. */
export function unlinkStepNow(target: OtherTarget, ref: { stageId: string; text: string }): boolean {
  const c = useEditor.getState().c;
  if (!c) return false;
  const sp = getSpecialty(c.specialty);
  const at = Date.now();
  const run = (x: typeof c) => unlinkStepFromProblem(x, sp, target.key, ref, at);
  if (run(c) === c) return false;
  useEditor.getState().update((d) => {
    const next = run(d);
    writeProblemPlans(d, next.problemPlans);
    if (next.journey) d.journey = next.journey;
    else delete d.journey;
  });
  return true;
}
