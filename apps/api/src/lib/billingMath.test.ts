import { describe, expect, it } from 'vitest';
import { DAY_MS, annualisedPrice, extraDaysFor, isUpgrade, leftoverValue, periodDays, planOutcome, priceFor } from './billingMath.js';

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
    const o = planOutcome({ now: T0, current: null, lastQueuedEnd: null, target: BASIC, billing: 'yearly' });
    expect(o).toEqual({ isUpgrade: false, extraDays: 0, startsAt: T0, endsAt: T0 + 365 * DAY_MS, scheduled: false });
  });

  it('upgrade on day 10: starts now, ends now + 30 + 10 extra days', () => {
    const now = T0 + 10 * DAY_MS;
    const o = planOutcome({ now, current: current(BASIC, 'monthly'), lastQueuedEnd: null, target: PRO, billing: 'monthly' });
    expect(o.isUpgrade).toBe(true);
    expect(o.extraDays).toBe(10);
    expect(o.startsAt).toBe(now);
    expect(o.endsAt).toBe(now + 40 * DAY_MS);
    expect(o.scheduled).toBe(false);
  });

  it('yearly to yearly upgrade adds 365 days plus the converted days', () => {
    const now = T0 + 100 * DAY_MS;
    const o = planOutcome({ now, current: current(BASIC, 'yearly'), lastQueuedEnd: null, target: PRO, billing: 'yearly' });
    expect(o.isUpgrade).toBe(true);
    expect(o.extraDays).toBe(132);
    expect(o.endsAt).toBe(now + (365 + 132) * DAY_MS);
  });

  it('a downgrade is queued after the current subscription instead of starting now', () => {
    const now = T0 + 10 * DAY_MS;
    const cur = current(PRO, 'monthly');
    const o = planOutcome({ now, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly' });
    expect(o.isUpgrade).toBe(false);
    expect(o.extraDays).toBe(0);
    expect(o.scheduled).toBe(true);
    expect(o.startsAt).toBe(cur.endsAt);
    expect(o.endsAt).toBe(cur.endsAt + 30 * DAY_MS);
  });

  it('a renewal of the same plan is queued', () => {
    const cur = current(BASIC, 'monthly');
    const o = planOutcome({ now: T0 + 5 * DAY_MS, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly' });
    expect(o).toMatchObject({ isUpgrade: false, scheduled: true, startsAt: cur.endsAt, endsAt: cur.endsAt + 30 * DAY_MS });
  });

  it('renewals chain after already-queued ones', () => {
    const cur = current(BASIC, 'monthly');
    const queuedEnd = cur.endsAt + 30 * DAY_MS;
    const o = planOutcome({ now: T0 + 5 * DAY_MS, current: cur, lastQueuedEnd: queuedEnd, target: BASIC, billing: 'yearly' });
    expect(o.startsAt).toBe(queuedEnd);
    expect(o.endsAt).toBe(queuedEnd + 365 * DAY_MS);
    expect(o.scheduled).toBe(true);
  });

  it('a stale current subscription (already ended) never pushes the start into the past', () => {
    const cur = current(BASIC, 'monthly');
    const now = cur.endsAt + 3 * DAY_MS;
    const o = planOutcome({ now, current: cur, lastQueuedEnd: null, target: BASIC, billing: 'monthly' });
    expect(o.startsAt).toBe(now);
    expect(o.scheduled).toBe(false);
  });
});
