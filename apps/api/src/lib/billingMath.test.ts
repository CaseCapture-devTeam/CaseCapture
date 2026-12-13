import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  endAfterDays,
  EARLY_RENEWAL_MAX_TAIL_DAYS,
  annualisedPrice,
  extraDaysFor,
  isUpgrade,
  leftoverValue,
  periodDays,
  planCasesCanRunOut,
  planCasesUsedUp,
  planOutcome,
  priceFor,
} from './billingMath.js';

// Real prices, in piasters: Basic 300 EGP/month or 3000 EGP/year; Pro 600 EGP/month or 6000 EGP/year.
const BASIC = { planId: 'basic', priceMonthly: 30_000, priceYearly: 300_000 };
const PRO = { planId: 'pro', priceMonthly: 60_000, priceYearly: 600_000 };
const T0 = Date.UTC(2026, 0, 1);

function current(plan: typeof BASIC, billing: 'monthly' | 'yearly', startsAt = T0, pricePaid = priceFor(plan, billing)) {
  return { ...plan, billing, startsAt, endsAt: startsAt + periodDays(billing) * DAY_MS, pricePaid };
}

describe('periods and prices', () => {
  it('monthly is 30 days, yearly 365', () => {
    expect(periodDays('monthly')).toBe(30);
    expect(periodDays('yearly')).toBe(365);
  });
  it('annualises so monthly and yearly plans compare in whole piasters', () => {
    expect(annualisedPrice(BASIC, 'monthly')).toBe(360_000);
    expect(annualisedPrice(BASIC, 'yearly')).toBe(300_000);
    expect(annualisedPrice(PRO, 'yearly')).toBe(600_000);
  });
});

describe('leftoverValue', () => {
  it('Basic monthly (300 EGP) with 20 of 30 days left is worth 200 EGP', () => {
    const c = current(BASIC, 'monthly');
    expect(leftoverValue(c.pricePaid, c.startsAt, c.endsAt, T0 + 10 * DAY_MS)).toBe(20_000);
  });
  it('is the full price before the start and 0 after the end', () => {
    const c = current(BASIC, 'monthly');
    expect(leftoverValue(c.pricePaid, c.startsAt, c.endsAt, T0 - DAY_MS)).toBe(30_000);
    expect(leftoverValue(c.pricePaid, c.startsAt, c.endsAt, c.endsAt + DAY_MS)).toBe(0);
  });
  it('a free (0 paid) subscription has no leftover', () => {
    expect(leftoverValue(0, T0, T0 + 30 * DAY_MS, T0)).toBe(0);
  });
});

describe('extraDaysFor (the owner example)', () => {
  it('Basic monthly paid 300 EGP on day 0, upgrade to Pro monthly on day 10: 200 EGP leftover / 20 EGP a day = 10 extra days', () => {
    const c = current(BASIC, 'monthly');
    expect(extraDaysFor(c, PRO.priceMonthly, 'monthly', T0 + 10 * DAY_MS)).toBe(10);
  });
  it('Basic monthly, day 10, upgrade to Pro YEARLY: 200 EGP / (6000/365 = 16.44 EGP a day) = 12 extra days', () => {
    const c = current(BASIC, 'monthly');
    expect(extraDaysFor(c, PRO.priceYearly, 'yearly', T0 + 10 * DAY_MS)).toBe(12);
  });
  it('Basic yearly (3000 EGP), day 100, upgrade to Pro yearly (6000 EGP): 265/365 of 3000 EGP buys 132 days', () => {
    const c = current(BASIC, 'yearly');
    expect(extraDaysFor(c, PRO.priceYearly, 'yearly', T0 + 100 * DAY_MS)).toBe(132);
  });
  it('rounds down to whole days', () => {
    const c = current(BASIC, 'monthly');
    // 29 days left => 29,000 piasters => 14.5 Pro days => 14
    expect(extraDaysFor(c, PRO.priceMonthly, 'monthly', T0 + DAY_MS)).toBe(14);
  });
  it('gives nothing when the old plan has expired, was free, or the new plan is free', () => {
    const c = current(BASIC, 'monthly');
    expect(extraDaysFor(c, PRO.priceMonthly, 'monthly', c.endsAt)).toBe(0);
    expect(extraDaysFor({ ...c, pricePaid: 0 }, PRO.priceMonthly, 'monthly', T0)).toBe(0);
    expect(extraDaysFor(c, 0, 'monthly', T0)).toBe(0);
  });
  it('stays exact with large numbers (no floating-point drift)', () => {
    const c = { pricePaid: 999_999_999, startsAt: T0, endsAt: T0 + 365 * DAY_MS };
    // 364/365 of 999,999,999 piasters on a 1,000,000,000-piaster yearly plan (2,739,726 a day) => 363 days.
    expect(extraDaysFor(c, 1_000_000_000, 'yearly', T0 + DAY_MS)).toBe(363);
  });
  it('an old subscription that already included extra days is valued over its full length', () => {
    // Paid 600 EGP for 30 + 10 extra = 40 days; 20 days left => half the value = 300 EGP => 15 days at 20 EGP a day.
    const c = { pricePaid: 60_000, startsAt: T0, endsAt: T0 + 40 * DAY_MS };
    expect(extraDaysFor(c, 60_000, 'monthly', T0 + 20 * DAY_MS)).toBe(15);
  });
});

