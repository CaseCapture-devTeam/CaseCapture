import { describe, expect, it } from 'vitest';
import type { LevelTier } from './settings.js';
import { DEFAULT_CREDITS_SETTINGS, DEFAULT_ENGAGEMENT_SETTINGS, LEVEL_IDS, creditsSettingsSchema, engagementSettingsPutSchema, engagementSettingsSchema, levelFor, settingsGroupSchemas } from './settings.js';
import { paymentPreviewSchema, paymentRequestFieldsSchema } from './billing.js';
import { syncEventSchema } from './events.js';
import { casesLeft, creditsBreakdown, creditsOf, ledgerBalance, nextChargeSource, topupBonus, topupCredit, walletAdjustSchema } from './wallet.js';
import type { LicenceClaims } from './licence.js';

const TIERS = [
  { pay: 10_000, bonus: 1_000 },
  { pay: 25_000, bonus: 4_000 },
  { pay: 50_000, bonus: 10_000 },
]; // the former default tiers: 10000 -> 1000, 25000 -> 4000, 50000 -> 10000

describe('topupBonus / topupCredit', () => {
  it('gives the bonus of the highest tier reached, exactly at the boundary', () => {
    expect(topupBonus(0, TIERS)).toBe(0);
    expect(topupBonus(9_999, TIERS)).toBe(0);
    expect(topupBonus(10_000, TIERS)).toBe(1_000);
    expect(topupBonus(24_999, TIERS)).toBe(1_000);
    expect(topupBonus(25_000, TIERS)).toBe(4_000);
    expect(topupBonus(49_999, TIERS)).toBe(4_000);
    expect(topupBonus(50_000, TIERS)).toBe(10_000);
    expect(topupBonus(1_000_000, TIERS)).toBe(10_000);
  });
  it('does not need sorted tiers and copes with none', () => {
    expect(topupBonus(30_000, [...TIERS].reverse())).toBe(4_000);
    expect(topupBonus(30_000, [])).toBe(0);
  });
  it('matches the owner examples: pay 100 get 110, pay 250 get 290, pay 500 get 600 (EGP)', () => {
    expect(topupCredit(10_000, TIERS).total).toBe(11_000);
    expect(topupCredit(25_000, TIERS).total).toBe(29_000);
    expect(topupCredit(50_000, TIERS).total).toBe(60_000);
    expect(topupCredit(25_000, TIERS)).toEqual({ amount: 25_000, bonus: 4_000, total: 29_000 });
  });
});

describe('casesLeft / ledgerBalance', () => {
  it('counts whole cases and never a negative number', () => {
    expect(casesLeft(2_600, 500)).toBe(5);
    expect(casesLeft(499, 500)).toBe(0);
    expect(casesLeft(-300, 500)).toBe(0);
    expect(casesLeft(1000, 0)).toBe(0);
  });
  it('the balance is the sum of the signed ledger amounts', () => {
    expect(ledgerBalance([{ amount: 25_000 }, { amount: 4_000 }, { amount: -500 }, { amount: -500 }, { amount: 250 }])).toBe(28_250);
    expect(ledgerBalance([])).toBe(0);
  });
});

