import { describe, expect, it } from 'vitest';
import { PUSH_ACCOUNT_TYPES, PUSH_TEAM_TYPES, pushLink, type LicenceClaims, type PlanDto, type SubscriptionResponse } from '@casecapture/shared';
import {
  bestSavingPercent,
  casesLeft,
  changesEntitlement,
  currentPackageOf,
  describeNotification,
  noticeTarget,
  sharedNoticeLink,
  formatMoney,
  formatMoneyApprox,
  anyYearly,
  hasYearly,
  priceOf,
  planAction,
  previewNote,
  requestTiming,
  standingFromLicence,
  standingFromSubscription,
  startsWhenUsedUp,
  toFormData,
  validateReceipt,
  validateReceiptFields,
  yearlyPerMonth,
  yearlySavingPercent,
} from './logic';

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const plan = (over: Partial<PlanDto> & Pick<PlanDto, 'code' | 'priceMonthly' | 'priceYearly'>): PlanDto => ({
  name: { en: over.code, ar: over.code },
  description: { en: '', ar: '' },
  casesPerMonth: 20,
  features: { formats: ['pptx'], watermark: false, branding: false, driveBackup: false, templates: false, maxDevices: 1, prioritySupport: false },
  badge: null,
  ...over,
});
const basic = plan({ code: 'basic', priceMonthly: 25_000, priceYearly: 250_000 });
const pro = plan({ code: 'pro', priceMonthly: 60_000, priceYearly: 600_000, casesPerMonth: null });

describe('money & savings', () => {
  it('shows whole Egyptian pounds from piasters, in both languages', () => {
    expect(formatMoney(25_000, 'en')).toMatch(/250/);
    expect(formatMoney(25_000, 'en')).toMatch(/EGP/);
    expect(formatMoney(25_000, 'ar')).toMatch(/٢٥٠/);
  });

  it('works out the yearly saving and the per-month equivalent', () => {
    // 12 x 250 = 3000, year = 2500 -> about 17% cheaper
    expect(yearlySavingPercent(basic)).toBe(17);
    expect(yearlyPerMonth(basic)).toBe(20_833);
    expect(yearlySavingPercent(pro)).toBe(17);
  });

  it('gives no saving when a year costs the same or more than twelve months', () => {
    expect(yearlySavingPercent(plan({ code: 'x', priceMonthly: 10_000, priceYearly: 120_000 }))).toBe(0);
    expect(yearlySavingPercent(plan({ code: 'x', priceMonthly: 10_000, priceYearly: 150_000 }))).toBe(0);
    expect(yearlySavingPercent(plan({ code: 'x', priceMonthly: 0, priceYearly: 0 }))).toBe(0);
  });

  it('the toggle shows the best saving among all plans', () => {
    const better = plan({ code: 'y', priceMonthly: 10_000, priceYearly: 90_000 });
    expect(bestSavingPercent([basic, better])).toBe(25);
    expect(bestSavingPercent([])).toBe(0);
  });
});

describe('planAction() — which button each plan card shows', () => {
  const all = [basic, pro];
  it('on the free trial every plan is a plain "choose"', () => {
    expect(planAction(basic, 'monthly', null, all)).toBe('choose');
    expect(planAction(pro, 'yearly', null, all)).toBe('choose');
  });
  it('the plan you are on: current with the same billing, switch with the other', () => {
    const cur = { planCode: 'basic', billing: 'monthly' as const };
    expect(planAction(basic, 'monthly', cur, all)).toBe('current');
    expect(planAction(basic, 'yearly', cur, all)).toBe('switch');
  });
  it('a plan that costs more per month is an upgrade; a cheaper one is a plain choice', () => {
    expect(planAction(pro, 'monthly', { planCode: 'basic', billing: 'monthly' }, all)).toBe('upgrade');
    expect(planAction(basic, 'monthly', { planCode: 'pro', billing: 'monthly' }, all)).toBe('choose');
  });
  it('compares per-year prices, like the server: Basic yearly is cheaper than Pro monthly x12, so Pro monthly is an upgrade from Basic yearly', () => {
    expect(planAction(pro, 'monthly', { planCode: 'basic', billing: 'yearly' }, all)).toBe('upgrade');
    // Pro yearly (6000) vs Basic monthly x 12 (3000): upgrade too
    expect(planAction(pro, 'yearly', { planCode: 'basic', billing: 'monthly' }, all)).toBe('upgrade');
    // Basic monthly x12 = 3000 is NOT more than Pro yearly 6000
    expect(planAction(basic, 'monthly', { planCode: 'pro', billing: 'yearly' }, all)).toBe('choose');
  });
});