describe('isUpgrade', () => {
  it('nothing to upgrade from during the trial', () => {
    expect(isUpgrade(null, PRO, 'monthly')).toBe(false);
  });
  it('Basic to Pro is an upgrade for every billing combination', () => {
    expect(isUpgrade(current(BASIC, 'monthly'), PRO, 'monthly')).toBe(true);
    expect(isUpgrade(current(BASIC, 'monthly'), PRO, 'yearly')).toBe(true); // 6000/12 = 500 > 300
    expect(isUpgrade(current(BASIC, 'yearly'), PRO, 'monthly')).toBe(true); // 600 > 250
    expect(isUpgrade(current(BASIC, 'yearly'), PRO, 'yearly')).toBe(true);
  });
  it('a downgrade is not an upgrade', () => {
    expect(isUpgrade(current(PRO, 'monthly'), BASIC, 'monthly')).toBe(false);
    expect(isUpgrade(current(PRO, 'yearly'), BASIC, 'monthly')).toBe(false); // 500 vs 300
    expect(isUpgrade(current(PRO, 'monthly'), BASIC, 'yearly')).toBe(false);
  });
  it('an equal monthly-equivalent price is not an upgrade', () => {
    const other = { planId: 'other', priceMonthly: 25_000, priceYearly: 300_000 };
    expect(isUpgrade(current(BASIC, 'yearly'), other, 'monthly')).toBe(false); // 250 vs 250
  });
  it('switching billing on the same plan is a renewal, never an upgrade', () => {
    expect(isUpgrade(current(BASIC, 'yearly'), BASIC, 'monthly')).toBe(false);
    expect(isUpgrade(current(BASIC, 'monthly'), BASIC, 'yearly')).toBe(false);
    expect(isUpgrade(current(PRO, 'yearly'), PRO, 'monthly')).toBe(false);
  });
});

