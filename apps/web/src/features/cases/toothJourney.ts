import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { compareFdi, dentitionNeeded, type Dentition } from '@/features/specialties/widgets/teeth/numbering';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { parseToothPlan, type ToothOverride } from '@/features/specialties/widgets/teeth/planModel';
import { toothStory, type ToothStory, type ToothStoryEntry } from '@/features/specialties/widgets/teeth/story';
import { stepWhen, type JourneyView, type StepPhotoRef, type StepWhen } from './journey';

/**
 * The story of each tooth: what was found on it, what is planned for it, and the steps of the treatment journey that were about it, with where each
 * step stands. It joins `toothStory` (the two tooth charts) with the journey (`CaseJourney.teeth`, which steps name which teeth). Pure; the patient
 * page and, later, the team view read the same thing.
 */

/** Where a tooth stands. `done`: every step about it is done. `now`: the step being done now is about it, or some of its steps are done and some are not. `planned`: steps or plan items, nothing done yet. `none`: nothing. */
export type ToothState = 'done' | 'now' | 'planned' | 'none';

export interface ToothStep {
  stageId: string;
  stageTitle: string;
  /** `chipKey(text)`, how the step is identified. */
  stepKey: string;
  /** The step as typed. */
  stepText: string;
  status: StepWhen;
  /** The photos on the step (only photos the journey view was given as present). */
  photos: StepPhotoRef[];
}

export interface ToothJourneyEntry extends ToothStoryEntry {
  /** The steps about this tooth, in journey order (a skipped step is not part of the story). */
  steps: ToothStep[];
  /** Where the tooth stands, with the dentist's correction applied. */
  state: ToothState;
  /** Where it would stand by its steps alone (the state without the correction). */
  auto: ToothState;
  /** The dentist's correction: `done` = marked finished by hand, `open` = not finished although its steps are all done. Absent = follow the steps. */
  override?: ToothOverride;
}

export interface ToothJourney {
  system: ToothStory['system'];
  /** The dentition a chart of these teeth needs (the charts' own, widened so no tooth is hidden). */
  dentition: Dentition;
  /** Every tooth that has a finding, a plan item, a step or a correction by the dentist, in chart order. */
  teeth: ToothJourneyEntry[];
}

/**
 * The state of a tooth from the steps about it and its plan items. `override` is the dentist's own word: `done` finishes the tooth whatever its steps
 * say; `open` keeps it from being finished (it is `now` when some step is done, else `planned`).
 */
export function toothState(steps: readonly Pick<ToothStep, 'status'>[], planCount: number, override?: ToothOverride): ToothState {
  if (override === 'done') return 'done';
  // In progress means work has really started on this tooth: one of its steps is ticked. A step that is merely the next one to do is still only planned.
  const worked = steps.some((s) => s.status === 'done');
  if (override === 'open') return worked ? 'now' : 'planned';
  if (steps.length) {
    if (steps.every((s) => s.status === 'done')) return 'done';
    return worked ? 'now' : 'planned';
  }
  return planCount > 0 ? 'planned' : 'none';
}

const widen = (base: Dentition, teeth: readonly string[]): Dentition => {
  if (!teeth.length || base === 'mixed') return base;
  const needed = dentitionNeeded([...teeth]);
  return needed === base ? base : 'mixed';
};

/**
 * `view` is the journey as derived for this case (`deriveJourney`); pass it with `photoIds` when links to photos that are gone must be left out.
 * A tooth appears when it has a finding, a plan item, a step or a correction by the dentist (`teethPlan._state`).
 */
export function toothJourney(c: Pick<CaseRecord, 'widgets'> & Partial<Pick<CaseRecord, 'specialty'>>, view: Pick<JourneyView, 'stages'>, tree: ToothOptionTree = treeFor(c)): ToothJourney {
  const story = toothStory(c, tree);
  const stepsBy = new Map<string, ToothStep[]>();
  for (const stage of view.stages) {
    if (stage.state === 'empty') continue;
    const when = stepWhen(stage);
    stage.steps.forEach((step, i) => {
      const status = when[i];
      if (!status) return;
      for (const fdi of step.teeth) stepsBy.set(fdi, [...(stepsBy.get(fdi) ?? []), { stageId: stage.id, stageTitle: stage.title, stepKey: step.key, stepText: step.text, status, photos: step.photos }]);
    });
  }
  const byFdi = new Map(story.teeth.map((t) => [t.fdi, t]));
  const corrections = parseToothPlan(c.widgets?.teethPlan, tree)._state ?? {};
  const fdis = [...new Set([...byFdi.keys(), ...stepsBy.keys(), ...Object.keys(corrections)])].sort(compareFdi);
  const teeth = fdis.map((fdi): ToothJourneyEntry => {
    const base = byFdi.get(fdi) ?? { fdi, findings: [], plan: [] };
    const steps = stepsBy.get(fdi) ?? [];
    const override = corrections[fdi];
    return { ...base, steps, state: toothState(steps, base.plan.length, override), auto: toothState(steps, base.plan.length), ...(override ? { override } : {}) };
  });
  return { system: story.system, dentition: widen(story.dentition, fdis), teeth };
}