describe('previewNote() — the sentence under the price', () => {
  const base = { kind: 'plan' as const, isUpgrade: false, extraDays: 0, scheduled: false, startsAt: '2026-10-12T00:00:00.000Z' };
  it('upgrade with leftover days: "Includes N extra days"', () => {
    expect(previewNote({ ...base, isUpgrade: true, extraDays: 9 })).toEqual({ kind: 'extraDays', days: 9 });
  });
  it('upgrade with no leftover: no note', () => {
    expect(previewNote({ ...base, isUpgrade: true, extraDays: 0 })).toBeNull();
  });
  it('renewal or cheaper plan: "Starts on {date}, when your current plan ends"', () => {
    expect(previewNote({ ...base, scheduled: true })).toEqual({ kind: 'scheduled', startsAt: '2026-10-12T00:00:00.000Z', casesLeft: null });
  });
  it('queued renewal with plan cases still left: the note carries the count; 0 or missing says nothing about cases', () => {
    expect(previewNote({ ...base, scheduled: true, casesLeft: 3 })).toEqual({ kind: 'scheduled', startsAt: '2026-10-12T00:00:00.000Z', casesLeft: 3 });
    expect(previewNote({ ...base, scheduled: true, casesLeft: 0 })).toMatchObject({ casesLeft: null });
  });
  it('early renewal (the cases are used up): "starts as soon as we confirm your payment"', () => {
    expect(previewNote({ ...base, renewsNow: true })).toEqual({ kind: 'startsNow' });
  });
  it('an upgrade never reads as an early renewal', () => {
    expect(previewNote({ ...base, isUpgrade: true, extraDays: 4, renewsNow: true })).toEqual({ kind: 'extraDays', days: 4 });
  });
  it('a first plan or an extra-cases pack: no note', () => {
    expect(previewNote(base)).toBeNull();
    expect(previewNote({ ...base, kind: 'pack', scheduled: true })).toBeNull();
  });
});

describe('requestTiming() — what a pending request will do when approved', () => {
  const preview = { kind: 'plan' as const, amount: 1, isUpgrade: false, extraDays: 0, startsAt: '2026-10-30T00:00:00.000Z', endsAt: '2026-11-29T00:00:00.000Z', scheduled: true };
  const r = (over: Record<string, unknown> = {}) => ({ kind: 'plan' as const, status: 'pending' as const, preview, outcome: undefined, ...over });
  it('queued: on the date', () => {
    expect(requestTiming(r())).toEqual({ kind: 'on', startsAt: '2026-10-30T00:00:00.000Z' });
  });
  it('the live outcome wins over what was promised at request time', () => {
    expect(requestTiming(r({ outcome: { ...preview, scheduled: false, renewsNow: true } }))).toEqual({ kind: 'now' });
    expect(requestTiming(r({ preview: { ...preview, scheduled: false, renewsNow: true }, outcome: { ...preview, startsAt: '2026-11-02T00:00:00.000Z' } }))).toEqual({ kind: 'on', startsAt: '2026-11-02T00:00:00.000Z' });
  });
  it('falls back to the stored preview when there is no live outcome', () => {
    expect(requestTiming(r({ preview: { ...preview, scheduled: false, renewsNow: true } }))).toEqual({ kind: 'now' });
  });
  it('nothing to say for packs, decided requests, upgrades and first plans', () => {
    expect(requestTiming(r({ kind: 'pack' }))).toBeNull();
    expect(requestTiming(r({ status: 'approved' }))).toBeNull();
    expect(requestTiming(r({ preview: { ...preview, isUpgrade: true, scheduled: false } }))).toBeNull();
    expect(requestTiming(r({ preview: { ...preview, scheduled: false } }))).toBeNull();
  });
});