describe('planOutcome', () => {
  it('no current subscription: starts now, ends after one period', () => {
    const o = planOutcome({ now: T0, current: null, lastQueuedEnd: null, target: BASIC, billing: 'yearly', currentUsedUp: false });
    expect(o).toEqual({ isUpgrade: false, extraDays: 0, startsAt: T0, endsAt: T0 + 365 * DAY_MS, scheduled: false, renewedEarly: false });
  });

  it('upgrade on day 10: starts now, ends now + 30 + 10 extra days', () => {
    const now = T0 + 10 * DAY_MS;
    const o = planOutcome({ now, current: current(BASIC, 'monthly'), lastQueuedEnd: null, target: PRO, billing: 'monthly', currentUsedUp: false });
    expect(o.isUpgrade).toBe(true);
    expect(o.extraDays).toBe(10);
    expect(o.startsAt).toBe(now);
    expect(o.endsAt).toBe(now + 40 * DAY_MS);
    expect(o.scheduled).toBe(false);
  });

  it('yearly to yearly upgrade adds 365 days plus the converted days', () => {
    const now = T0 + 100 * DAY_MS;
    const o = planOutcome({ now, current: current(BASIC, 'yearly'), lastQueuedEnd: null, target: PRO, billing: 'yearly', currentUsedUp: false });
    expect(o.isUpgrade).toBe(true);
    expect(o.extraDays).toBe(132);
    expect(o.endsAt).toBe(endAfterDays(now, 365 + 132)); // 497 calendar days on the same clock time, not 497 x 24 h (a clock change lies in between)
  });

  it('a downgrade is queued after the current subscription instead of starting now', () => {
    const now = T0 + 10 * DAY_MS;
    const cur = current(PRO, 'monthly');
    const o = planOutcome({ now, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: false });
    expect(o.isUpgrade).toBe(false);
    expect(o.extraDays).toBe(0);
    expect(o.scheduled).toBe(true);
    expect(o.startsAt).toBe(cur.endsAt);
    expect(o.endsAt).toBe(cur.endsAt + 30 * DAY_MS);
  });

  it('a renewal of the same plan is queued', () => {
    const cur = current(BASIC, 'monthly');
    const o = planOutcome({ now: T0 + 5 * DAY_MS, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: false });
    expect(o).toMatchObject({ isUpgrade: false, scheduled: true, startsAt: cur.endsAt, endsAt: cur.endsAt + 30 * DAY_MS });
  });

  it('renewals chain after already-queued ones', () => {
    const cur = current(BASIC, 'monthly');
    const queuedEnd = cur.endsAt + 30 * DAY_MS;
    const o = planOutcome({ now: T0 + 5 * DAY_MS, current: cur, lastQueuedEnd: queuedEnd, target: BASIC, billing: 'yearly', currentUsedUp: false });
    expect(o.startsAt).toBe(queuedEnd);
    expect(o.endsAt).toBe(queuedEnd + 365 * DAY_MS);
    expect(o.scheduled).toBe(true);
  });

  it('a stale current subscription (already ended) never pushes the start into the past', () => {
    const cur = current(BASIC, 'monthly');
    const now = cur.endsAt + 3 * DAY_MS;
    const o = planOutcome({ now, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: false });
    expect(o.startsAt).toBe(now);
    expect(o.scheduled).toBe(false);
  });
});

