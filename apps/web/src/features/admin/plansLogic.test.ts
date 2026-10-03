// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AdminPlanDto } from '@casecapture/shared';
import { emptyPackForm, emptyPlanForm, formYearPool, moveCode, packFormToInput, planFormToInput, planToForm, validatePackForm, validatePlanForm, yearPoolSummary, yearlySaving } from './plansLogic';

const plan: AdminPlanDto = {
  code: 'pro',
  name: { en: 'Pro', ar: 'احترافي' },
  description: { en: 'For busy clinics', ar: 'للعيادات المزدحمة' },
  priceMonthly: 25000,
  priceYearly: 250000,
  casesPerMonth: null,
  yearlyBonusCases: 0,
  features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 3, prioritySupport: true },
  badge: 'popular',
  sort: 1,
  active: true,
  activeSubscribers: 4,
};

describe('plan form', () => {
  it('round-trips a plan through the form', () => {
    const input = planFormToInput(planToForm(plan));
    expect(input).toMatchObject({ code: 'pro', nameEn: 'Pro', nameAr: 'احترافي', priceMonthly: 25000, priceYearly: 250000, casesPerMonth: null, badge: 'popular' });
    expect(input.features).toEqual(plan.features);
  });
  it('a plan without a yearly price round-trips as null and needs no yearly price', () => {
    const form = planToForm({ ...plan, priceYearly: null });
    expect(form.offerYearly).toBe(false);
    expect(planFormToInput(form).priceYearly).toBeNull();
    expect(validatePlanForm(form, true)).toEqual({});
    expect(planFormToInput({ ...form, offerYearly: true, priceYearly: 99_000 }).priceYearly).toBe(99_000);
  });
  it('a complete form is valid, for creating and for editing', () => {
    const form = planToForm(plan);
    expect(validatePlanForm(form, true)).toEqual({});
    expect(validatePlanForm(form, false)).toEqual({});
  });
  it('flags the fields that are not filled in, with the codes the screens translate', () => {
    const errors = validatePlanForm(emptyPlanForm(), true);
    expect(errors.code).toBe('code_invalid');
    expect(errors.nameEn).toBe('name_invalid');
    expect(errors.nameAr).toBe('name_invalid');
    expect(errors.priceMonthly).toBe('price_invalid');
    // The yearly price is optional: no error while the "offer a yearly price" switch is off.
    expect(errors.priceYearly).toBeUndefined();
    expect(validatePlanForm({ ...emptyPlanForm(), offerYearly: true }, true).priceYearly).toBe('price_invalid');
  });
  it('requires at least one format and a whole number of cases unless unlimited', () => {
    const form = { ...planToForm(plan), formats: [] as ('pptx' | 'pdf' | 'html')[] };
    expect(validatePlanForm(form, false)).toHaveProperty(['features.formats']);
    expect(validatePlanForm({ ...planToForm(plan), unlimited: false, cases: '' }, false)).toHaveProperty('casesPerMonth');
    expect(validatePlanForm({ ...planToForm(plan), unlimited: false, cases: '30' }, false)).toEqual({});
  });
  it('rejects a code with capitals or spaces when creating', () => {
    expect(validatePlanForm({ ...planToForm(plan), code: 'Pro Plan' }, true).code).toBe('code_invalid');
    expect(validatePlanForm({ ...planToForm(plan), code: 'Pro Plan' }, false)).toEqual({});
  });
});

describe('pack form', () => {
  it('validates a pack', () => {
    const ok = { ...emptyPackForm(), code: 'ten', nameEn: 'Ten cases', nameAr: 'عشر حالات', cases: '10', price: 15000 };
    expect(validatePackForm(ok, true)).toEqual({});
    expect(packFormToInput(ok)).toEqual({ code: 'ten', nameEn: 'Ten cases', nameAr: 'عشر حالات', cases: 10, price: 15000 });
    expect(validatePackForm(emptyPackForm(), true)).toMatchObject({ code: 'code_invalid', price: 'price_invalid' });
  });
});