describe('receipt validation (same rules as the server)', () => {
  const file = (size: number, type: string) => ({ size, type });
  it('needs a file', () => {
    expect(validateReceipt(null)).toBe('receipt_required');
    expect(validateReceipt(file(0, 'image/png'))).toBe('receipt_required');
  });
  it('allows JPG, PNG, WebP and PDF up to 8 MB', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) expect(validateReceipt(file(1000, type))).toBeNull();
    expect(validateReceipt(file(8 * 1024 * 1024, 'image/png'))).toBeNull();
  });
  it('refuses more than 8 MB and other file types', () => {
    expect(validateReceipt(file(8 * 1024 * 1024 + 1, 'image/png'))).toBe('receipt_too_large');
    expect(validateReceipt(file(1000, 'image/gif'))).toBe('receipt_type_invalid');
    expect(validateReceipt(file(1000, 'text/html'))).toBe('receipt_type_invalid');
    expect(validateReceipt(file(1000, ''))).toBe('receipt_type_invalid');
  });

  it('checks phone, transaction id and receipt together, with the server’s codes', () => {
    const ok = { senderPhone: '01012345678', transactionRef: 'IP 2026-0042', file: file(500, 'image/png') };
    expect(validateReceiptFields(ok)).toEqual({});
    expect(validateReceiptFields({ ...ok, senderPhone: '123' }).senderPhone).toBe('phone_invalid');
    expect(validateReceiptFields({ ...ok, transactionRef: '  ' }).transactionRef).toBe('transaction_ref_invalid');
    expect(validateReceiptFields({ ...ok, transactionRef: 'bad;ref' }).transactionRef).toBe('transaction_ref_invalid');
    expect(validateReceiptFields({ ...ok, transactionRef: 'x'.repeat(65) }).transactionRef).toBe('transaction_ref_invalid');
    expect(validateReceiptFields({ ...ok, file: null })).toEqual({ receipt: 'receipt_required' });
  });
});

describe('toFormData()', () => {
  it('sends the fields and the receipt — and never an amount', () => {
    const fd = toFormData(
      { kind: 'plan', planCode: 'pro', billing: 'yearly', method: 'instapay', senderPhone: '+201012345678', transactionRef: ' AB12 ', clientRequestId: '5b0d3b0e-6f0a-4c1d-9a55-0f3c3f0e9a11' },
      new Blob(['x'], { type: 'image/png' }),
      'r.png',
    );
    expect(Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'receipt'))).toEqual({
      kind: 'plan',
      planCode: 'pro',
      billing: 'yearly',
      method: 'instapay',
      senderPhone: '+201012345678',
      transactionRef: 'AB12',
      clientRequestId: '5b0d3b0e-6f0a-4c1d-9a55-0f3c3f0e9a11',
    });
    expect(fd.get('receipt')).toBeInstanceOf(Blob);
    expect(fd.has('amount')).toBe(false);
  });
});

