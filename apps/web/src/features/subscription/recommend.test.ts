// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { casesInLast30Days, planPricePerCase, recommendAmong, recommendTrack } from './recommend';

const MONTHLY = { price: 10_000, cases: 15 }; // 100 EGP for 15 cases
const PRICE = 1000; // 10 EGP per case on credits

describe('recommendTrack', () => {
  it('0 cases, no plan or no price gives a neutral tip', () => {
    expect(recommendTrack({ casesLast30: 0, pricePerCase: PRICE, plan: MONTHLY })).toEqual({ kind: 'neutral', recommended: null });
    expect(recommendTrack({ casesLast30: 5, pricePerCase: PRICE, plan: null }).kind).toBe('neutral');
    expect(recommendTrack({ casesLast30: 5, pricePerCase: 0, plan: MONTHLY }).kind).toBe('neutral');
    expect(recommendTrack({ casesLast30: 5, pricePerCase: PRICE, plan: { price: 0, cases: 15 } }).kind).toBe('neutral');
  });

  it('12 cases: Monthly (EGP 100) beats credits (EGP 120) and saves EGP 20', () => {
    expect(recommendTrack({ casesLast30: 12, pricePerCase: PRICE, plan: MONTHLY })).toEqual({
      kind: 'plan',
      recommended: 'plan',
      casesLast30: 12,
      creditsCost: 12_000,
      planCost: 10_000,
      saving: 2_000,
      extraCases: 0,
    });
  });

  it('4 cases: credits cost EGP 40 instead of 100', () => {
    expect(recommendTrack({ casesLast30: 4, pricePerCase: PRICE, plan: MONTHLY })).toEqual({
      kind: 'credits',
      recommended: 'credits',
      casesLast30: 4,
      creditsCost: 4_000,
      planCost: 10_000,
      saving: 6_000,
    });
  });

  it('exactly 10 cases costs the same on both: credits win the tie (no commitment) with a saving of 0', () => {
    const r = recommendTrack({ casesLast30: 10, pricePerCase: PRICE, plan: MONTHLY });
    expect(r).toMatchObject({ kind: 'credits', saving: 0 });
  });

  it('more cases than the plan has: the plan plus credits for the rest, when that is still cheaper', () => {
    // 20 cases: credits 200, plan 100 + 5 extra credits 50 = 150 -> saves 50
    expect(recommendTrack({ casesLast30: 20, pricePerCase: PRICE, plan: MONTHLY })).toMatchObject({ kind: 'plan', extraCases: 5, planCost: 15_000, creditsCost: 20_000, saving: 5_000 });
    // 15 cases is exactly what the plan includes
    expect(recommendTrack({ casesLast30: 15, pricePerCase: PRICE, plan: MONTHLY })).toMatchObject({ kind: 'plan', extraCases: 0, saving: 5_000 });
  });

  it('a plan that never pays off, however many cases, recommends credits', () => {
    const dear = { price: 50_000, cases: 15 }; // 33 EGP per case, dearer than credits
    expect(recommendTrack({ casesLast30: 30, pricePerCase: PRICE, plan: dear })).toMatchObject({ kind: 'credits', saving: 35_000 });
  });

  it('an unlimited plan covers every case', () => {
    expect(recommendTrack({ casesLast30: 40, pricePerCase: PRICE, plan: { price: 20_000, cases: null } })).toMatchObject({ kind: 'plan', extraCases: 0, saving: 20_000 });
  });

  it('ignores a fractional or negative count', () => {
    expect(recommendTrack({ casesLast30: -3, pricePerCase: PRICE, plan: MONTHLY }).kind).toBe('neutral');
    expect(recommendTrack({ casesLast30: 12.9, pricePerCase: PRICE, plan: MONTHLY })).toMatchObject({ casesLast30: 12 });
  });
});

describe('planPricePerCase', () => {
  it('is about EGP 6.7 for Monthly, and null when unlimited', () => {
    expect(planPricePerCase(MONTHLY)).toBe(667);
    expect(planPricePerCase({ price: 5000, cases: null })).toBeNull();
  });
});

describe('casesInLast30Days', () => {
  const NOW = Date.UTC(2026, 9, 2);
  const day = 24 * 60 * 60 * 1000;
  it('counts a case once when its export or its charge is inside the last 30 days', () => {
    const cases = [
      { exportedAt: NOW - 1 * day, charge: null },
      { exportedAt: NOW - 29 * day, charge: undefined },
      { exportedAt: NOW - 45 * day, charge: { cycle: 1, chargedAt: NOW - 3 * day, photoHashes: [] } }, // re-exported recently
      { exportedAt: NOW - 31 * day, charge: { cycle: 1, chargedAt: NOW - 40 * day, photoHashes: [] } },
      { exportedAt: null, charge: null }, // never exported
    ];
    expect(casesInLast30Days(cases, NOW)).toBe(3);
    expect(casesInLast30Days([], NOW)).toBe(0);
  });
});

describe('recommendAmong (credits against every plan)', () => {
  const BASIC = { code: 'basic', price: 15_000, cases: 10 }; // 150 EGP for 10 cases
  const PRO = { code: 'pro', price: 30_000, cases: 25 }; // 300 EGP for 25 cases
  const P = 2000; // 20 EGP a case

  it('nothing to compare gives a neutral tip', () => {
    expect(recommendAmong({ casesLast30: 0, pricePerCase: P, plans: [BASIC, PRO] })).toEqual({ rec: { kind: 'neutral', recommended: null }, planCode: null });
    expect(recommendAmong({ casesLast30: 9, pricePerCase: P, plans: [] }).planCode).toBeNull();
  });

  it('few cases: the wallet is cheapest, compared with the cheapest plan (7 cases is the last month the wallet wins, 8 is where Basic starts)', () => {
    expect(recommendAmong({ casesLast30: 7, pricePerCase: P, plans: [BASIC, PRO] })).toMatchObject({ planCode: 'basic', rec: { kind: 'credits', creditsCost: 14_000, planCost: 15_000, saving: 1000 } });
    expect(recommendAmong({ casesLast30: 8, pricePerCase: P, plans: [BASIC, PRO] })).toMatchObject({ planCode: 'basic', rec: { kind: 'plan', creditsCost: 16_000, planCost: 15_000 } });
  });

  it('busy months: Basic plus credits for the extra cases is cheaper than Pro until about 18 cases, then Pro', () => {
    expect(recommendAmong({ casesLast30: 12, pricePerCase: P, plans: [BASIC, PRO] })).toMatchObject({ planCode: 'basic', rec: { kind: 'plan', extraCases: 2, planCost: 19_000 } });
    expect(recommendAmong({ casesLast30: 17, pricePerCase: P, plans: [BASIC, PRO] }).planCode).toBe('basic'); // 150 + 7 x 20 = 290 < 300
    expect(recommendAmong({ casesLast30: 18, pricePerCase: P, plans: [BASIC, PRO] }).planCode).toBe('pro'); // 150 + 8 x 20 = 310 > 300
    expect(recommendAmong({ casesLast30: 25, pricePerCase: P, plans: [BASIC, PRO] })).toMatchObject({ planCode: 'pro', rec: { kind: 'plan', extraCases: 0, planCost: 30_000 } });
  });

  it('with one plan it is the same answer as recommendTrack', () => {
    expect(recommendAmong({ casesLast30: 12, pricePerCase: PRICE, plans: [{ code: 'monthly', ...MONTHLY }] }).rec).toEqual(recommendTrack({ casesLast30: 12, pricePerCase: PRICE, plan: MONTHLY }));
  });
});
