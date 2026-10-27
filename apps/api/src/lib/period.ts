import { DEFAULT_TIME_ZONE, addCalendarMonths, zonedParts } from '@casecapture/shared';

export interface Period {
  /** ms epoch, inclusive. */
  start: number;
  /** ms epoch, exclusive (= the start of the next period). */
  end: number;
}

/**
 * The instant `k` calendar months after `start`, at the same clock time on Egypt's calendar (summer time included), clamping the day to the target month's length
 * (Jan 31 + 1 month = Feb 28/29). A subscription bought at 00:35 on the 20th renews at 00:35 on the 20th, also when the clocks changed in between.
 */
export function addMonthsClamped(start: number, k: number, tz: string = DEFAULT_TIME_ZONE): number {
  return addCalendarMonths(start, k, tz);
}

/**
 * The monthly allowance window containing `now`, for a subscription that began at `start`.
 * Windows renew on each monthly anniversary of `start`, always measured from the original
 * start (so a Jan 31 start gives Feb 28, then Mar 31 - not Mar 28). Before `start`, the
 * first window is returned.
 */
export function monthlyPeriod(start: number, now: number, tz: string = DEFAULT_TIME_ZONE): Period {
  const s = zonedParts(start, tz);
  const n = zonedParts(now, tz);
  let k = (n.year - s.year) * 12 + (n.month - s.month);
  if (k < 0) k = 0;
  while (k > 0 && addMonthsClamped(start, k, tz) > now) k -= 1;
  while (addMonthsClamped(start, k + 1, tz) <= now) k += 1;
  return { start: addMonthsClamped(start, k, tz), end: addMonthsClamped(start, k + 1, tz) };
}
/** The part of a subscription the allowance depends on (dates as `Date` or ms epoch). */
export interface AllowanceSub {
  startsAt: Date | number;
  endsAt: Date | number;
  billing: 'monthly' | 'yearly';
  /** `subscriptions.pool_cases`: the yearly pool fixed when it was bought; null = no pool (the cases reset every month). */
  poolCases: number | null;
}

export interface AllowanceWindow extends Period {
  /** Cases the plan gives inside [start, end); null = unlimited. */
  limit: number | null;
  /** true = a yearly pool: ONE allowance for the whole subscription, no monthly reset. */
  pooled: boolean;
}

const ms = (v: Date | number): number => (typeof v === 'number' ? v : v.getTime());

/**
 * THE ONE PLACE that says which window of time an allowance covers and how many cases it holds. Everything that counts or limits plan
 * cases (licence, charges, the usage page, the early-renewal rule, the console) asks here, so they can never disagree.
 *
 *  - A subscription with a pool (`poolCases` set, on a limited plan): the whole subscription is one window [startsAt, endsAt) and the limit is
 *    the pool. Unused cases end with the subscription. Console "extend" moves `endsAt` (more days, never more cases).
 *  - Anything else (monthly plans, subscriptions made before pools existed, unlimited plans): the monthly anniversary window
 *    (`monthlyPeriod`) and the plan's `casesPerMonth`, read live from the plan as always.
 *
 * An unlimited plan (`casesPerMonth` null) is always unlimited, whatever `poolCases` says: making a plan unlimited in the console applies to
 * everyone on it. (A pool is only ever written for a limited plan, so this only happens when the owner later makes the plan unlimited.)
 */
export function allowanceWindow(sub: AllowanceSub, casesPerMonth: number | null, now: number): AllowanceWindow {
  const start = ms(sub.startsAt);
  if (sub.billing === 'yearly' && sub.poolCases !== null && sub.poolCases !== undefined && casesPerMonth !== null) {
    return { start, end: ms(sub.endsAt), limit: sub.poolCases, pooled: true };
  }
  const period = monthlyPeriod(start, now);
  return { start: period.start, end: period.end, limit: casesPerMonth, pooled: false };
}