describe('where the dentist stands', () => {
  const sub = (over: Partial<SubscriptionResponse> = {}): SubscriptionResponse => ({
    current: null,
    scheduled: [],
    history: [],
    trial: { limit: 3, used: 1, remaining: 2 },
    usage: { monthlyLimit: null, usedThisPeriod: 0, periodStart: null, periodEnd: null, bonusRemaining: 0 },
    ...over,
  });
  const now = Date.parse('2026-10-01T00:00:00Z');

  it('trial: cases used include ones counted on this device but not yet sent', () => {
    const s = standingFromSubscription(sub(), 1, now);
    expect(s).toMatchObject({ kind: 'trial', limit: 3, used: 2 });
    expect(casesLeft(s)).toBe(1);
    expect(casesLeft(standingFromSubscription(sub(), 9, now))).toBe(0);
  });

  it('plan: days left, usage and bonus cases (bonus adds to what is left)', () => {
    const s = standingFromSubscription(
      sub({
        current: {
          id: 'a', planCode: 'basic', planName: { en: 'Basic', ar: 'الأساسية' }, billing: 'monthly', status: 'active',
          startsAt: '2026-09-20T00:00:00Z', endsAt: '2026-10-20T00:00:00Z', extraDays: 0, pricePaid: 25_000, endedReason: null,
        },
        usage: { monthlyLimit: 20, usedThisPeriod: 18, periodStart: '2026-09-20T00:00:00Z', periodEnd: '2026-10-20T00:00:00Z', bonusRemaining: 5 },
      }),
      1,
      now,
    );
    expect(s.daysLeft).toBe(19);
    expect(s.used).toBe(19);
    expect(casesLeft(s)).toBe(6); // 20 + 5 - 19
  });

  it('plan: an expired period counts as nothing used', () => {
    const s = standingFromSubscription(
      sub({
        current: {
          id: 'a', planCode: 'basic', planName: { en: 'Basic', ar: 'x' }, billing: 'monthly', status: 'active',
          startsAt: '2026-08-01T00:00:00Z', endsAt: '2026-10-20T00:00:00Z', extraDays: 0, pricePaid: 1, endedReason: null,
        },
        usage: { monthlyLimit: 20, usedThisPeriod: 20, periodStart: '2026-08-01T00:00:00Z', periodEnd: '2026-09-01T00:00:00Z', bonusRemaining: 0 },
      }),
      0,
      now,
    );
    expect(s.used).toBe(0);
  });

  it('offline: the same picture from the licence card kept on the device', () => {
    const claims = {
      plan: { id: 'pro', name: 'Pro', billing: 'yearly' },
      quota: { monthlyLimit: null, usedThisPeriod: 3, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
      subscriptionEnd: Date.parse('2027-01-01T00:00:00Z'),
    } as unknown as LicenceClaims;
    const s = standingFromLicence(claims, 0, now);
    expect(s).toMatchObject({ kind: 'plan', planCode: 'pro', billing: 'yearly', limit: null });
    expect(casesLeft(s)).toBeNull();
    const trial = standingFromLicence({ ...claims, quota: { ...claims.quota, isTrial: true, trialUsed: 1 } } as LicenceClaims, 1, now);
    expect(trial).toMatchObject({ kind: 'trial', used: 2 });
  });
});

describe('startsWhenUsedUp() — may a waiting renewal be promised "as soon as your cases run out"?', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const periodEnd = Date.parse('2027-12-01T00:00:00Z');
  const standing = (over: Record<string, unknown>) => ({
    kind: 'plan', planCode: 'monthly', planName: 'M', billing: 'monthly', endsAt: new Date(periodEnd).toISOString(), daysLeft: 20, limit: 15, used: 3, bonusRemaining: 0, periodEnd: new Date(periodEnd).toISOString(), period: 'month', ...over,
  }) as Parameters<typeof startsWhenUsedUp>[0];
  const endsIn = (days: number) => new Date(periodEnd + days * DAY).toISOString();
  it('yes for a monthly plan that ends with its month, and up to 7 days of tail (a short February)', () => {
    expect(startsWhenUsedUp(standing({}))).toBe(true);
    expect(startsWhenUsedUp(standing({ endsAt: endsIn(7) }))).toBe(true);
  });
  it('no when more than 7 days of extra days still come after the month (the server never starts it early)', () => {
    expect(startsWhenUsedUp(standing({ endsAt: endsIn(8) }))).toBe(false);
    expect(startsWhenUsedUp(standing({ endsAt: endsIn(10) }))).toBe(false);
  });
  it('yes for a yearly pool (its window is the whole subscription); no for an old yearly plan that still resets monthly', () => {
    expect(startsWhenUsedUp(standing({ billing: 'yearly', period: 'year', limit: 180 }))).toBe(true);
    expect(startsWhenUsedUp(standing({ billing: 'yearly', period: 'month' }))).toBe(false);
  });
  it('no for unlimited plans, the free trial, and when the dates are not known', () => {
    expect(startsWhenUsedUp(standing({ limit: null }))).toBe(false);
    expect(startsWhenUsedUp(standing({ kind: 'trial' }))).toBe(false);
    expect(startsWhenUsedUp(standing({ periodEnd: null }))).toBe(false);
    expect(startsWhenUsedUp(standing({ endsAt: null }))).toBe(false);
  });
});