describe('credits settings', () => {
  it('accepts the defaults and rejects bad values', () => {
    expect(creditsSettingsSchema.safeParse(DEFAULT_CREDITS_SETTINGS).success).toBe(true);
    expect(settingsGroupSchemas.credits).toBe(creditsSettingsSchema);
    const ok = (patch: Record<string, unknown>) => creditsSettingsSchema.safeParse({ ...DEFAULT_CREDITS_SETTINGS, ...patch }).success;
    expect(ok({ pricePerCase: 0 })).toBe(false);
    expect(ok({ pricePerCase: 1.5 })).toBe(false);
    expect(ok({ minTopup: 99 })).toBe(false);
    expect(ok({ freeWindowDays: 0 })).toBe(false);
    expect(ok({ freeWindowDays: 366 })).toBe(false);
    expect(ok({ photoChangeThresholdPct: 0 })).toBe(false);
    expect(ok({ photoChangeThresholdPct: 101 })).toBe(false);
    expect(ok({ tiers: [{ pay: 5, bonus: 1 }, { pay: 5, bonus: 2 }] })).toBe(false);
    expect(ok({ tiers: [{ pay: 9, bonus: 1 }, { pay: 5, bonus: 2 }] })).toBe(false);
    expect(ok({ tiers: [{ pay: 5, bonus: -1 }] })).toBe(false);
    expect(ok({ tiers: [] })).toBe(true);
    expect(ok({ extra: 1 })).toBe(false);
  });

  it('the Egypt defaults: 20 EGP per case, 50 EGP free on a 500 EGP recharge, recharge from 100 EGP, chips 100 / 200 / 500 EGP', () => {
    expect(DEFAULT_CREDITS_SETTINGS).toMatchObject({ pricePerCase: 2000, tiers: [{ pay: 50_000, bonus: 5000 }], minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], freeWindowDays: 30, photoChangeThresholdPct: 50 });
    // 500 EGP + 50 EGP free = 27 whole cases, 2 of them free.
    expect(creditsBreakdown(50_000, topupBonus(50_000, DEFAULT_CREDITS_SETTINGS.tiers), DEFAULT_CREDITS_SETTINGS.pricePerCase)).toEqual({ credits: 27, free: 2 });
  });

  it('suggested amounts: 1-6, ascending, none below the minimum', () => {
    const ok = (patch: Record<string, unknown>) => creditsSettingsSchema.safeParse({ ...DEFAULT_CREDITS_SETTINGS, minTopup: 5000, ...patch }).success;
    expect(ok({ topupAmounts: [5000] })).toBe(true);
    expect(ok({ topupAmounts: [5000, 6000, 7000, 8000, 9000, 10_000] })).toBe(true);
    expect(ok({ topupAmounts: [] })).toBe(false);
    expect(ok({ topupAmounts: [5000, 6000, 7000, 8000, 9000, 10_000, 11_000] })).toBe(false);
    expect(ok({ topupAmounts: [10_000, 5000] })).toBe(false);
    expect(ok({ topupAmounts: [5000, 5000] })).toBe(false);
    expect(ok({ topupAmounts: [4999, 6000] })).toBe(false);
    expect(ok({ minTopup: 20_000 })).toBe(false);
    expect(ok({ minTopup: 1000, topupAmounts: [1000, 2000] })).toBe(true);
  });
});

