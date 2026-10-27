import { describe, expect, it } from 'vitest';
import { localDay, wallToUtc } from '@casecapture/shared';
import { allowanceWindow, monthlyPeriod } from './period.js';

// Windows are counted on Egypt's calendar (summer time included): `utc` is the wall clock of Cairo (despite its old name) and `iso` the Cairo date.
const utc = (y: number, m: number, d: number, h = 0) => wallToUtc(y, m, d, h, 0, 0, 0, 'Africa/Cairo');
const iso = (ms: number) => localDay(ms, 'Africa/Cairo');

describe('allowanceWindow: the one place that says which window an allowance covers', () => {
  const start = utc(2026, 3, 10);
  const end = utc(2027, 3, 10); // a yearly subscription
  const yearly = { startsAt: start, endsAt: end, billing: 'yearly' as const, poolCases: 180 };

  it('a yearly pool is ONE window for the whole subscription, whatever the date: no monthly reset', () => {
    for (const now of [start, utc(2026, 4, 10), utc(2026, 9, 1), utc(2027, 3, 9, 23)]) {
      expect(allowanceWindow(yearly, 15, now)).toEqual({ start, end, limit: 180, pooled: true });
    }
  });

  it('the pool is the subscription\'s own number, not the plan\'s: a plan edit never changes it', () => {
    expect(allowanceWindow(yearly, 15, utc(2026, 6, 1)).limit).toBe(180);
    expect(allowanceWindow(yearly, 40, utc(2026, 6, 1)).limit).toBe(180);
  });

  it('a subscription without a pool (monthly, or a yearly one bought before pools) keeps the monthly window and the plan\'s cases per month', () => {
    const grandfathered = { startsAt: start, endsAt: end, billing: 'yearly' as const, poolCases: null };
    const w = allowanceWindow(grandfathered, 15, utc(2026, 6, 15));
    expect({ start: iso(w.start), end: iso(w.end), limit: w.limit, pooled: w.pooled }).toEqual({ start: '2026-06-10', end: '2026-07-10', limit: 15, pooled: false });
    // read live from the plan, as always
    expect(allowanceWindow(grandfathered, 20, utc(2026, 6, 15)).limit).toBe(20);
    const monthly = { startsAt: start, endsAt: utc(2026, 4, 9), billing: 'monthly' as const, poolCases: null };
    expect(allowanceWindow(monthly, 15, utc(2026, 3, 20))).toEqual({ ...monthlyPeriod(start, utc(2026, 3, 20)), limit: 15, pooled: false });
  });

  it('an unlimited plan stays unlimited (null) and monthly-windowed, even if the row carries a pool', () => {
    expect(allowanceWindow({ startsAt: start, endsAt: end, billing: 'yearly' as const, poolCases: null }, null, utc(2026, 5, 1))).toMatchObject({ limit: null, pooled: false });
    expect(allowanceWindow(yearly, null, utc(2026, 5, 1))).toMatchObject({ limit: null, pooled: false });
  });

  it('takes dates as Date or ms epoch, and follows an extended end (extending adds days, never cases)', () => {
    const asDates = { startsAt: new Date(start), endsAt: new Date(end), billing: 'yearly' as const, poolCases: 180 };
    expect(allowanceWindow(asDates, 15, utc(2026, 8, 1))).toEqual({ start, end, limit: 180, pooled: true });
    const extended = allowanceWindow({ ...asDates, endsAt: new Date(end + 30 * 86_400_000) }, 15, utc(2026, 8, 1));
    expect(extended).toEqual({ start, end: end + 30 * 86_400_000, limit: 180, pooled: true });
  });

  it('a pool of zero is still a pool (it is not "no pool")', () => {
    expect(allowanceWindow({ startsAt: start, endsAt: end, billing: 'yearly' as const, poolCases: 0 }, 15, utc(2026, 8, 1))).toMatchObject({ limit: 0, pooled: true });
  });

  it('a monthly subscription never uses a pool, even if the row carries one', () => {
    const monthlyWithPool = { startsAt: start, endsAt: end, billing: 'monthly' as const, poolCases: 180 };
    expect(allowanceWindow(monthlyWithPool, 15, utc(2026, 6, 15))).toMatchObject({ pooled: false, limit: 15 });
  });
});

describe('monthlyPeriod', () => {
  it('returns the first window right at the start', () => {
    const p = monthlyPeriod(utc(2026, 3, 10), utc(2026, 3, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-03-10', '2026-04-10']);
  });

  it('renews on each monthly anniversary (end is exclusive)', () => {
    const start = utc(2026, 3, 10);
    expect(iso(monthlyPeriod(start, utc(2026, 4, 9, 23)).start)).toBe('2026-03-10');
    const p = monthlyPeriod(start, utc(2026, 4, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-04-10', '2026-05-10']);
  });

  it('clamps month-end starts: Jan 31 -> Feb 28 -> Mar 31', () => {
    const start = utc(2026, 1, 31);
    let p = monthlyPeriod(start, utc(2026, 2, 15));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-01-31', '2026-02-28']);
    p = monthlyPeriod(start, utc(2026, 2, 28));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-02-28', '2026-03-31']);
    p = monthlyPeriod(start, utc(2026, 3, 30));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-02-28', '2026-03-31']);
    p = monthlyPeriod(start, utc(2026, 3, 31));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-03-31', '2026-04-30']);
  });

  it('handles leap years (Jan 31 2028 -> Feb 29)', () => {
    const p = monthlyPeriod(utc(2028, 1, 31), utc(2028, 2, 10));
    expect([iso(p.start), iso(p.end)]).toEqual(['2028-01-31', '2028-02-29']);
  });

  it('crosses year boundaries and long spans', () => {
    const start = utc(2026, 11, 30);
    const p = monthlyPeriod(start, utc(2027, 1, 5));
    expect([iso(p.start), iso(p.end)]).toEqual(['2026-12-30', '2027-01-30']);
    const q = monthlyPeriod(start, utc(2028, 6, 1));
    expect([iso(q.start), iso(q.end)]).toEqual(['2028-05-30', '2028-06-30']);
  });

  it('returns the first window when now is before start', () => {
    const p = monthlyPeriod(utc(2026, 3, 10), utc(2026, 1, 1));
    expect(iso(p.start)).toBe('2026-03-10');
  });
});