describe('notifications & the owner view', () => {
  it('words an approved plan, an approved pack and a rejection', () => {
    expect(describeNotification({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Pro', ar: 'برو' }, endsAt: '2026-11-01T00:00:00Z' } }, 'ar')).toEqual({
      kind: 'plan_active', name: 'برو', endsAt: '2026-11-01T00:00:00Z', scheduled: false, startsAt: null, renewedEarly: false, monthlyCases: null, poolCases: null, startsWhenUsedUp: false, startedBecause: null, paidAt: null,
    });
    expect(describeNotification({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: '2026-11-01T00:00:00Z', renewedEarly: true, monthlyCases: 15 } }, 'en')).toMatchObject({
      kind: 'plan_active', scheduled: false, renewedEarly: true, monthlyCases: 15, poolCases: null,
    });
    expect(describeNotification({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: '2027-10-01T00:00:00Z', renewedEarly: true, monthlyCases: 15, poolCases: 180 } }, 'en')).toMatchObject({
      kind: 'plan_active', poolCases: 180,
    });
    expect(describeNotification({ type: 'payment_approved', data: { kind: 'pack', cases: 5 } }, 'en')).toEqual({ kind: 'pack_added', cases: 5 });
    expect(describeNotification({ type: 'payment_rejected', data: { name: { en: 'Pro', ar: 'برو' }, note: 'Wrong amount' } }, 'en')).toEqual({ kind: 'rejected', name: 'Pro', note: 'Wrong amount' });
  });
  it('an approval changes what the dentist may do; a rejection does not', () => {
    expect(changesEntitlement({ type: 'payment_approved' })).toBe(true);
    expect(changesEntitlement({ type: 'payment_rejected' })).toBe(false);
    expect(changesEntitlement({ type: 'payment_request_submitted' })).toBe(false);
  });
  it('current package for the owner: trial with cases left, or plan with end date', () => {
    expect(currentPackageOf({ planId: 'trial', name: 'Free trial', billing: null, endsAt: null, trialRemaining: 1 })).toEqual({ kind: 'trial', remaining: 1 });
    expect(currentPackageOf({ planId: 'basic', name: 'Basic', billing: 'monthly', endsAt: '2026-10-12T00:00:00Z', trialRemaining: 0 })).toEqual({
      kind: 'plan', name: 'Basic', billing: 'monthly', endsAt: '2026-10-12T00:00:00Z',
    });
  });
});

