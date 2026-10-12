// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { calcPrice, priceSentence, seedPriceHelper, sliderBounds, MAX_CASES } from './priceHelper';
import { latestMonths } from './financeLogic';
import { makeFinanceSummary } from './finance/fixture';

const egp = latestMonths(makeFinanceSummary()).latest!;
const usd = latestMonths(makeFinanceSummary({ currency: 'USD' })).latest!;

describe('price helper: the calculation', () => {
  const base = { otherExpenses: 100_000, activePerPayer: 1.5, real: { income: 0, expenses: 0, profit: 0, paying: 0 } };
  const inputs = { pricePerCase: 500, casesPerDentist: 20, payingDentists: 100, costPerActive: 100 };

  it('income, expenses, profit, per dentist and per case', () => {
    const r = calcPrice(inputs, base);
    expect(r.perDentistIncome).toBe(10_000); // 5.00 x 20 cases
    expect(r.income).toBe(1_000_000);
    expect(r.activeDentists).toBe(150);
    expect(r.expenses).toBe(100_000 + 150 * 100);
    expect(r.profit).toBe(1_000_000 - 115_000);
    expect(r.keepPer100).toBe(88.5);
    expect(r.perDentistLeft).toBe(10_000 - 150); // a dentist's income minus their own server cost
    expect(r.costPerCase).toBe(8); // 150 / 20 = 7.5 -> 8
    expect(r.leftPerCase).toBe(492);
  });

  it('break-even follows the page rule (expenses over one dentist income, rounded up), and is never when a dentist brings nothing', () => {
    expect(calcPrice(inputs, base).breakEvenDentists).toBe(12); // 115000 / 10000 -> 12
    expect(calcPrice({ ...inputs, pricePerCase: 0 }, base).breakEvenDentists).toBeNull();
  });

  it('no dentists, no cases or no income never divides by zero', () => {
    const r = calcPrice({ ...inputs, payingDentists: 0 }, base);
    expect(r.income).toBe(0);
    expect(r.keepPer100).toBeNull();
    expect(r.profit).toBe(-100_000);
    const z = calcPrice({ ...inputs, casesPerDentist: 0 }, base);
    expect(z.costPerCase).toBe(0);
    expect(z.breakEvenDentists).toBeNull();
  });

  it('says it in one sentence: the same, more (by how much) or less (and how many more dentists bring it back)', () => {
    const real = { ...base, real: { income: 1_000_000, expenses: 115_000, profit: 885_000, paying: 100 } };
    const same = calcPrice(inputs, real);
    expect(priceSentence(same, inputs, real)).toEqual({ kind: 'same' });
    const richer = { ...inputs, pricePerCase: 600 };
    expect(priceSentence(calcPrice(richer, real), richer, real)).toEqual({ kind: 'more', amount: 200_000 });
    const cheaper = { ...inputs, pricePerCase: 400 };
    const s = priceSentence(calcPrice(cheaper, real), cheaper, real);
    expect(s).toMatchObject({ kind: 'less', amount: 200_000 });
    // (885000 + 100000) / (8000 - 150) = 125.5 -> 126 dentists, 26 more than the 100 there are
    expect(s.kind === 'less' && s.moreDentists).toBe(26);
    const hopeless = { ...inputs, pricePerCase: 5 };
    expect(priceSentence(calcPrice(hopeless, real), hopeless, real)).toMatchObject({ kind: 'less', moreDentists: null });
  });
});

describe('price helper: starting from the real month', () => {
  it('the sliders start where the real income per paying dentist comes out, so the starting income is the real income', () => {
    const seed = seedPriceHelper(egp, 'EGP')!;
    expect(seed.fromRealNumbers).toBe(true);
    expect(seed.inputs.payingDentists).toBe(184);
    expect(seed.inputs.casesPerDentist).toBe(20); // 100 EGP a dentist at 5 EGP a case
    expect(seed.inputs.pricePerCase).toBe(500);
    expect(seed.inputs.costPerActive).toBe(155);
    expect(seed.base.otherExpenses).toBe(egp.expensesTotal - 155 * 239);
    const r = calcPrice(seed.inputs, seed.base);
    expect(r.income).toBe(egp.incomeTotal);
    expect(r.breakEvenDentists).toBe(egp.breakEvenDentists); // the same 62 the page shows
    expect(r.expenses).toBe(egp.expensesTotal);
    expect(r.profit).toBe(egp.profit);
  });

  it("dollars start at the wallet price converted at the month's rate, and need a rate", () => {
    const seed = seedPriceHelper(usd, 'USD')!;
    expect(seed.inputs.pricePerCase).toBeGreaterThan(9);
    expect(seed.inputs.pricePerCase).toBeLessThan(11); // 5 EGP at 48.50 is about 10 cents
    expect(seedPriceHelper({ ...usd, rate: null }, 'USD')).toBeNull();
    const noRate = latestMonths(makeFinanceSummary({ currency: 'USD', rateFrom: null })).latest!;
    expect(seedPriceHelper(noRate, 'USD')).toBeNull();
  });

  it('a month with no paying dentist starts from example numbers and says so', () => {
    const seed = seedPriceHelper({ ...egp, payingDentists: 0, avgIncomePerPayer: null, activeDentists: 0, incomeTotal: 0, profit: -egp.expensesTotal }, 'EGP')!;
    expect(seed.fromRealNumbers).toBe(false);
    expect(seed.inputs).toMatchObject({ pricePerCase: 500, casesPerDentist: 10, payingDentists: 10, costPerActive: 0 });
  });

  it('slider ranges always contain the starting value', () => {
    for (const [month, currency] of [[egp, 'EGP'], [usd, 'USD']] as const) {
      const seed = seedPriceHelper(month, currency)!.inputs;
      const b = sliderBounds(seed, currency);
      expect(seed.pricePerCase).toBeGreaterThanOrEqual(b.price.min);
      expect(seed.pricePerCase).toBeLessThanOrEqual(b.price.max);
      expect(seed.casesPerDentist).toBeLessThanOrEqual(b.cases.max);
      expect(seed.payingDentists).toBeLessThanOrEqual(b.paying.max);
      expect(b.cases.max).toBeGreaterThanOrEqual(MAX_CASES);
    }
  });
});
