// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cheapestAt, costSeries, costsAt, crossovers, estimateIncome, ladder, monthlyCost, monthlyWays, waysOf, yearlyWays, type PriceBook, type Way } from './pricingMath';

/** The Egypt price list: wallet 20 EGP, +50 EGP on a 500 EGP recharge, Basic 150 / 10 cases (yearly 1,500), Pro 300 / 25 cases (yearly 3,000). */
const BOOK: PriceBook = {
  pricePerCase: 2000,
  tiers: [{ pay: 50_000, bonus: 5000 }],
  plans: [
    { code: 'basic', name: { en: 'Basic', ar: 'أساسي' }, priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, yearlyBonusCases: 0 },
    { code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, yearlyBonusCases: 0, badge: 'popular' },
  ],
};
const way = (id: string): Way => waysOf(BOOK).find((w) => w.id === id)!;

describe('what a month costs on each way', () => {
  it('the wallet is the price of a case times the cases', () => {
    expect(monthlyCost(BOOK, way('wallet'), 12)).toBe(24_000);
    expect(monthlyCost(BOOK, way('wallet'), 0)).toBe(0);
  });

  it('a plan costs its price up to its cases, then the wallet price for each extra case', () => {
    expect(monthlyCost(BOOK, way('basic'), 4)).toBe(15_000);
    expect(monthlyCost(BOOK, way('basic'), 10)).toBe(15_000);
    expect(monthlyCost(BOOK, way('basic'), 12)).toBe(19_000); // 150 + 2 x 20
    expect(monthlyCost(BOOK, way('pro'), 25)).toBe(30_000);
    expect(monthlyCost(BOOK, way('pro'), 40)).toBe(60_000); // 300 + 15 x 20
  });

  it('a plan with no limit never has extras', () => {
    const book: PriceBook = { ...BOOK, plans: [{ code: 'max', name: { en: 'Max', ar: 'ماكس' }, priceMonthly: 50_000, priceYearly: null, casesPerMonth: null, yearlyBonusCases: 0 }] };
    expect(monthlyCost(book, waysOf(book)[1]!, 500)).toBe(50_000);
  });

  it('yearly is shown as a month of the year: the price over 12, with the pool over 12 as the monthly allowance', () => {
    expect(monthlyCost(BOOK, way('basic:year'), 5)).toBe(12_500);
    expect(monthlyCost(BOOK, way('basic:year'), 10)).toBe(12_500);
    expect(monthlyCost(BOOK, way('basic:year'), 12)).toBe(12_500 + 2 * 2000);
    expect(monthlyCost(BOOK, way('pro:year'), 25)).toBe(25_000);
    // a yearly bonus widens the allowance: 120 + 24 = 144 cases a year = 12 a month
    const bonus: PriceBook = { ...BOOK, plans: [{ ...BOOK.plans[0]!, yearlyBonusCases: 24 }] };
    expect(monthlyCost(bonus, waysOf(bonus).find((w) => w.id === 'basic:year')!, 12)).toBe(12_500);
  });

  it('ways: the wallet, each plan, and each plan with a yearly price', () => {
    expect(waysOf(BOOK).map((w) => w.id)).toEqual(['wallet', 'basic', 'pro', 'basic:year', 'pro:year']);
    expect(monthlyWays(BOOK).map((w) => w.id)).toEqual(['wallet', 'basic', 'pro']);
    expect(yearlyWays(BOOK).map((w) => w.id)).toEqual(['basic:year', 'pro:year']);
    const noYear: PriceBook = { ...BOOK, plans: BOOK.plans.map((p) => ({ ...p, priceYearly: null })) };
    expect(waysOf(noYear).map((w) => w.id)).toEqual(['wallet', 'basic', 'pro']);
  });
});

