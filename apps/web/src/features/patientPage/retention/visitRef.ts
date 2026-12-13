import type { RetentionFacts } from './types';

/**
 * WHICH VISIT A PRIVATE STAR RATING IS ABOUT. A rating is asked once after EVERY visit day that had a ticked step and stored per visit, so the dentist sees how a patient's feeling moves from visit to visit.
 * The visit is named `v<number>` (the number of days a step was ticked on, worked out on the dentist's device and baked into the page): two steps ticked on one day are one visit and ask once, a step ticked
 * on a new day is a new visit and asks again. An older page (no number) falls back to the time of the last tick, as it always did. Null = nothing was ticked yet.
 */
export function visitRefOf(facts: Pick<RetentionFacts, 'visitNo' | 'lastVisitAt'>): string | null {
  if (typeof facts.visitNo === 'number' && facts.visitNo >= 1) return `v${facts.visitNo}`;
  return facts.lastVisitAt !== null ? String(facts.lastVisitAt) : null;
}

/** The number of the visit a rating's `ref` names (`v3` -> 3), or null for an older rating (a time) or anything else. */
export function visitNumberOfRef(ref: string | undefined): number | null {
  const m = ref ? /^v(\d{1,3})$/.exec(ref) : null;
  return m ? Number(m[1]) : null;
}
