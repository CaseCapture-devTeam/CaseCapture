import { describe, expect, it } from 'vitest';
import type { PlanDto } from '@casecapture/shared';
import { addCasesRoute, lowestPerCase, planBadge, planCardFor } from './addCases';

const FEATURES = { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false } as PlanDto['features'];
const plan = (code: string, o: Partial<PlanDto> = {}): PlanDto => ({
  code,
  name: { en: code, ar: code },
  description: { en: '', ar: '' },
  priceMonthly: 12_000,
  priceYearly: 100_000,
  casesPerMonth: 15,
  yearlyBonusCases: 0,
  features: FEATURES,
  badge: null,
  ...o,
});

describe('lowestPerCase', () => {
  it('is the better of the monthly and the yearly price, to the piaster (the owner example: EGP 5.56)', () => {
    // 12 000 / 15 = 800 a case monthly; 100 000 / 180 = 555.6 -> 556 a year.
    expect(lowestPerCase(plan('pro'))).toBe(556);
  });
  it('is the monthly price when the plan has no yearly price, and counts a yearly bonus', () => {
    expect(lowestPerCase(plan('pro', { priceYearly: null }))).toBe(800);
    expect(lowestPerCase(plan('pro', { yearlyBonusCases: 20 }))).toBe(Math.round(100_000 / 200));
  });
  it('is the monthly price when the yearly one is dearer per case, and null for an unlimited plan', () => {
    expect(lowestPerCase(plan('pro', { priceYearly: 200_000 }))).toBe(800);
    expect(lowestPerCase(plan('pro', { casesPerMonth: null }))).toBeNull();
  });
});

describe('planCardFor', () => {
  it('describes the dentist\'s own plan while it is on sale: monthly cases, the yearly pool, the lowest price per case', () => {
    const card = planCardFor([plan('pro'), plan('plus', { casesPerMonth: 40 })], 'pro');
    expect(card).toEqual({ kind: 'one', monthly: 15, yearly: 180, perCase: 556, priceMonthly: 12_000 });
  });
  it('describes the only plan on offer for a free-trial dentist', () => {
    expect(planCardFor([plan('pro')], null)).toMatchObject({ kind: 'one', monthly: 15, yearly: 180 });
    // Also when the dentist\'s own plan is off sale.
    expect(planCardFor([plan('pro')], 'old-plan')).toMatchObject({ kind: 'one', monthly: 15 });
  });
  it('leaves the year out when the plan has no yearly price, and for an unlimited plan', () => {
    expect(planCardFor([plan('pro', { priceYearly: null })], null)).toMatchObject({ yearly: null, perCase: 800 });
    expect(planCardFor([plan('pro', { casesPerMonth: null })], null)).toMatchObject({ monthly: null, yearly: null, perCase: null });
  });
  it('is the general card for a trial dentist with several plans, from the lowest price per case', () => {
    const card = planCardFor([plan('pro'), plan('plus', { casesPerMonth: 40, priceMonthly: 30_000, priceYearly: 200_000 })], null);
    // The bigger plan is cheaper per case over a year: 200 000 / 480 = 417.
    expect(card).toEqual({ kind: 'many', perCase: 417, priceMonthly: 12_000 });
  });
  it('is null when nothing is on sale', () => {
    expect(planCardFor([], 'pro')).toBeNull();
  });
});

describe('planBadge: always highlighted, but only "Best value" when it is true', () => {
  const card = (perCase: number | null) => ({ kind: 'one' as const, monthly: 15, yearly: 180, perCase, priceMonthly: 12_000 });
  it('says Best value when a case on the plan costs less than a credit', () => {
    expect(planBadge(card(556), 1000)).toBe('best');
  });
  it('says Recommended when the plan is not cheaper per case (equal, dearer, or no price per case)', () => {
    expect(planBadge(card(1000), 1000)).toBe('recommended');
    expect(planBadge(card(1200), 1000)).toBe('recommended');
    expect(planBadge(card(null), 1000)).toBe('recommended');
  });
});

describe('addCasesRoute', () => {
  const on = [plan('pro')];
  it('both are possible: the chooser', () => {
    expect(addCasesRoute({ walletOn: true, hasPlan: true, plans: on })).toBe('both');
    expect(addCasesRoute({ walletOn: true, hasPlan: false, plans: on })).toBe('both');
  });
  it('the wallet is off: a dentist on a plan goes straight to the renew pop-up, even before the prices are here', () => {
    expect(addCasesRoute({ walletOn: false, hasPlan: true, plans: null })).toBe('renew');
    expect(addCasesRoute({ walletOn: false, hasPlan: true, plans: on })).toBe('renew');
  });
  it('the wallet is off: a free-trial dentist goes straight to the plan step once a plan is known', () => {
    expect(addCasesRoute({ walletOn: false, hasPlan: false, plans: on })).toBe('plan');
    expect(addCasesRoute({ walletOn: false, hasPlan: false, plans: null })).toBe('wait');
  });
  it('no plan on sale: straight to the recharge pop-up', () => {
    expect(addCasesRoute({ walletOn: true, hasPlan: true, plans: [] })).toBe('wallet');
    expect(addCasesRoute({ walletOn: true, hasPlan: false, plans: [] })).toBe('wallet');
  });
  it('neither: nothing to offer', () => {
    expect(addCasesRoute({ walletOn: false, hasPlan: false, plans: [] })).toBe('none');
  });
  it('waits for the prices while they are not here', () => {
    expect(addCasesRoute({ walletOn: true, hasPlan: true, plans: null })).toBe('wait');
    expect(addCasesRoute({ walletOn: true, hasPlan: false, plans: null })).toBe('wait');
  });
});