describe('engagement settings and levels', () => {
  const tiers = DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers;
  const ok = (v: unknown) => engagementSettingsSchema.safeParse(v).success;

  it('accepts the defaults (Bronze 0/0, Silver 25 -> 2, Gold 100 -> 5) and rejects bad shapes', () => {
    expect(ok(DEFAULT_ENGAGEMENT_SETTINGS)).toBe(true);
    expect(tiers.map((t) => [t.id, t.minCases, t.giftCredits])).toEqual([['bronze', 0, 0], ['silver', 25, 2], ['gold', 100, 5]]);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, celebrations: 1 })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [] } })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [tiers[1]!] } })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [tiers[0]!, tiers[2]!, tiers[1]!] } })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [tiers[0]!, { ...tiers[1]!, id: 'bronze' }] } })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [tiers[0]!, { ...tiers[1]!, id: 'emerald' }] } })).toBe(false);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: false, tiers: [tiers[0]!] } })).toBe(true);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [tiers[0]!, { ...tiers[1]!, giftCredits: -1 }] } })).toBe(false);
    expect(settingsGroupSchemas.engagement).toBe(engagementSettingsSchema);
  });

  it('knows five level ids; the shipped tiers stay the three first ones, and a sixth tier or a repeated id is refused', () => {
    expect(LEVEL_IDS).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
    expect(tiers.map((t) => t.id)).toEqual(['bronze', 'silver', 'gold']);
    const five: LevelTier[] = [...tiers, { id: 'platinum', name: { en: 'Platinum', ar: 'بلاتيني' }, minCases: 250, giftCredits: 8 }, { id: 'diamond', name: { en: 'Diamond', ar: 'ماسي' }, minCases: 500, giftCredits: 12 }];
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: five } })).toBe(true);
    expect(ok({ ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: [...five, { ...tiers[1]!, minCases: 900 }] } })).toBe(false);
    expect(levelFor(250, five)).toMatchObject({ current: { id: 'platinum' }, next: { id: 'diamond' } });
    expect(levelFor(500, five)).toMatchObject({ current: { id: 'diamond' }, next: null });
    expect(levelFor(100, tiers)).toMatchObject({ current: { id: 'gold' }, next: null });
  });

  it('streak and weekly goal: defaults pay nothing, bounds are enforced, a gift must be smaller than the goal, and older stored settings still parse', () => {
    const d = DEFAULT_ENGAGEMENT_SETTINGS;
    expect(d.streak).toEqual({ enabled: true, everyWeeks: 4, giftCredits: 0 });
    expect(d.weeklyGoal).toEqual({ enabled: true, cases: 3, giftCredits: 0 });
    for (const everyWeeks of [2, 12]) expect(ok({ ...d, streak: { ...d.streak, everyWeeks } }), String(everyWeeks)).toBe(true);
    for (const everyWeeks of [1, 13, 2.5, '4']) expect(ok({ ...d, streak: { ...d.streak, everyWeeks } }), String(everyWeeks)).toBe(false);
    for (const giftCredits of [0, 100]) expect(ok({ ...d, streak: { ...d.streak, giftCredits } }), String(giftCredits)).toBe(true);
    for (const giftCredits of [-1, 101, 1.5]) expect(ok({ ...d, streak: { ...d.streak, giftCredits } }), String(giftCredits)).toBe(false);
    expect(ok({ ...d, streak: { ...d.streak, enabled: 'yes' } })).toBe(false);
    expect(ok({ ...d, streak: { ...d.streak, extra: 1 } })).toBe(false);
    for (const cases of [1, 50]) expect(ok({ ...d, weeklyGoal: { enabled: true, cases, giftCredits: 0 } }), String(cases)).toBe(true);
    for (const cases of [0, 51, 1.5]) expect(ok({ ...d, weeklyGoal: { enabled: true, cases, giftCredits: 0 } }), String(cases)).toBe(false);
    expect(ok({ ...d, weeklyGoal: { enabled: true, cases: 3, giftCredits: 2 } })).toBe(true);
    expect(ok({ ...d, weeklyGoal: { enabled: true, cases: 3, giftCredits: 3 } })).toBe(false);
    expect(ok({ ...d, weeklyGoal: { enabled: true, cases: 50, giftCredits: 49 } })).toBe(true);
    // Older stored settings and an older console's save have neither key: both fall back to the defaults.
    const { streak: _s, weeklyGoal: _w, ...old } = d;
    const parsed = engagementSettingsSchema.safeParse(old);
    expect(parsed.success && parsed.data).toEqual(d);
    // The console's PUT body schema leaves a missing key missing (the server then keeps the stored one).
    const put = engagementSettingsPutSchema.safeParse(old);
    expect(put.success && 'streak' in put.data).toBe(false);
    expect(put.success && 'weeklyGoal' in put.data).toBe(false);
    expect(engagementSettingsPutSchema.safeParse({ ...old, weeklyGoal: { enabled: true, cases: 3, giftCredits: 3 } }).success).toBe(false);
    expect(engagementSettingsPutSchema.safeParse({ ...d }).success).toBe(true);
  });

  it('referral, checklist and monthly-summary switches have defaults and are validated', () => {
    expect(DEFAULT_ENGAGEMENT_SETTINGS).toMatchObject({ referrals: { enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export' }, checklist: true, monthlySummary: true });
    const d = DEFAULT_ENGAGEMENT_SETTINGS;
    expect(ok({ ...d, referrals: { ...d.referrals, inviterCredits: 0 } })).toBe(true);
    expect(ok({ ...d, referrals: { ...d.referrals, inviteeCredits: 100 } })).toBe(true);
    expect(ok({ ...d, referrals: { ...d.referrals, inviteeCredits: 101 } })).toBe(false);
    expect(ok({ ...d, referrals: { ...d.referrals, inviterCredits: -1 } })).toBe(false);
    expect(ok({ ...d, referrals: { ...d.referrals, inviterCredits: 2.5 } })).toBe(false);
    expect(ok({ ...d, referrals: { enabled: 'yes', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10 } })).toBe(false);
    // The trigger: one of three, anything else is refused.
    for (const trigger of ['register', 'first_export', 'first_payment']) expect(ok({ ...d, referrals: { ...d.referrals, trigger } })).toBe(true);
    for (const trigger of ['first_case', '', 5, null]) expect(ok({ ...d, referrals: { ...d.referrals, trigger } })).toBe(false);
    // The monthly cap: 0 = no limit, at most 1000, whole numbers only.
    expect(ok({ ...d, referrals: { ...d.referrals, monthlyCap: 0 } })).toBe(true);
    // the share reward: whole free cases 0-100 (0 = off), 1 by default
    expect(d.referrals.shareCredits).toBe(1);
    for (const v of [0, 1, 100]) expect(ok({ ...d, referrals: { ...d.referrals, shareCredits: v } })).toBe(true);
    for (const v of [-1, 101, 1.5, '1', null]) expect(ok({ ...d, referrals: { ...d.referrals, shareCredits: v } })).toBe(false);
    expect(ok({ ...d, referrals: { ...d.referrals, monthlyCap: 1000 } })).toBe(true);
    expect(ok({ ...d, referrals: { ...d.referrals, monthlyCap: 1001 } })).toBe(false);
    expect(ok({ ...d, referrals: { ...d.referrals, monthlyCap: -1 } })).toBe(false);
    expect(ok({ ...d, referrals: { ...d.referrals, monthlyCap: 2.5 } })).toBe(false);
    // Settings saved before the cap existed still read: the cap becomes 10.
    const { monthlyCap: _cap, ...oldReferrals } = d.referrals;
    const parsed = engagementSettingsSchema.safeParse({ ...d, referrals: { ...oldReferrals, inviterCredits: 3, inviteeCredits: 3 } });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.referrals).toEqual({ enabled: true, inviterCredits: 3, inviteeCredits: 3, monthlyCap: 10, trigger: 'first_export', shareCredits: 1 });
    expect(ok({ ...d, checklist: 1 })).toBe(false);
    expect(ok({ ...d, monthlySummary: null })).toBe(false);
    const { referrals: _r, ...withoutReferrals } = d;
    expect(ok(withoutReferrals)).toBe(false);
  });

  it('levelFor gives the highest level reached and the next one', () => {
    expect(levelFor(0, tiers)).toMatchObject({ current: { id: 'bronze' }, next: { id: 'silver' } });
    expect(levelFor(24, tiers).current?.id).toBe('bronze');
    expect(levelFor(25, tiers)).toMatchObject({ current: { id: 'silver' }, next: { id: 'gold' } });
    expect(levelFor(100, tiers)).toMatchObject({ current: { id: 'gold' }, next: null });
    expect(levelFor(5, [])).toEqual({ current: null, next: null });
  });
});

