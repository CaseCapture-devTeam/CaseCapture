import { useEditor } from '@/app/stores';
import { setShowFor, setStepFor, writeJourney } from '../journey';

/**
 * What the editor does about "which problem is this step for". Every change is ONE editor update (so it is saved, can be undone and reaches the other devices like any edit), written
 * through the pure functions of journey.ts.
 */

/** Say which problems a step is for (point keys, or `['*']` for the whole treatment); `null` takes what he said away. */
export function setStepForKeys(stageId: string, text: string, keys: readonly string[] | null): void {
  useEditor.getState().update((d) => writeJourney(d, setStepFor(d.journey, stageId, text, keys)));
}

/** "Not now": the step stays unlinked and is not asked about again (an empty list is an answer). */
export function dismissStepFor(stageId: string, text: string): void {
  setStepForKeys(stageId, text, []);
}

/** The per-case switch "Show what each step is for" (the files and the patient page). */
export function changeShowFor(on: boolean): void {
  useEditor.getState().update((d) => writeJourney(d, setShowFor(d.journey, on)));
}
