import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { JourneyView } from '@/features/cases/journey';
import { toothJourney, type ToothJourney, type ToothJourneyEntry } from '@/features/cases/toothJourney';
import { toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { groupIdOf, groupWords, groupedTeeth } from '@/features/specialties/widgets/teeth/toothGroups';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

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

const EMPTY: MouthProgress = { journey: { system: defaultSystem(), dentition: 'permanent', teeth: [] }, byFdi: new Map(), finished: [], inProgress: [], planned: [], total: 0 };

/** The story with each step named in the language in use. Only the printed `stepText` changes; `stepKey` (how a step is found) stays the stored text's key. */
function saidJourney(j: ToothJourney, say: (text: string) => string): ToothJourney {
  return { ...j, teeth: j.teeth.map((x) => (x.steps.length ? { ...x, steps: x.steps.map((s) => ({ ...s, stepText: say(s.stepText) })) } : x)) };
}

/** `say` (optional) prints the names the app wrote in the language in use, for the tooth story. It changes no state, no key and nothing stored. */
export function mouthProgress(body: Pick<CaseRecord, 'widgets'> & Partial<Pick<CaseRecord, 'specialty'>>, journey: Pick<JourneyView, 'stages'>, tree: ToothOptionTree, say?: (text: string) => string): MouthProgress {
  try {
    const j0 = toothJourney({ widgets: body.widgets, specialty: body.specialty }, journey, tree);
    const j = say ? saidJourney(j0, say) : j0;
    const of = (state: ToothJourneyEntry['state']) => j.teeth.filter((x) => x.state === state).map((x) => x.fdi);
    const finished = of('done');
    const inProgress = of('now');
    const planned = of('planned');
    return { journey: j, byFdi: new Map(j.teeth.map((x) => [x.fdi, x])), finished, inProgress, planned, total: finished.length + inProgress.length + planned.length };
  } catch {
    return EMPTY;
  }
}

/** One chip of a list of teeth: a single tooth, or a whole group ("Upper arch") standing for all its teeth. */
export interface ProgressChip {
  key: string;
  text: string;
  /** A group's words are read in the app's language; a tooth's number is always left to right. */
  group: boolean;
}

/**
 * A list of teeth ("Finished", "In progress", "Still planned") as the fewest chips: a whole group the teeth contain (the full mouth, an arch, a quarter) is ONE chip with
 * the dentist's words for it, the other teeth keep their number in the case's numbering system. The same words as everywhere else a group is named.
 */
export function progressChips(teeth: readonly string[], dentition: Dentition, system: NumberingSystem, lang: 'en' | 'ar'): ProgressChip[] {
  const { groups, rest } = groupedTeeth(teeth, dentition);
  return [...groups.map((g) => ({ key: `group:${groupIdOf(g)}`, text: groupWords(g, lang), group: true })), ...rest.map((f) => ({ key: f, text: toothText(f, system), group: false }))];
}
