import { DEFAULT_TIME_ZONE, addCalendarDays, zoneOffsetMs } from '@casecapture/shared';
import { reportMonthStart } from './localTime.js';
import type { BillingCycle } from '@casecapture/shared';

/**
 * Pure subscription maths (no database, no clock). All money is integer piasters, all times ms since epoch.
 *
 * Business rules (owner decisions):
 * - A billing period is 30 days (monthly) or 365 days (yearly).
 * - An upgrade starts immediately. What is left of the old plan's value becomes EXTRA DAYS on the new plan:
 *     leftoverValue = pricePaid x remainingMs / totalMs
 *     extraDays     = floor(leftoverValue / (newPrice / periodDays))
 *     newEnd        = now + periodDays + extraDays
 *   Leaving a yearly POOL: what is left of the old year is worth the smaller of the time left and the cases left (see `extraDaysFor`).
 * - Anything else (renewal, same plan, cheaper plan, switching billing on the same plan) is queued to start
 *   when the current subscription (and any already-queued ones) end - EXCEPT when the dentist has already used up the
 *   current plan's cases (this month's, or a yearly pool: "early renewal", see `planCasesUsedUp`): then the renewal starts right now, the
 *   current subscription ends now, and the new one gets a full new allowance and a fresh full period. Nothing from the old
 *   period is carried over (no unused days are added). A renewal that is already paid and waiting in the queue follows the same rule: it
 *   starts the moment the current plan's cases run out (see `startQueuedNow`).
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Start (ms) of the calendar month that contains `ms` on the OWNER's calendar (Egypt, summer time included), moved by `offsetMonths` months. */
export function ownerMonthStart(ms: number, offsetMonths = 0): number {
  return reportMonthStart(ms, offsetMonths);
}

/**
 * When a plan that starts at `startsAt` and lasts `days` ends: `days` CALENDAR days later at the same clock time on Egypt's calendar (summer time included), never `days` x 24 hours.
 * A plan bought at 00:35 on 20 October for 30 days ends at 00:35 on 19 November, even though the clocks went back in between (24-hour maths would end it at 23:35 on 18 November,
 * and the date the dentist reads would be a day early).
 */
export function endAfterDays(startsAt: number, days: number): number {
  return addCalendarDays(startsAt, days, DEFAULT_TIME_ZONE);
}

export function periodDays(billing: BillingCycle): number {
  return billing === 'yearly' ? 365 : 30;
}

export interface PlanPrices {
  priceMonthly: number;
  /** null (or 0, how the database stores "none") = the plan has no yearly option. */
  priceYearly: number | null;
}

/** The yearly price as the API shows it: a positive amount, or null when the plan has no yearly option. */
export function yearlyOf(stored: number | null | undefined): number | null {
  return typeof stored === 'number' && stored > 0 ? stored : null;
}

/** The yearly price as the database stores it (the column is NOT NULL, so "none" is 0). */
export function storedYearly(price: number | null | undefined): number {
  return yearlyOf(price) ?? 0;
}

/** Is `billing` possible on this plan? Monthly always; yearly only when the plan has a yearly price. */
export function offersBilling(plan: PlanPrices, billing: BillingCycle): boolean {
  return billing === 'monthly' || yearlyOf(plan.priceYearly) !== null;
}

/** Price to pay for a cycle. Throws when the plan has no yearly price (callers check `offersBilling` first). */
export function priceFor(plan: PlanPrices, billing: BillingCycle): number {
  if (billing === 'monthly') return plan.priceMonthly;
  const yearly = yearlyOf(plan.priceYearly);
  if (yearly === null) throw new Error('yearly_not_offered');
  return yearly;
}

/** Price per month if paid this way: monthly price, or yearly price / 12. Returned x12 (per year) to stay in integers. */
export function annualisedPrice(plan: PlanPrices, billing: BillingCycle): number {
  // A yearly subscription bought earlier on a plan whose yearly price was removed compares as 12 months.
  return billing === 'yearly' ? (yearlyOf(plan.priceYearly) ?? plan.priceMonthly * 12) : plan.priceMonthly * 12;
}

export interface CurrentSubscriptionInfo extends PlanPrices {
  planId: string;
  billing: BillingCycle;
  startsAt: number;
  endsAt: number;
  pricePaid: number;
  /**
   * A yearly pool: its size and the cases still left in it. null / missing = no pool. Only used to value the unused part of a pooled year
   * when the dentist upgrades (the smaller of the time left and the cases left, see `extraDaysFor`).
   */
  pool?: { cases: number; left: number } | null;
}