describe('planCasesUsedUp (when a renewal may start right away)', () => {
  const monthly = current(BASIC, 'monthly');
  const periodEnd = monthly.endsAt; // a normal 30-day month: the allowance month and the subscription end together
  const used = (usedThisPeriod: number, over: Partial<{ monthlyLimit: number | null; periodEnd: number }> = {}) => ({ monthlyLimit: 15, usedThisPeriod, periodEnd, ...over });

  it('all 15 of 15 cases used on a monthly plan: used up', () => {
    expect(planCasesUsedUp(monthly, used(15))).toBe(true);
  });
  it('cases left: not used up', () => {
    expect(planCasesUsedUp(monthly, used(14))).toBe(false);
    expect(planCasesUsedUp(monthly, used(0))).toBe(false);
  });
  it('more than the limit (overage) still counts as used up', () => {
    expect(planCasesUsedUp(monthly, used(17))).toBe(true);
  });
  it('an unlimited plan can never be used up', () => {
    expect(planCasesUsedUp(monthly, used(500, { monthlyLimit: null }))).toBe(false);
  });
  it('a yearly subscription WITHOUT a pool (bought before pools existed) is never renewed early (it still holds paid months)', () => {
    const yearly = current(BASIC, 'yearly');
    expect(planCasesUsedUp(yearly, { monthlyLimit: 15, usedThisPeriod: 15, periodEnd: yearly.startsAt + 30 * DAY_MS })).toBe(false);
    // not even in its last month
    expect(planCasesUsedUp(yearly, { monthlyLimit: 15, usedThisPeriod: 15, periodEnd: yearly.endsAt })).toBe(false);
    // an explicit "not pooled" is the same as the old shape
    expect(planCasesUsedUp(yearly, { monthlyLimit: 15, usedThisPeriod: 15, periodEnd: yearly.endsAt, pooled: false })).toBe(false);
  });
  it('a yearly POOL used up (all 180 of 180) is used up, at any time of the year: its window ends with the subscription', () => {
    const yearly = current(BASIC, 'yearly');
    const pool = (usedThisPeriod: number, over: Partial<{ monthlyLimit: number | null; periodEnd: number }> = {}) => ({ monthlyLimit: 180, usedThisPeriod, periodEnd: yearly.endsAt, pooled: true, ...over });
    expect(planCasesUsedUp(yearly, pool(180))).toBe(true);
    expect(planCasesUsedUp(yearly, pool(200))).toBe(true); // overage counts as used up
    expect(planCasesUsedUp(yearly, pool(179))).toBe(false);
    expect(planCasesUsedUp(yearly, pool(0))).toBe(false);
    expect(planCasesUsedUp(yearly, pool(500, { monthlyLimit: null }))).toBe(false); // an unlimited plan can never be used up
  });
  it('a pool with a long tail beyond its window is protected like a monthly plan with extra days (cannot normally happen: the window ends with the subscription)', () => {
    const yearly = current(BASIC, 'yearly');
    expect(planCasesUsedUp(yearly, { monthlyLimit: 180, usedThisPeriod: 180, periodEnd: yearly.endsAt - 10 * DAY_MS, pooled: true })).toBe(false);
  });
  it('planCasesCanRunOut is every condition except the count (what the charge asks before it has read any count)', () => {
    const monthly = current(BASIC, 'monthly');
    const yearly = current(BASIC, 'yearly');
    expect(planCasesCanRunOut(monthly, { monthlyLimit: 15, periodEnd: monthly.endsAt })).toBe(true);
    expect(planCasesCanRunOut(yearly, { monthlyLimit: 180, periodEnd: yearly.endsAt, pooled: true })).toBe(true);
    expect(planCasesCanRunOut(yearly, { monthlyLimit: 15, periodEnd: yearly.startsAt + 30 * DAY_MS })).toBe(false); // grandfathered yearly
    expect(planCasesCanRunOut(monthly, { monthlyLimit: null, periodEnd: monthly.endsAt })).toBe(false); // unlimited
    expect(planCasesCanRunOut(monthly, { monthlyLimit: 15, periodEnd: monthly.endsAt - 10 * DAY_MS })).toBe(false); // long tail of extra days
  });
  it('a short February month (a couple of days of tail) still counts; a long tail of extra days does not', () => {
    expect(planCasesUsedUp(monthly, used(15, { periodEnd: monthly.endsAt - 2 * DAY_MS }))).toBe(true);
    expect(planCasesUsedUp(monthly, used(15, { periodEnd: monthly.endsAt - EARLY_RENEWAL_MAX_TAIL_DAYS * DAY_MS }))).toBe(true);
    // an upgraded plan with 10 extra days: a fresh allowance is coming at the end of the month anyway
    expect(planCasesUsedUp(monthly, used(15, { periodEnd: monthly.endsAt - 10 * DAY_MS }))).toBe(false);
  });
});

