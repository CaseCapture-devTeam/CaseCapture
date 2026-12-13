import { PATIENT_ANSWER_DAYS, PORTFOLIO_RATING_MIN_COUNT, isRealTime, zonedParts, type PortfolioRating } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import type { AnswerView } from '@/features/patientPage/retention/answers';
import { monthStart, ratingsOf, type Rating } from '@/features/patientPage/retention/ratings';

/**
 * THE PATIENT FEEDBACK NUMBERS, all worked out ON THIS DEVICE from the answers it has already opened (our server only holds locked boxes) and the dentist's own cases. Pure functions: the page only draws them.
 *
 * What is counted: a private 1 to 5 star rating is asked after EVERY visit, so a "rating" here is one visit's stars. Everything is about the answers the server still holds (the last 180 days, newest 200), and the page
 * says so. Month borders and "this month" follow the dentist's own time zone (summer time included).
 */

const DAY = 86_400_000;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const avgOf = (rs: readonly Rating[]): number | null => {
  const m = mean(rs.map((r) => r.stars));
  return m === null ? null : round1(m);
};

/** What the page needs of one case (worked out by the caller from the case and its journey, so this file needs no database). */
export interface FeedbackCase {
  id: string;
  specialty: string;
  casetype: string;
  /** The patient page of the case: when it was made, and the pages that were switched off. */
  page: { id: string; createdAt: number } | null;
  /** The days (`YYYY-MM-DD`) a step was ticked on: each one a visit the patient is asked about. */
  visitDays: readonly string[];
  /** The treatment is finished: its last visit is not rated (the page shows the celebration instead). */
  finished: boolean;
}

export interface MonthPoint {
  /** First moment of the month (ms) in the dentist's time zone, and its `YYYY-MM-01` key for the chart. */
  start: number;
  key: string;
  count: number;
  average: number | null;
}

export interface Group {
  key: string;
  count: number;
  average: number;
}

export interface Warnings {
  /** Every low rating, some pain and call request in the window. */
  total: number;
  open: number;
  handled: number;
  /** Median hours from the patient's answer to the doctor's "Done" mark; null while nothing was handled. */
  medianHours: number | null;
  /** How many of the handled ones were handled within a day. */
  withinDay: number;
}

export interface ResponseRate {
  asked: number;
  answered: number;
  /** 0..1, or null when nobody was asked. */
  rate: number | null;
}

export interface FeedbackStats {
  /** Every rating among the answers, newest first. */
  ratings: Rating[];
  count: number;
  /** The average of all (one decimal), or null. */
  average: number | null;
  /** The ratings of the last 3 months. */
  recent: { count: number; average: number | null };
  /** Month by month, oldest first, the last `months` months (empty months have no average). */
  months: MonthPoint[];
  bySpecialty: Group[];
  byCaseType: Group[];
  /** Visit 1, 2, 3 ... 5, and "6 or later" as 6. */
  byVisit: Group[];
  warnings: Warnings;
  response: ResponseRate;
}