describe('top-up requests', () => {
  it('a preview or form takes the amount as a number or as digits and never an unknown key', () => {
    expect(paymentPreviewSchema.parse({ kind: 'topup', topupAmount: 25_000 })).toEqual({ kind: 'topup', topupAmount: 25_000 });
    const form = { kind: 'topup', topupAmount: '25000', method: 'instapay', senderPhone: '01011112222', transactionRef: 'TX-1', clientRequestId: '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b' };
    expect(paymentRequestFieldsSchema.parse(form)).toMatchObject({ kind: 'topup', topupAmount: 25_000 });
    for (const bad of ['', 'abc', '12.5', '-3', '0', '100000001', '1e3']) expect(paymentRequestFieldsSchema.safeParse({ ...form, topupAmount: bad }).success, bad).toBe(false);
    expect(paymentPreviewSchema.safeParse({ kind: 'topup', topupAmount: 5, amount: 5 }).success).toBe(false);
  });
});

describe('adjustments', () => {
  it('need a non-zero whole amount and a reason of at most 300 characters', () => {
    expect(walletAdjustSchema.safeParse({ amount: -500, reason: 'Correction' }).success).toBe(true);
    expect(walletAdjustSchema.safeParse({ amount: 0, reason: 'x' }).success).toBe(false);
    expect(walletAdjustSchema.safeParse({ amount: 1.5, reason: 'x' }).success).toBe(false);
    expect(walletAdjustSchema.safeParse({ amount: 5, reason: ' ' }).success).toBe(false);
    expect(walletAdjustSchema.safeParse({ amount: 5, reason: 'x'.repeat(301) }).success).toBe(false);
    expect(walletAdjustSchema.safeParse({ amount: 5, reason: 'x'.repeat(300) }).success).toBe(true);
  });
});