describe('optional yearly price and level notices', () => {
  const solo = plan({ code: 'solo', priceMonthly: 10_000, priceYearly: null });
  const yearly = plan({ code: 'yr', priceMonthly: 10_000, priceYearly: 100_000 });
  it('a plan without a yearly price has no yearly option, no saving and no yearly toggle', () => {
    expect(hasYearly(solo)).toBe(false);
    expect(hasYearly(yearly)).toBe(true);
    expect(anyYearly([solo])).toBe(false);
    expect(anyYearly([solo, yearly])).toBe(true);
    expect(yearlySavingPercent(solo)).toBe(0);
    expect(yearlyPerMonth(solo)).toBe(0);
    expect(bestSavingPercent([solo])).toBe(0);
    expect(priceOf(solo, 'monthly')).toBe(10_000);
    expect(priceOf(yearly, 'yearly')).toBe(100_000);
  });
  it('describes a level-reached notice and refreshes the licence for it', () => {
    expect(describeNotification({ type: 'level_reached', data: { level: 'silver', giftCredits: 2 } }, 'en')).toEqual({ kind: 'level_reached', level: 'silver', giftCredits: 2 });
    expect(changesEntitlement({ type: 'level_reached' })).toBe(true);
    expect(describeNotification({ type: 'team_promoted', data: { role: 'support' } }, 'en')).toEqual({ kind: 'team_promoted', role: 'support' });
    expect(describeNotification({ type: 'team_promoted', data: { role: 'admin' } }, 'ar')).toEqual({ kind: 'team_promoted', role: null });
    expect(describeNotification({ type: 'team_promoted', data: {} }, 'en')).toEqual({ kind: 'team_promoted', role: null });
    expect(changesEntitlement({ type: 'team_promoted' })).toBe(false);
    expect(describeNotification({ type: 'stage_specialist', data: { fromName: 'Mona Adel', stageTitle: 'Orthodontics', actorId: 'x' } }, 'en')).toEqual({ kind: 'stage_specialist', fromName: 'Mona Adel', stageTitle: 'Orthodontics' });
    expect(describeNotification({ type: 'stage_specialist', data: { fromName: 5, stageTitle: 'x'.repeat(200) } }, 'ar')).toEqual({ kind: 'stage_specialist', fromName: '', stageTitle: 'x'.repeat(80) });
    expect(describeNotification({ type: 'stage_specialist', data: {} }, 'en')).toEqual({ kind: 'stage_specialist', fromName: '', stageTitle: '' });
    // The four team-case notices: only an id, a name and (on activity) one of six entry kinds are read; never anything else.
    const ID = 'AbCd_fGh-JkLmNoP';
    for (const type of ['shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested'] as const) {
      expect(describeNotification({ type, data: { teamCaseId: ID, fromName: 'Dr Sara', patient: 'Ahmed' } }, 'en')).toEqual({ kind: 'shared', type, teamCaseId: ID, fromName: 'Dr Sara', entry: null, stageId: null, inviteId: null });
      expect(changesEntitlement({ type })).toBe(false);
    }
    for (const kind of ['step', 'comment', 'proposal', 'decision', 'photo', 'chart'] as const) {
      expect(describeNotification({ type: 'shared_activity', data: { teamCaseId: ID, fromName: 'Sara', kind } }, 'ar')).toMatchObject({ entry: kind });
    }
    // The kind is read on activity only, and an unknown word (or a non-string) is dropped.
    expect(describeNotification({ type: 'shared_joined', data: { teamCaseId: ID, kind: 'comment' } }, 'en')).toMatchObject({ entry: null, stageId: null });
    expect(describeNotification({ type: 'shared_activity', data: { teamCaseId: ID, kind: 'delete' } }, 'en')).toMatchObject({ entry: null, stageId: null });
    expect(describeNotification({ type: 'shared_activity', data: { teamCaseId: ID, kind: 7 } }, 'en')).toMatchObject({ entry: null, stageId: null });
    expect(describeNotification({ type: 'shared_activity', data: { teamCaseId: '../x', fromName: 'x'.repeat(200) } }, 'ar')).toEqual({ kind: 'shared', type: 'shared_activity', teamCaseId: '', fromName: 'x'.repeat(120), entry: null, stageId: null, inviteId: null });
    expect(describeNotification({ type: 'shared_joined', data: {} }, 'en')).toEqual({ kind: 'shared', type: 'shared_joined', teamCaseId: '', fromName: '', entry: null, stageId: null, inviteId: null });
    expect(describeNotification({ type: 'shared_joined', data: { fromName: '   ' } }, 'en')).toMatchObject({ fromName: '' });
    expect(describeNotification({ type: 'referral_reward', data: { role: 'inviter', credits: 3, amount: 3000 } }, 'en')).toEqual({ kind: 'referral_reward', role: 'inviter', credits: 3, amount: 3000, trigger: 'first_export' });
    // A notice saved before the owner could choose the trigger has none: it was paid on the first export. A known trigger is kept; an unknown one is ignored.
    expect(describeNotification({ type: 'referral_reward', data: { credits: 2, amount: 2000 } }, 'ar')).toEqual({ kind: 'referral_reward', role: 'invitee', credits: 2, amount: 2000, trigger: 'first_export' });
    expect(describeNotification({ type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 2000, trigger: 'register' } }, 'en')).toMatchObject({ trigger: 'register' });
    expect(describeNotification({ type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 2000, trigger: 'first_payment' } }, 'en')).toMatchObject({ trigger: 'first_payment' });
    expect(describeNotification({ type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 2000, trigger: 'x' } }, 'en')).toMatchObject({ trigger: 'first_export' });
    expect(changesEntitlement({ type: 'referral_reward' })).toBe(true);
  });
  it('formats "about EGP 6.7" with one decimal at most', () => {
    expect(formatMoneyApprox(667, 'en').replace(NBSP, ' ')).toBe('EGP 6.7');
    expect(formatMoneyApprox(1000, 'en').replace(NBSP, ' ')).toBe('EGP 10');
  });
});