/** The key of the month `ms` is in (the dentist's time zone), `YYYY-MM-01`. */
export function monthKey(ms: number, tz: string = userTimeZone()): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-01`;
}

/** The last `count` calendar months ending with the month of `now`, oldest first, each with its stars. */
export function monthSeries(ratings: readonly Rating[], now: number, count: number, tz: string = userTimeZone()): MonthPoint[] {
  const out: MonthPoint[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const start = monthStart(now, back, tz);
    const end = back === 0 ? Infinity : monthStart(now, back - 1, tz);
    const inMonth = ratings.filter((r) => r.at >= start && r.at < end);
    out.push({ start, key: monthKey(start, tz), count: inMonth.length, average: avgOf(inMonth) });
  }
  return out;
}

function groups(ratings: readonly Rating[], keyOf: (r: Rating) => string | null): Group[] {
  const by = new Map<string, number[]>();
  for (const r of ratings) {
    const k = keyOf(r);
    if (k === null) continue;
    by.set(k, [...(by.get(k) ?? []), r.stars]);
  }
  return [...by.entries()]
    .map(([key, stars]) => ({ key, count: stars.length, average: round1(mean(stars) ?? 0) }))
    .sort((a, b) => b.count - a.count || b.average - a.average || a.key.localeCompare(b.key));
}

/** The visits asked about for one case: the days a step was ticked on since the page was made (plus the visit the page was made after), inside the answers' window, without the last visit of a finished case. */
export function askedVisits(c: FeedbackCase, now: number, tz: string = userTimeZone()): number {
  if (!c.page) return 0;
  const dayOf = (ms: number): string => {
    const p = zonedParts(ms, tz);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  };
  const created = dayOf(c.page.createdAt);
  const oldest = dayOf(now - PATIENT_ANSWER_DAYS * DAY);
  const days = [...c.visitDays].sort();
  // The page asks about the newest visit when it opens, so one visit before the page counts (the latest one); then every visit after.
  const before = days.filter((d) => d < created);
  const counted = [...(before.length ? [before[before.length - 1]!] : []), ...days.filter((d) => d >= created)].filter((d) => d >= oldest);
  return Math.max(0, counted.length - (c.finished && counted.length > 0 ? 1 : 0));
}

export function responseRate(cases: readonly FeedbackCase[], ratings: readonly Rating[], now: number, tz: string = userTimeZone()): ResponseRate {
  let asked = 0;
  let answered = 0;
  for (const c of cases) {
    const a = askedVisits(c, now, tz);
    if (a === 0 || !c.page) continue;
    asked += a;
    // one rating per page and visit (the views already keep the newest); never more answers than questions
    answered += Math.min(a, ratings.filter((r) => r.pageId === c.page!.id).length);
  }
  return { asked, answered, rate: asked > 0 ? answered / asked : null };
}

export function warningStats(rows: readonly AnswerView[]): Warnings {
  const items = rows.filter((r) => isRealTime(r.createdAt) && (r.low || r.group === 'call'));
  const handled = items.filter((r) => r.handled && r.handledAt !== null);
  const hours = handled.map((r) => Math.max(0, (r.handledAt! - r.createdAt) / 3_600_000)).sort((a, b) => a - b);
  let median: number | null = null;
  if (hours.length) {
    const mid = Math.floor(hours.length / 2);
    median = hours.length % 2 ? hours[mid]! : (hours[mid - 1]! + hours[mid]!) / 2;
  }
  return { total: items.length, open: items.filter((r) => !r.handled).length, handled: handled.length, medianHours: median === null ? null : round1(median), withinDay: hours.filter((h) => h <= 24).length };
}

/** Everything the page shows. `monthsShown` is how many months of the line (3 for the free view, 6 for Pro). */
export function buildFeedbackStats(rows: readonly AnswerView[], cases: readonly FeedbackCase[], now: number, monthsShown = 6, tz: string = userTimeZone()): FeedbackStats {
  const ratings = ratingsOf(rows);
  const recentStart = monthStart(now, 2, tz);
  const recent = ratings.filter((r) => r.at >= recentStart && r.at <= now + DAY);
  const viewById = new Map(rows.map((r) => [r.id, r]));
  const viewOf = (r: Rating): AnswerView | undefined => viewById.get(r.id);
  return {
    ratings,
    count: ratings.length,
    average: avgOf(ratings),
    recent: { count: recent.length, average: avgOf(recent) },
    months: monthSeries(ratings, now, monthsShown, tz),
    bySpecialty: groups(ratings, (r) => viewOf(r)?.specialtyId ?? null),
    byCaseType: groups(ratings, (r) => {
      const t = viewOf(r)?.caseType;
      return t ? `${viewOf(r)?.specialtyId ?? ''}|${t}` : null;
    }),
    byVisit: groups(ratings, (r) => (r.visit === null ? null : String(Math.min(6, r.visit)))).sort((a, b) => Number(a.key) - Number(b.key)),
    warnings: warningStats(rows),
    response: responseRate(cases, ratings, now, tz),
  };
}

/** The visit that feels worst: the lowest average among visits with at least 3 ratings, and only when it is clearly below the best one (0.3 stars); otherwise null. */
export function worstVisit(byVisit: readonly Group[]): Group | null {
  const usable = byVisit.filter((g) => g.count >= 3);
  if (usable.length < 2) return null;
  const sorted = [...usable].sort((a, b) => a.average - b.average);
  return sorted[sorted.length - 1]!.average - sorted[0]!.average >= 0.3 ? sorted[0]! : null;
}

// ---------------------------------------------------------------- the public rating

/**
 * The overall rating a dentist may put on the public page: one number per PATIENT (the mean of that patient's visit ratings), then the mean of those, to one decimal. Fewer than 5 patients is no rating at all (null).
 * "4.8 from 37 patients" therefore means 37 different patients, not 37 taps.
 */
export function overallRating(ratings: readonly Rating[]): PortfolioRating | null {
  const by = new Map<string, number[]>();
  for (const r of ratings) {
    if (!isRealTime(r.at)) continue;
    by.set(r.pageId, [...(by.get(r.pageId) ?? []), r.stars]);
  }
  const perPatient = [...by.values()].map((s) => mean(s) ?? 0);
  if (perPatient.length < PORTFOLIO_RATING_MIN_COUNT) return null;
  const average = Math.min(5, Math.max(1, round1(mean(perPatient) ?? 0)));
  return { average, count: perPatient.length };
}

export const sameRating = (a: PortfolioRating | null | undefined, b: PortfolioRating | null | undefined): boolean => (a ?? null) === (b ?? null) || (!!a && !!b && a.average === b.average && a.count === b.count);