export interface TargetPlanInfo extends PlanPrices {
  planId: string;
}

/**
 * Is `target` an upgrade from the current subscription? True only when it is a different plan whose
 * monthly-equivalent price is strictly higher. Same plan (even with another billing cycle) is a renewal.
 */
export function isUpgrade(current: CurrentSubscriptionInfo | null, target: TargetPlanInfo, billing: BillingCycle): boolean {
  if (!current) return false;
  if (current.planId === target.planId) return false;
  return annualisedPrice(target, billing) > annualisedPrice(current, current.billing);
}

/** Value (piasters, rounded down) of the unused part of a subscription: pricePaid x remaining / total. */
export function leftoverValue(pricePaid: number, startsAt: number, endsAt: number, now: number): number {
  const total = endsAt - startsAt;
  if (total <= 0 || pricePaid <= 0) return 0;
  const remaining = Math.min(total, Math.max(0, endsAt - now));
  return Number((BigInt(pricePaid) * BigInt(remaining)) / BigInt(total));
}

/**
 * Whole extra days the leftover value buys on the new plan:
 * floor(leftover / (newPrice / periodDays)) = floor(pricePaid x remaining x periodDays / (total x newPrice)).
 * Uses BigInt so nothing is lost to floating point.
 *
 * A pooled year (`current.pool`): what is left of it is worth the SMALLER of the time left and the cases left, so a dentist who spent
 * the whole pool in the first month does not convert eleven months of value into days. (`remaining / total` becomes `left / cases`
 * when `left / cases` is the smaller of the two.)
 */
export function extraDaysFor(
  current: Pick<CurrentSubscriptionInfo, 'pricePaid' | 'startsAt' | 'endsAt' | 'pool'>,
  newPrice: number,
  billing: BillingCycle,
  now: number,
): number {
  const total = current.endsAt - current.startsAt;
  if (total <= 0 || current.pricePaid <= 0 || newPrice <= 0) return 0;
  const remaining = Math.min(total, Math.max(0, current.endsAt - now));
  if (remaining === 0) return 0;
  let fraction = { num: BigInt(remaining), den: BigInt(total) };
  const pool = current.pool;
  if (pool && pool.cases > 0) {
    const left = Math.min(pool.cases, Math.max(0, pool.left));
    // left/cases < remaining/total  <=>  left x total < remaining x cases
    if (BigInt(left) * BigInt(total) < BigInt(remaining) * BigInt(pool.cases)) fraction = { num: BigInt(left), den: BigInt(pool.cases) };
  }
  const numerator = BigInt(current.pricePaid) * fraction.num * BigInt(periodDays(billing));
  const denominator = fraction.den * BigInt(newPrice);
  return Number(numerator / denominator);
}

/** A subscription with more than this many days still to run after its current allowance month has "more allowance coming": it is never renewed early. */
export const EARLY_RENEWAL_MAX_TAIL_DAYS = 7;

export interface PlanAllowanceInfo {
  /** Cases of the current allowance window: the plan's cases per month, or a yearly pool's size when `pooled`; null = unlimited. */
  monthlyLimit: number | null;
  /** Plan cases (not pack cases, not wallet credits) counted inside the current allowance window. */
  usedThisPeriod: number;
  /** End (ms, exclusive) of the current allowance window: the end of the allowance month, or of the subscription for a pool. */
  periodEnd: number;
  /** true = the window is a yearly pool (one allowance for the whole subscription, see `allowanceWindow`). Missing = false. */
  pooled?: boolean;
}

/**
 * COULD the current plan's own cases run out in a way that lets a renewal start now? Every condition of `planCasesUsedUp` except the
 * count itself (so the charge SQL can ask "may a queued renewal start when the cases are gone?" without having read the count):
 *  - the current subscription is billed monthly, or its allowance is a yearly pool. A yearly subscription WITHOUT a pool (bought before pools
 *    existed) still holds paid months that reset every month: starting a renewal now would throw them away, so it is always queued;
 *  - the plan has a finite, positive limit (unlimited plans can never be used up);
 *  - no meaningful allowance is still coming: after the current allowance window ends, the subscription has at most
 *    `EARLY_RENEWAL_MAX_TAIL_DAYS` days left (an upgraded plan with many extra days gets a fresh allowance anyway; a
 *    February month is shorter than 30 days, so a couple of days of tail are normal and do not count). A pool's window ends with the
 *    subscription, so a pool always passes.
 */
