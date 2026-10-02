// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AdminPlanDto } from '@casecapture/shared';
import { emptyPackForm, emptyPlanForm, moveCode, packFormToInput, planFormToInput, planToForm, validatePackForm, validatePlanForm, yearlySaving } from './plansLogic';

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
