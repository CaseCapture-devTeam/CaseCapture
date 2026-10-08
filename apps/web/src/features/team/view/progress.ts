import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { JourneyView } from '@/features/cases/journey';
import { toothJourney, type ToothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';

/**
 * Where the teeth of a shared case stand, for the Overview's "Progress in the mouth". The body comes from another device and is never trusted: the tooth
 * charts are read through the editor's own tolerant readers (inside `toothJourney`), the steps come from the team's LIVE journey (`teamView`, which already
 * holds a colleague's tick that the lead's device has not folded in yet), and anything unexpected gives an empty answer instead of an error.
 */
export interface MouthProgress {
  journey: ToothJourney;
  byFdi: ReadonlyMap<string, ToothJourneyEntry>;
  /** Teeth by state, in chart order. */
  finished: string[];
  inProgress: string[];
  planned: string[];
  /** Teeth that have a plan or steps (finished + in progress + still planned). */
  total: number;
}

const EMPTY: MouthProgress = { journey: { system: 'FDI', dentition: 'permanent', teeth: [] }, byFdi: new Map(), finished: [], inProgress: [], planned: [], total: 0 };

export function mouthProgress(body: Pick<CaseRecord, 'widgets'> & Partial<Pick<CaseRecord, 'specialty'>>, journey: Pick<JourneyView, 'stages'>, tree: ToothOptionTree): MouthProgress {
  try {
    const j = toothJourney({ widgets: body.widgets, specialty: body.specialty }, journey, tree);
    const of = (state: ToothJourneyEntry['state']) => j.teeth.filter((x) => x.state === state).map((x) => x.fdi);
    const finished = of('done');
    const inProgress = of('now');
    const planned = of('planned');
    return { journey: j, byFdi: new Map(j.teeth.map((x) => [x.fdi, x])), finished, inProgress, planned, total: finished.length + inProgress.length + planned.length };
  } catch {
    return EMPTY;
  }
}