export function planCasesCanRunOut(current: Pick<CurrentSubscriptionInfo, 'billing' | 'endsAt'>, allowance: Pick<PlanAllowanceInfo, 'monthlyLimit' | 'periodEnd' | 'pooled'>): boolean {
  if (current.billing !== 'monthly' && !allowance.pooled) return false;
  if (allowance.monthlyLimit === null || allowance.monthlyLimit <= 0) return false;
  return current.endsAt - allowance.periodEnd <= EARLY_RENEWAL_MAX_TAIL_DAYS * DAY_MS;
}

/**
 * Has the dentist used up the cases the CURRENT plan gives (this month's cases, or the whole yearly pool), so that waiting for the
 * renewal to start would leave them with nothing? True when `planCasesCanRunOut` AND `usedThisPeriod >= monthlyLimit` for the current
 * allowance window (overage counts as used up). This ONE definition is used by the early renewal at approval and by the paid renewal that
 * waits in the queue and starts the moment the cases run out.
 * Extra-pack cases and wallet credits are deliberately NOT part of this: the dentist is renewing because the PLAN's own
 * cases ran out.
 */
export function planCasesUsedUp(current: Pick<CurrentSubscriptionInfo, 'billing' | 'endsAt'>, allowance: PlanAllowanceInfo): boolean {
  if (!planCasesCanRunOut(current, allowance)) return false;
  return allowance.usedThisPeriod >= (allowance.monthlyLimit as number);
}

export interface PlanOutcomeInput {
  now: number;
  /** The subscription in force right now, if any. */
  current: CurrentSubscriptionInfo | null;
  /** End of the last queued (scheduled) subscription; null when none are queued. */
  lastQueuedEnd: number | null;
  target: TargetPlanInfo;
  billing: BillingCycle;
  /** `planCasesUsedUp(...)` for the current subscription (false when there is none). Only matters for a renewal / same or cheaper plan. */
  currentUsedUp: boolean;
}

export interface PlanOutcome {
  isUpgrade: boolean;
  extraDays: number;
  startsAt: number;
  endsAt: number;
  /** True when the new subscription starts in the future (renewal / same or cheaper plan). */
  scheduled: boolean;
  /** True for an early renewal: the current plan's cases are used up, so this one starts now and the current subscription ends now. */
  renewedEarly: boolean;
}

/** Decide when a newly paid plan starts and ends, and how many extra days an upgrade earns. */
export function planOutcome(input: PlanOutcomeInput): PlanOutcome {
  const { now, current, lastQueuedEnd, target, billing, currentUsedUp } = input;
  const days = periodDays(billing);

  if (current && isUpgrade(current, target, billing)) {
    const extraDays = extraDaysFor(current, priceFor(target, billing), billing, now);
    return { isUpgrade: true, extraDays, startsAt: now, endsAt: endAfterDays(now, days + extraDays), scheduled: false, renewedEarly: false };
  }

  if (!current) {
    return { isUpgrade: false, extraDays: 0, startsAt: now, endsAt: endAfterDays(now, days), scheduled: false, renewedEarly: false };
  }

  // Cases used up: start right now with a full new allowance and a fresh period (queued renewals move behind it).
  if (currentUsedUp) {
    return { isUpgrade: false, extraDays: 0, startsAt: now, endsAt: endAfterDays(now, days), scheduled: false, renewedEarly: true };
  }

  const startsAt = Math.max(current.endsAt, lastQueuedEnd ?? 0, now);
  return { isUpgrade: false, extraDays: 0, startsAt, endsAt: endAfterDays(startsAt, days), scheduled: startsAt > now, renewedEarly: false };
}

/**
 * The end of a subscription that used to run from `oldStart` to `oldEnd` and now starts at `newStart`: the same number of CALENDAR days on the wall clock (so a renewal that waited
 * behind another keeps "30 days" or "365 days" however many clock changes lie between its old and new dates), plus any odd remainder, exactly as before.
 */
export function movedEnd(oldStart: number, oldEnd: number, newStart: number): number {
  const wall = (ms: number): number => ms + zoneOffsetMs(ms, DEFAULT_TIME_ZONE);
  const wallLength = wall(oldEnd) - wall(oldStart);
  const days = Math.floor(wallLength / DAY_MS);
  return endAfterDays(newStart, days) + (wallLength - days * DAY_MS);
}
