import { isRealTime, wallToUtc, zonedParts } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import type { AnswerView } from './answers';

/**
 * WHAT PATIENTS TOLD THE DENTIST, SEEN AS RATINGS. All of it is worked out ON THIS DEVICE from the answers it has already opened (`answers.ts`): the server holds only locked boxes, so nothing here is readable there.
 * A private 1 to 5 star rating is asked after EVERY visit and stored per visit, so a patient's feeling can be followed visit by visit. These readings are an EARLY WARNING for the dentist (a low one is flagged); they never
 * decide who is offered a public review (that is for every patient who finishes, see the patient page).
 */

export interface Rating {
  id: string;
  pageId: string;
  caseId: string;
  patient: string;
  stars: number;
  note?: string;
  /** When the patient rated (ms, the server's time). */
  at: number;
  /** The visit it is about (1, 2, 3 ...), or null for an older rating. */
  visit: number | null;
  sentToReview: boolean;
}

export const RATING_WINDOW_DAYS = 90;
const DAY = 86_400_000;

/** The ratings among the answers (a rating whose stars are not 1..5 is dropped), newest first. */
export function ratingsOf(rows: readonly AnswerView[]): Rating[] {
  const out: Rating[] = [];
  for (const r of rows) {
    // a moment that is not real (a damaged clock, 1970) is never shown or counted
    if (!isRealTime(r.createdAt)) continue;
    if (r.kind !== 'rating' || r.rating === undefined || !Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) continue;
    out.push({ id: r.id, pageId: r.pageId, caseId: r.caseId, patient: r.patient, stars: r.rating, ...(r.note ? { note: r.note } : {}), at: r.createdAt, visit: r.visit, sentToReview: r.sentToReview });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** One patient's ratings in the order of the visits (a rating without a visit number goes by its time), oldest first: the line of how they felt. */
export function historyOf(ratings: readonly Rating[], pageId: string): Rating[] {
  return ratings.filter((r) => r.pageId === pageId).sort((a, b) => (a.visit ?? Infinity) - (b.visit ?? Infinity) || a.at - b.at);
}

export interface Month {
  count: number;
  average: number | null;
}
export interface RatingSummary {
  /** The ratings of the last 90 days. */
  count: number;
  /** Their average (one decimal), or null when there are none. */
  average: number | null;
  thisMonth: Month;
  lastMonth: Month;
  /** This month against last month: up, down, same; null when either month has no rating to compare. */
  trend: 'up' | 'down' | 'same' | null;
  /** The newest private notes (at most 3). */
  notes: Rating[];
}

const avg = (xs: readonly Rating[]): number | null => (xs.length ? Math.round((xs.reduce((s, r) => s + r.stars, 0) / xs.length) * 10) / 10 : null);
const month = (xs: readonly Rating[]): Month => ({ count: xs.length, average: avg(xs) });
/** The first moment (ms) of the calendar month of `ms` in the dentist's own time zone (summer time included). */
export const monthStart = (ms: number, back = 0, tz: string = userTimeZone()): number => {
  const p = zonedParts(ms, tz);
  const index = p.year * 12 + (p.month - 1) - back;
  return wallToUtc(Math.floor(index / 12), (index % 12) + 1, 1, 0, 0, 0, 0, tz);
};

export function summarize(ratings: readonly Rating[], now: number): RatingSummary {
  const recent = ratings.filter((r) => r.at >= now - RATING_WINDOW_DAYS * DAY && r.at <= now + DAY);
  const start = monthStart(now);
  const prev = monthStart(now, 1);
  const thisMonth = month(ratings.filter((r) => r.at >= start && r.at <= now + DAY));
  const lastMonth = month(ratings.filter((r) => r.at >= prev && r.at < start));
  let trend: RatingSummary['trend'] = null;
  if (thisMonth.average !== null && lastMonth.average !== null) trend = thisMonth.average > lastMonth.average ? 'up' : thisMonth.average < lastMonth.average ? 'down' : 'same';
  return {
    count: recent.length,
    average: avg(recent),
    thisMonth,
    lastMonth,
    trend,
    notes: ratings.filter((r) => r.note).slice(0, 3),
  };
}

/** The early warning: low readings (1 to 3 stars, some pain, please call me) nobody marked done yet, "please call me" first, then newest first. */
export function alertsOf(rows: readonly AnswerView[]): AnswerView[] {
  return rows
    .filter((r) => !r.handled && (r.low || r.group === 'call'))
    .sort((a, b) => Number(b.group === 'call') - Number(a.group === 'call') || b.createdAt - a.createdAt);
}