describe('ordering and pricing helpers', () => {
  it('moves a plan up or down by one place and stops at the ends', () => {
    expect(moveCode(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveCode(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveCode(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveCode(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
    expect(moveCode(['a', 'b'], 'zzz', 1)).toEqual(['a', 'b']);
  });
  it('shows how much a yearly price saves against twelve months', () => {
    expect(yearlySaving(10000, 100000)).toBe(17);
    expect(yearlySaving(10000, 120000)).toBe(0);
    expect(yearlySaving(null, 100000)).toBe(0);
  });
});

describe('yearly bonus cases', () => {
  const limited: AdminPlanDto = { ...plan, casesPerMonth: 15, priceMonthly: 10_000, priceYearly: 100_000, yearlyBonusCases: 20 };

  it('round-trips through the form and shows the year as one pool', () => {
    const form = planToForm(limited);
    expect(form.yearlyBonusCases).toBe('20');
    expect(planFormToInput(form).yearlyBonusCases).toBe(20);
    expect(formYearPool(form)).toEqual({ base: 180, bonus: 20, pool: 200, price: 100_000, perCase: 500 });
    expect(yearPoolSummary(limited)).toEqual({ base: 180, bonus: 20, pool: 200, price: 100_000, perCase: 500 });
  });

  it('a new plan starts with no bonus', () => {
    expect(emptyPlanForm().yearlyBonusCases).toBe('0');
    expect(formYearPool({ ...emptyPlanForm(), offerYearly: true, priceYearly: 90_000, cases: '15' })).toMatchObject({ base: 180, bonus: 0, pool: 180, perCase: 500 });
  });

  it('a plan copy saved before bonuses existed counts as 0 bonus, never NaN', () => {
    const old = { ...limited } as Partial<AdminPlanDto>;
    delete old.yearlyBonusCases;
    const form = planToForm(old as AdminPlanDto);
    expect(form.yearlyBonusCases).toBe('0');
    expect(yearPoolSummary(old as AdminPlanDto)).toMatchObject({ bonus: 0, pool: 180 });
    expect(JSON.stringify(yearPoolSummary(old as AdminPlanDto))).not.toContain('null');
  });

  it('is checked only while the field is on screen: a yearly price on a limited plan', () => {
    const form = planToForm(limited);
    expect(validatePlanForm(form, false)).toEqual({});
    expect(validatePlanForm({ ...form, yearlyBonusCases: '-1' }, false)).toHaveProperty('yearlyBonusCases');
    expect(validatePlanForm({ ...form, yearlyBonusCases: '2.5' }, false)).toHaveProperty('yearlyBonusCases');
    expect(validatePlanForm({ ...form, yearlyBonusCases: 'abc' }, false)).toHaveProperty('yearlyBonusCases');
    expect(validatePlanForm({ ...form, yearlyBonusCases: '' }, false)).toHaveProperty('yearlyBonusCases');
    // Hidden field (no yearly price, or unlimited): a typo there never blocks saving.
    expect(validatePlanForm({ ...form, offerYearly: false, priceYearly: null, yearlyBonusCases: 'abc' }, false)).toEqual({});
    expect(validatePlanForm({ ...form, unlimited: true, yearlyBonusCases: 'abc' }, false)).toEqual({});
  });

  it('a hidden field never blocks saving, even with a number that is out of range (too big, or negative / fractional text)', () => {
    const form = planToForm(limited);
    for (const typed of ['200001', '999999999999', '-1', '-5', '2.5', '']) {
      for (const hidden of [{ offerYearly: false, priceYearly: null }, { unlimited: true }]) {
        const f = { ...form, ...hidden, yearlyBonusCases: typed };
        expect(validatePlanForm(f, false), `${typed} ${JSON.stringify(hidden)}`).toEqual({});
        expect(validatePlanForm(f, true) as Record<string, string>).not.toHaveProperty('yearlyBonusCases');
        expect(planFormToInput(f).yearlyBonusCases).toBe(0);
      }
    }
    // A valid number in a hidden field is kept (switching the yearly option back on shows the same value).
    expect(planFormToInput({ ...form, offerYearly: false, priceYearly: null, yearlyBonusCases: '30' }).yearlyBonusCases).toBe(30);
    // Shown: the same out-of-range number is flagged, as before.
    expect(validatePlanForm({ ...form, yearlyBonusCases: '200001' }, false)).toHaveProperty('yearlyBonusCases');
  });

  it('no pool line without a yearly price, for an unlimited plan, or while a number is not valid', () => {
    const form = planToForm(limited);
    expect(formYearPool({ ...form, offerYearly: false })).toBeNull();
    expect(formYearPool({ ...form, unlimited: true })).toBeNull();
    expect(formYearPool({ ...form, yearlyBonusCases: 'abc' })).toBeNull();
    expect(formYearPool({ ...form, cases: '' })).toBeNull();
    expect(yearPoolSummary({ ...limited, priceYearly: null })).toBeNull();
    expect(yearPoolSummary({ ...limited, casesPerMonth: null })).toBeNull();
  });
});
