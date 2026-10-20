/**
 * A step renamed (its words changed) must not lose what points at it. The journey carries its own marks, photos, teeth and "what is it for" (`carryRename` in journey.ts); the rest of the
 * case names steps by their WORDS too: the treatments chosen for a problem (`problemPlans[*].items[].step`) and the planning chart's memory of the steps it made (`teethPlan._steps[*].text`).
 * These follow the rename here, so a link between a problem and its step survives whatever the dentist (or the plan) does to the step's words.
 */
import type { CaseRecord } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';
import { isEmptyProblemPlans, renamePlanStep } from './problemPlans';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The chart's step records (`teethPlan._steps`) of the stage with the step's words changed; the same widgets object when no record named the step. */
function renameStepRecords(widgets: CaseRecord['widgets'], stageId: string, from: string, to: string): CaseRecord['widgets'] {
  const plan = widgets?.teethPlan;
  if (!isObj(plan) || !isObj(plan._steps)) return widgets;
  let changed = false;
  const steps = Object.fromEntries(
    Object.entries(plan._steps).map(([key, rec]) => {
      if (!isObj(rec) || rec.stage !== stageId || typeof rec.text !== 'string' || chipKey(rec.text) !== chipKey(from)) return [key, rec];
      changed = true;
      return [key, { ...rec, text: to }];
    }),
  );
  return changed ? { ...(widgets ?? {}), teethPlan: { ...plan, _steps: steps } } : widgets;
}

/**
 * The treatments of the problems follow a renamed step (pure: a fresh case, or the same one when nothing named the step). Use this where the chart's own records are already carried.
 * `at` is the clock (a problem whose list changed is written with it, so the other devices take the change).
 */
export function carryPlanRename<T extends Pick<CaseRecord, 'problemPlans'>>(c: T, from: string, to: string, at: number = Date.now()): T {
  if (!c.problemPlans) return c;
  const next = renamePlanStep(c.problemPlans, from, to, at);
  return next === undefined || next === c.problemPlans || JSON.stringify(next) === JSON.stringify(c.problemPlans) ? c : { ...c, problemPlans: isEmptyProblemPlans(next) ? undefined : next };
}

/** Everything that names a step by its words follows the rename (pure). */
export function carryStepRename(c: CaseRecord, stageId: string, from: string, to: string, at: number = Date.now()): CaseRecord {
  const widgets = renameStepRecords(c.widgets, stageId, from, to);
  const base = widgets === c.widgets ? c : { ...c, widgets };
  return carryPlanRename(base, from, to, at);
}

/** The same on the editor's draft, inside one `update` (so one Undo takes the rename and its carried links back together). */
export function carryStepRenameOnDraft(d: CaseRecord, stageId: string, from: string, to: string, at: number = Date.now()): void {
  const next = carryStepRename(d, stageId, from, to, at);
  if (next === d) return;
  if (next.widgets !== d.widgets && next.widgets) d.widgets = next.widgets;
  if (next.problemPlans !== d.problemPlans) {
    if (next.problemPlans) d.problemPlans = next.problemPlans;
    else delete d.problemPlans;
  }
}
