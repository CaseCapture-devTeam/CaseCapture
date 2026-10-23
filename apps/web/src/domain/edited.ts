import type { CaseRecord } from './types';

/**
 * WHEN THE DENTIST LAST REALLY EDITED A CASE, as opposed to when the app last wrote it.
 *
 * `updatedAt` is the case's version clock: every save moves it, and devices decide which copy is newer by it. The app also saves cases by itself (a patient page or a shared link
 * brought up to date, a charge memory, a chat-preview choice, a colleague's work folded in): that must reach the dentist's other devices, so it moves `updatedAt`, but it is NOT
 * something the dentist did. "Last edited" (Home cards, sorting, "a newer version is on your other device") reads `editedOf` instead.
 *
 * How it is kept, so that a writer that knows nothing about this still behaves like an edit (the safe default):
 *  - `autoAt` is the `updatedAt` an AUTOMATIC save wrote, and `editedAt` is the time of the last real edit before it.
 *  - The pair counts only while `autoAt === updatedAt`. Any other write moves `updatedAt` and so makes the pair stale on its own; the case then counts as edited at `updatedAt`, as always.
 *  - A case without the pair (every case made before this existed, a copy from an older app) is edited at `updatedAt`.
 */
export type EditClock = Pick<CaseRecord, 'updatedAt'> & Partial<Pick<CaseRecord, 'editedAt' | 'autoAt'>>;

/** The time of the dentist's last real edit of this case (never later than `updatedAt`). */
export function editedOf(c: EditClock): number {
  const e = c.editedAt;
  return typeof e === 'number' && Number.isFinite(e) && c.autoAt === c.updatedAt && e <= c.updatedAt ? e : c.updatedAt;
}

/**
 * Say that the last real edit of `c` happened at `at` (what its `updatedAt` now is, or earlier). Later than `updatedAt`, or equal: nothing to remember, the pair is dropped
 * and the case counts as edited at `updatedAt`. Call it AFTER the case's final `updatedAt` is known.
 */
export function setEditedAt(c: EditClock, at: number): void {
  if (at >= c.updatedAt) {
    delete c.editedAt;
    delete c.autoAt;
  } else {
    c.editedAt = at;
    c.autoAt = c.updatedAt;
  }
}