describe('which is cheapest', () => {
  it('12 cases: Basic 190, the wallet 240, Pro 300', () => {
    const rows = costsAt(BOOK, 12, monthlyWays(BOOK));
    expect(rows.map((r) => [r.way.id, r.cost])).toEqual([['basic', 19_000], ['wallet', 24_000], ['pro', 30_000]]);
    expect(cheapestAt(BOOK, 12).way.id).toBe('basic');
  });

  it('a tie goes to the wallet (no commitment)', () => {
    const book: PriceBook = { ...BOOK, pricePerCase: 1500 }; // 10 cases = 150 EGP = Basic
    expect(cheapestAt(book, 10).way.id).toBe('wallet');
  });

  it('with the yearly ways included, a yearly month can be the cheapest', () => {
    expect(cheapestAt(BOOK, 10, waysOf(BOOK)).way.id).toBe('basic:year');
  });

  it('crossovers: the wallet to 7 cases, Basic from 8, Pro from 18', () => {
    const c = crossovers(BOOK);
    expect(c.map((x) => [x.at, x.from.id, x.to.id])).toEqual([
      [8, 'wallet', 'basic'],
      [18, 'basic', 'pro'],
    ]);
    expect(c[0]!.cost).toBe(15_000);
    expect(c[1]!.cost).toBe(30_000);
    expect(cheapestAt(BOOK, 7).way.id).toBe('wallet');
    expect(cheapestAt(BOOK, 17).way.id).toBe('basic');
  });

  it('crossovers with the yearly ways too: the wallet, then yearly Basic, then yearly Pro', () => {
    const c = crossovers(BOOK, 40, waysOf(BOOK));
    expect(c[0]).toMatchObject({ at: 7, to: { id: 'basic:year' } });
    expect(c.at(-1)!.to.id).toBe('pro:year');
  });

  it('no plans: the wallet is always the cheapest and there is no crossover', () => {
    const book: PriceBook = { ...BOOK, plans: [] };
    expect(crossovers(book)).toEqual([]);
    expect(cheapestAt(book, 30).way.id).toBe('wallet');
  });

  it('the chart series has a point for 0..40 cases and every way on it', () => {
    const s = costSeries(BOOK);
    expect(s).toHaveLength(41);
    expect(s[0]!.costs).toMatchObject({ wallet: 0, basic: 15_000, pro: 30_000 });
    expect(Object.keys(s[12]!.costs)).toEqual(['wallet', 'basic', 'pro', 'basic:year', 'pro:year']);
    expect(s[12]!.costs.basic).toBe(19_000);
  });
});

describe('price per case ladder', () => {
  it('wallet 20, the 500 EGP recharge 18.5, Basic 15, Basic yearly 12.5, Pro 12, Pro yearly 10', () => {
    expect(ladder(BOOK).map((s) => [s.id, Math.round(s.perCase)])).toEqual([
      ['wallet', 2000],
      ['topup', 1852],
      ['basic', 1500],
      ['basic:year', 1250],
      ['pro', 1200],
      ['pro:year', 1000],
    ]);
    const top = ladder(BOOK).find((s) => s.id === 'topup')!;
    expect(top).toMatchObject({ pay: 50_000, cases: 27 });
  });

  it('no bonus tier means no recharge step; an unlimited plan has no price per case', () => {
    const book: PriceBook = { ...BOOK, tiers: [], plans: [{ code: 'max', name: { en: 'Max', ar: 'ماكس' }, priceMonthly: 50_000, priceYearly: 500_000, casesPerMonth: null, yearlyBonusCases: 0 }] };
    expect(ladder(book).map((s) => s.id)).toEqual(['wallet']);
  });
});

describe('income estimate', () => {
  it('plans at their price and wallet dentists at cases x price, against the 100 paying dentists target', () => {
    const r = estimateIncome(BOOK, { onPlan: { basic: 30, pro: 20 }, walletDentists: 10, walletCases: 5 }, 100);
    expect(r.fromPlans).toBe(30 * 15_000 + 20 * 30_000);
    expect(r.fromWallet).toBe(10 * 5 * 2000);
    expect(r.income).toBe(r.fromPlans + r.fromWallet);
    expect(r.paying).toBe(60);
    expect(r.shareOfTarget).toBe(0.6);
  });

  it('ignores negatives, fractions and nonsense', () => {
    const r = estimateIncome(BOOK, { onPlan: { basic: -4, pro: 2.9, gone: 5 }, walletDentists: Number.NaN, walletCases: 3 }, 100);
    expect(r).toMatchObject({ income: 60_000, paying: 2 });
    expect(estimateIncome(BOOK, { onPlan: {}, walletDentists: 0, walletCases: 0 }, 0).shareOfTarget).toBe(0);
  });
});