describe('charge cycle events', () => {
  const ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
  const CASE = '7a1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
  const counted = (data: object) => ({ id: ID, type: 'case_counted', at: 1_780_000_000_000, data: { caseId: CASE, specialty: 'ortho', ...data } });
  it('cycle and reason must agree; older events without them still pass', () => {
    for (const ok of [{}, { cycle: 1 }, { cycle: 1, reason: 'first' }, { cycle: 2, reason: 'photos_replaced' }, { cycle: 7, reason: 'window_expired' }]) {
      expect(syncEventSchema.safeParse(counted(ok)).success, JSON.stringify(ok)).toBe(true);
    }
    for (const bad of [{ cycle: 2 }, { cycle: 2, reason: 'first' }, { cycle: 1, reason: 'photos_replaced' }, { reason: 'window_expired' }, { cycle: 0 }, { cycle: 1.5 }, { cycle: 2, reason: 'x' }, { cycle: 2, reason: 'photos_replaced', hash: 'a' }]) {
      expect(syncEventSchema.safeParse(counted(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it('an export event may carry its cycle, and nothing else new', () => {
    const exp = (extra: object) => ({
      id: ID,
      type: 'case_exported',
      at: 1_780_000_000_000,
      data: { caseId: CASE, specialty: 'endo', caseTypeIndex: 0, formats: ['pdf'], slideCount: 3, photoCount: 8, ...extra },
    });
    expect(syncEventSchema.safeParse(exp({ cycle: 2 })).success).toBe(true);
    expect(syncEventSchema.safeParse(exp({})).success).toBe(true);
    expect(syncEventSchema.safeParse(exp({ cycle: 0 })).success).toBe(false);
    expect(syncEventSchema.safeParse(exp({ photoHash: 'abc' })).success).toBe(false);
  });
});

describe('nextChargeSource (device side, mirrors the server order)', () => {
  const base = (over: Partial<LicenceClaims['quota']>, wallet?: LicenceClaims['wallet']): Pick<LicenceClaims, 'quota' | 'wallet'> => ({
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...over },
    wallet,
  });
  const NOW = 1_780_000_000_000;
  const W = (balance: number) => ({ balance, pricePerCase: 500, enabled: true });

  it('trial cases first, then the wallet, then blocked', () => {
    expect(nextChargeSource(base({ trialUsed: 2 }, W(1000)), 0, NOW)).toEqual({ source: 'trial', price: 0 });
    expect(nextChargeSource(base({ trialUsed: 3 }, W(1000)), 0, NOW)).toEqual({ source: 'wallet', price: 500 });
    expect(nextChargeSource(base({ trialUsed: 3 }, W(499)), 0, NOW)).toEqual({ source: null, price: 0, reason: 'trial_exhausted' });
    expect(nextChargeSource(base({ trialUsed: 3 }), 0, NOW)).toMatchObject({ source: null });
  });
  it('unsynced local charges are spent through the same order first', () => {
    // 2 free trial cases left, then wallet for 1000 = 2 cases.
    const claims = base({ trialUsed: 1 }, W(1000));
    const seq = [0, 1, 2, 3, 4, 5].map((pending) => nextChargeSource(claims, pending, NOW).source);
    expect(seq).toEqual(['trial', 'trial', 'wallet', 'wallet', null, null]);
  });
  it('a subscriber: plan allowance, then extra packs, then wallet; an expired period counts as unused', () => {
    const plan = { isTrial: false, monthlyLimit: 2, usedThisPeriod: 1, periodStart: NOW - 1000, periodEnd: NOW + 1000, bonusRemaining: 1 };
    expect([0, 1, 2, 3].map((p) => nextChargeSource(base(plan, W(500)), p, NOW).source)).toEqual(['plan', 'bonus', 'wallet', null]);
    expect(nextChargeSource(base({ ...plan, usedThisPeriod: 2, bonusRemaining: 0 }, W(0)), 0, NOW + 5000).source).toBe('plan');
    expect(nextChargeSource(base({ ...plan, monthlyLimit: null }, W(0)), 999, NOW)).toEqual({ source: 'plan', price: 0 });
  });
  it('a card without a wallet (older server) behaves like before', () => {
    expect(nextChargeSource(base({ trialUsed: 3 }), 0, NOW).source).toBeNull();
    expect(nextChargeSource(base({ trialUsed: 0 }), 2, NOW).source).toBe('trial');
  });
});

describe('creditsOf / creditsBreakdown (display only)', () => {
  const PRICE = 500; // EGP 5 per case
  it('is floor(balance / price) for zero and positive balances', () => {
    expect(creditsOf(0, PRICE)).toBe(0);
    expect(creditsOf(499, PRICE)).toBe(0);
    expect(creditsOf(500, PRICE)).toBe(1);
    expect(creditsOf(29_000, PRICE)).toBe(58);
    expect(creditsOf(29_499, PRICE)).toBe(58);
  });
  it('rounds a debt against the dentist: -ceil(|balance| / price)', () => {
    expect(creditsOf(-1, PRICE)).toBe(-1);
    expect(creditsOf(-500, PRICE)).toBe(-1);
    expect(creditsOf(-501, PRICE)).toBe(-2);
    expect(creditsOf(-1_500, PRICE)).toBe(-3);
  });
  it('gives 0 for a missing price or a bad number instead of dividing by zero', () => {
    expect(creditsOf(1_000, 0)).toBe(0);
    expect(creditsOf(-1_000, -5)).toBe(0);
    expect(creditsOf(Number.NaN, PRICE)).toBe(0);
  });
  it('shows a recharge as total credits and how many are free (pay 250 -> 58 credits, 8 free)', () => {
    expect(creditsBreakdown(25_000, 4_000, PRICE)).toEqual({ credits: 58, free: 8 });
    expect(creditsBreakdown(10_000, 1_000, PRICE)).toEqual({ credits: 22, free: 2 });
    expect(creditsBreakdown(10_000, 0, PRICE)).toEqual({ credits: 20, free: 0 });
    expect(creditsBreakdown(10_000, 1_000, 0)).toEqual({ credits: 0, free: 0 });
  });
});