describe('planOutcome: early renewal when the current plan cases are used up', () => {
  const cur = current(BASIC, 'monthly');
  const day10 = T0 + 10 * DAY_MS;

  it('same plan, cases used up: starts NOW with a fresh 30 days; nothing from the old period is added', () => {
    const o = planOutcome({ now: day10, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: true });
    expect(o).toEqual({ isUpgrade: false, extraDays: 0, startsAt: day10, endsAt: day10 + 30 * DAY_MS, scheduled: false, renewedEarly: true });
  });
  it('switching to yearly on the same plan, cases used up: starts now for 365 days', () => {
    const o = planOutcome({ now: day10, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'yearly', currentUsedUp: true });
    expect(o).toMatchObject({ isUpgrade: false, scheduled: false, renewedEarly: true, startsAt: day10, endsAt: day10 + 365 * DAY_MS });
  });
  it('same plan, cases left: still queued behind the current subscription', () => {
    const o = planOutcome({ now: day10, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: false });
    expect(o).toEqual({ isUpgrade: false, extraDays: 0, startsAt: cur.endsAt, endsAt: cur.endsAt + 30 * DAY_MS, scheduled: true, renewedEarly: false });
  });
  it('a cheaper plan with the cases used up also starts now', () => {
    const pro = current(PRO, 'monthly');
    const o = planOutcome({ now: day10, current: pro, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: true });
    expect(o).toMatchObject({ isUpgrade: false, scheduled: false, renewedEarly: true, startsAt: day10 });
  });
  it('queued renewals do not hold back an early renewal (they are moved behind it by the caller)', () => {
    const o = planOutcome({ now: day10, current: cur, lastQueuedEnd: cur.endsAt + 30 * DAY_MS, target: BASIC, billing: 'monthly', currentUsedUp: true });
    expect(o).toMatchObject({ scheduled: false, renewedEarly: true, startsAt: day10, endsAt: day10 + 30 * DAY_MS });
  });
  it('an upgrade keeps its own rule (extra days from the leftover) even when the cases are used up', () => {
    const o = planOutcome({ now: day10, current: cur, lastQueuedEnd: null, target: PRO, billing: 'monthly', currentUsedUp: true });
    expect(o).toMatchObject({ isUpgrade: true, extraDays: 10, startsAt: day10, endsAt: day10 + 40 * DAY_MS, renewedEarly: false });
  });
  it('no current subscription: used-up is meaningless, a first plan starts now as before', () => {
    const o = planOutcome({ now: day10, current: null, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: true });
    expect(o).toMatchObject({ scheduled: false, renewedEarly: false, startsAt: day10 });
  });
  it('a yearly pool used up: a renewal (year or month) starts now, the old year ends then, nothing from it is carried over', () => {
    const pooledYear = current(BASIC, 'yearly');
    const year = planOutcome({ now: day10, current: pooledYear, lastQueuedEnd: null, target: BASIC, billing: 'yearly', currentUsedUp: true });
    expect(year).toEqual({ isUpgrade: false, extraDays: 0, startsAt: day10, endsAt: day10 + 365 * DAY_MS, scheduled: false, renewedEarly: true });
    const month = planOutcome({ now: day10, current: pooledYear, lastQueuedEnd: null, target: BASIC, billing: 'monthly', currentUsedUp: true });
    expect(month).toEqual({ isUpgrade: false, extraDays: 0, startsAt: day10, endsAt: day10 + 30 * DAY_MS, scheduled: false, renewedEarly: true });
  });
  it('a yearly pool with cases left: the renewal waits for the end of the year', () => {
    const pooledYear = current(BASIC, 'yearly');
    const o = planOutcome({ now: day10, current: pooledYear, lastQueuedEnd: null, target: BASIC, billing: 'yearly', currentUsedUp: false });
    expect(o).toMatchObject({ scheduled: true, renewedEarly: false, startsAt: pooledYear.endsAt });
  });
});

describe('upgrading out of a yearly pool: the old year is worth the smaller of the time left and the cases left', () => {
  const year = current(BASIC, 'yearly'); // 3000 EGP for 365 days
  const day100 = T0 + 100 * DAY_MS; // 265 of 365 days left (72.6%)

  it('without a pool it is the time left, as before', () => {
    expect(extraDaysFor(year, PRO.priceYearly, 'yearly', day100)).toBe(132);
    expect(extraDaysFor({ ...year, pool: null }, PRO.priceYearly, 'yearly', day100)).toBe(132);
  });
  it('plenty of cases left (more than the time left): the time left decides, same as without a pool', () => {
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: 170 } }, PRO.priceYearly, 'yearly', day100)).toBe(132);
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: 180 } }, PRO.priceYearly, 'yearly', day100)).toBe(132);
  });
  it('few cases left (fewer than the time left): the cases left decide', () => {
    // 90 of 180 cases left = half the year's value: 1500 EGP / (6000/365 = 16.44 EGP a day) = 91 days
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: 90 } }, PRO.priceYearly, 'yearly', day100)).toBe(91);
  });
  it('the whole pool spent in the first month converts nothing, however much time is left', () => {
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: 0 } }, PRO.priceYearly, 'yearly', T0 + 30 * DAY_MS)).toBe(0);
    const o = planOutcome({ now: T0 + 30 * DAY_MS, current: { ...year, pool: { cases: 180, left: 0 } }, lastQueuedEnd: null, target: PRO, billing: 'monthly', currentUsedUp: true });
    expect(o).toMatchObject({ isUpgrade: true, extraDays: 0, scheduled: false, endsAt: T0 + 30 * DAY_MS + 30 * DAY_MS });
  });
  it('never more than the whole year\'s value, and a negative or oversized "left" is clamped', () => {
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: 999 } }, PRO.priceYearly, 'yearly', day100)).toBe(132);
    expect(extraDaysFor({ ...year, pool: { cases: 180, left: -5 } }, PRO.priceYearly, 'yearly', day100)).toBe(0);
    expect(extraDaysFor({ ...year, pool: { cases: 0, left: 0 } }, PRO.priceYearly, 'yearly', day100)).toBe(132); // a pool of 0 is ignored
  });
});