describe('a phone notification opens the place the bell opens for the same notice', () => {
  const ID = 'AbCd_fGh-JkLmNoP';
  const bell = (type: string, data: Record<string, unknown> = {}) => noticeTarget(describeNotification({ type: type as never, data }, 'en'));

  it('is the same address for every account notice (payment, plan, level, reward, stage naming, staff role)', () => {
    const data: Record<string, Record<string, unknown>> = { payment_approved: { kind: 'plan' }, level_reached: { level: 'gold' }, referral_reward: { role: 'inviter', credits: 2 }, team_promoted: { role: 'support' }, stage_specialist: { fromName: 'Sara', stageTitle: 'Crown' } };
    for (const type of PUSH_ACCOUNT_TYPES) {
      // a chat reply has no bell notice: its push opens Home, which opens the chat
      if (type === 'support_reply') continue;
      expect(pushLink({ type }), type).toBe(bell(type, data[type] ?? {}));
    }
    // every kind of approved payment (plan, pack, wallet top-up) leads to the same page
    for (const kind of ['plan', 'pack', 'topup']) expect(pushLink({ type: 'payment_approved' })).toBe(bell('payment_approved', { kind }));
  });

  it('opens the same case for every team notice (the push adds the tab it is about); a removal opens the shared list in both', () => {
    const data = { teamCaseId: ID, fromName: 'Sara', stageId: 'p:1', inviteId: 'AbCdEfGhIjKlMnOp' };
    for (const type of PUSH_TEAM_TYPES) {
      const push = pushLink({ type, teamCaseId: ID, stageId: 'p:1', inviteId: 'AbCdEfGhIjKlMnOp' });
      const bellLink = bell(type, data);
      expect(push.split('?')[0], type).toBe(bellLink.split('?')[0]);
      if (type === 'shared_removed' || type === 'shared_invited') expect(push).toBe(bellLink);
    }
  });

  it('the support reply opens Home with the chat (there is no bell row for it)', () => {
    expect(pushLink({ type: 'support_reply' })).toBe('/?support=1');
  });
});

