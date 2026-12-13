import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney } from '@/features/cases/journey';
import { dayKey } from './phases';

/** The longest step name a visit carries as its default name. */
const NAME_MAX = 40;

/**
 * The default name of a visit: the step ticked on that day (the first one, when several were), so a visit of the 2nd of April reads "Visit 2 · Bonding". Day (`YYYY-MM-DD`) to the step's
 * words, as the journey holds them; the caller prints them through `say` (the app-written names follow the language in use). Also says whether every step is ticked, which is one of the
 * clues of the final records.
 */
export function stepDays(c: CaseRecord, sp: Pick<Specialty, 'steps'>): { names: Map<string, string>; complete: boolean } {
  const view = deriveJourney(c, sp);
  const ticked = view.stages
    .flatMap((s) => s.steps)
    .filter((st) => st.status === 'done' && st.doneAt !== null)
    .sort((a, b) => a.doneAt! - b.doneAt!);
  const names = new Map<string, string>();
  for (const st of ticked) {
    const day = dayKey(st.doneAt!);
    if (!names.has(day) && st.text.trim()) names.set(day, st.text.trim().slice(0, NAME_MAX));
  }
  return { names, complete: view.complete };
}
