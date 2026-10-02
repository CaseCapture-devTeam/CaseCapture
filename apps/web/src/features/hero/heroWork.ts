import type { CaseRecord } from '@/domain/types';

/** What the Home box needs to know about the dentist's own work on this device (never leaves it). */
export interface HeroWork {
  /** Cases on this device (not in the trash). */
  count: number;
  /** The case to pick up again, or null when the last one touched is finished. `patient` is shown on this device only. */
  resume: { id: string; patient: string } | null;
}

/** A case that was never exported and was not closed by hand (completed or archived). */
export const isUnfinished = (c: Pick<CaseRecord, 'status' | 'exportedAt'>): boolean => !c.exportedAt && c.status !== 'completed' && c.status !== 'archived';

/**
 * `cases` is the Dashboard's own list (newest edit first, trash left out): the same list that feeds its "continue where you left
 * off" card, so nothing is read from the database twice. The case to continue is that card's case (the newest one), but only when
 * it is unfinished: the card itself shows the newest case whatever its state, while a nudge to "continue" a case that was already
 * exported or closed by hand would be wrong. A name that is empty or only spaces is kept as an empty string (the line then says
 * "Continue your last case").
 */
export function workFromCases(cases: readonly Pick<CaseRecord, 'id' | 'status' | 'exportedAt' | 'patient'>[]): HeroWork {
  const last = cases[0];
  return { count: cases.length, resume: last && isUnfinished(last) ? { id: last.id, patient: last.patient.name ?? '' } : null };
}