describe('where a team case notice leads', () => {
  const ID = 'AbCd_fGh-JkLmNoP';
  it('sends a removal to the shared list, an invitation / joined / activity to the case', () => {
    expect(sharedNoticeLink({ type: 'shared_invited', teamCaseId: ID })).toBe('/cases/shared/' + ID);
    expect(sharedNoticeLink({ type: 'shared_removed', teamCaseId: ID })).toBe('/cases/shared');
    expect(sharedNoticeLink({ type: 'shared_joined', teamCaseId: ID })).toBe('/cases/shared/' + ID);
    expect(sharedNoticeLink({ type: 'shared_activity', teamCaseId: ID })).toBe('/cases/shared/' + ID);
  });

  it('sends a named invitation to the accept screen, not into a case the dentist has not joined', () => {
    expect(sharedNoticeLink({ type: 'shared_invited', teamCaseId: ID, inviteId: 'AbCdEfGhIjKlMnOp' })).toBe('/cases/shared/' + ID + '?invite=AbCdEfGhIjKlMnOp');
    expect(sharedNoticeLink({ type: 'shared_invited', teamCaseId: ID, inviteId: 'bad' })).toBe('/cases/shared/' + ID);
  });

  it('sends "your turn" and "suggested" to the Overview, and a mention to the Journey with that stage comments', () => {
    expect(sharedNoticeLink({ type: 'shared_turn', teamCaseId: ID })).toBe('/cases/shared/' + ID + '?tab=overview');
    expect(sharedNoticeLink({ type: 'shared_suggested', teamCaseId: ID })).toBe('/cases/shared/' + ID + '?tab=overview');
    expect(sharedNoticeLink({ type: 'shared_mention', teamCaseId: ID, stageId: 'p:1' })).toBe('/cases/shared/' + ID + '?tab=journey&comments=p:1');
    expect(sharedNoticeLink({ type: 'shared_mention', teamCaseId: ID, stageId: 'x:abc' })).toBe('/cases/shared/' + ID + '?tab=journey&comments=x:abc');
    // No stage, or a stage id that is not structural, never reaches the address.
    expect(sharedNoticeLink({ type: 'shared_mention', teamCaseId: ID })).toBe('/cases/shared/' + ID + '?tab=journey');
    expect(sharedNoticeLink({ type: 'shared_mention', teamCaseId: ID, stageId: '../x?y' })).toBe('/cases/shared/' + ID + '?tab=journey');
    expect(sharedNoticeLink({ type: 'shared_turn', teamCaseId: '../x' })).toBe('/cases/shared');
  });

  it('carries the stage id of a mention through the notice, and only for a mention', () => {
    const d = { teamCaseId: ID, fromName: 'Sara', stageId: 'p:2' };
    expect(describeNotification({ type: 'shared_mention', data: d }, 'en')).toMatchObject({ type: 'shared_mention', stageId: 'p:2' });
    expect(describeNotification({ type: 'shared_mention', data: { ...d, stageId: 'a b/c' } }, 'en')).toMatchObject({ stageId: null });
    expect(describeNotification({ type: 'shared_mention', data: { teamCaseId: ID } }, 'en')).toMatchObject({ stageId: null });
    expect(describeNotification({ type: 'shared_turn', data: d }, 'en')).toMatchObject({ stageId: null });
    const v = describeNotification({ type: 'shared_mention', data: d }, 'en');
    expect(v.kind === 'shared' && sharedNoticeLink(v)).toBe('/cases/shared/' + ID + '?tab=journey&comments=p:2');
  });

  it('falls back to the list when the id is missing or malformed, and never builds a link from it', () => {
    for (const type of ['shared_invited', 'shared_joined', 'shared_activity'] as const) {
      expect(sharedNoticeLink({ type, teamCaseId: '' })).toBe('/cases/shared');
      expect(sharedNoticeLink({ type, teamCaseId: '../../admin' })).toBe('/cases/shared');
      expect(sharedNoticeLink({ type, teamCaseId: 'short' })).toBe('/cases/shared');
    }
    const v = describeNotification({ type: 'shared_activity', data: { teamCaseId: '../../admin/x', fromName: 'Sara' } }, 'en');
    expect(v.kind === 'shared' && sharedNoticeLink(v)).toBe('/cases/shared');
  });
});
