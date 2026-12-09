import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { effectiveCharge, isPatientLocked, newerCharge } from '@/domain/charge';
import { asksServerWhenBlocked, chargeAfterExport, planExport, planForCase, type ExportPlanInput } from './charge';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_780_000_000_000;

function claims(over: Partial<LicenceClaims> = {}, quota: Partial<LicenceClaims['quota']> = {}): LicenceClaims {
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...quota },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: NOW + DAY,
    serverTime: NOW,
    iat: 0,
    exp: 0,
    ...over,
  };
}

const input = (over: Partial<ExportPlanInput> = {}): ExportPlanInput => ({ claims: claims(), countRule: 'export', charge: null, pendingLocal: 0, now: NOW, currentHashes: null, ...over });

const HASHES = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f'];
const charged = (daysAgo: number, cycle = 1) => ({ cycle, chargedAt: NOW - daysAgo * DAY, photoHashes: HASHES });

describe('planExport', () => {
  it('never blocks or charges with an old licence card (no quota numbers)', () => {
    expect(planExport(input({ claims: null }))).toEqual({ kind: 'open' });
    expect(planExport(input({ claims: { ...claims(), quota: undefined } as unknown as LicenceClaims }))).toEqual({ kind: 'open' });
  });

  it('a case that was never charged is charged on its first export even when cases count on creation (created offline)', () => {
    expect(planExport(input({ countRule: 'create' }))).toMatchObject({ kind: 'charge', cycle: 1, reason: 'first' });
  });

  it('a first export uses a free trial case, then the wallet, then it is blocked', () => {
    expect(planExport(input())).toMatchObject({ kind: 'charge', cycle: 1, reason: 'first', source: 'trial', price: 0 });
    const spent = claims({ wallet: { balance: 1000, pricePerCase: 500, enabled: true } }, { trialUsed: 3 });
    expect(planExport(input({ claims: spent }))).toMatchObject({ kind: 'charge', source: 'wallet', price: 500 });
    expect(planExport(input({ claims: spent, pendingLocal: 2 }))).toMatchObject({ kind: 'blocked', reason: 'trial_exhausted', canTopUp: true });
    expect(planExport(input({ claims: claims({}, { trialUsed: 3 }) }))).toMatchObject({ kind: 'blocked', canTopUp: false });
  });

  it('a subscriber uses the plan, then extra packs, then the wallet; an unlimited plan says so', () => {
    const plan = claims({ plan: { id: 'basic', name: 'Basic', billing: 'monthly' }, wallet: { balance: 500, pricePerCase: 500, enabled: true } }, { isTrial: false, monthlyLimit: 2, usedThisPeriod: 1, periodStart: NOW - DAY, periodEnd: NOW + DAY, bonusRemaining: 1 });
    expect([0, 1, 2, 3].map((p) => (planExport(input({ claims: plan, pendingLocal: p })) as { source?: string; kind: string }).source ?? 'blocked')).toEqual(['plan', 'bonus', 'wallet', 'blocked']);
    const unlimited = claims({}, { isTrial: false, monthlyLimit: null });
    expect(planExport(input({ claims: unlimited }))).toMatchObject({ kind: 'charge', source: 'plan', unlimited: true });
  });

  it('a re-export inside the free window is free until the window ends', () => {
    expect(planExport(input({ charge: charged(10) }))).toEqual({ kind: 'free', until: NOW + 20 * DAY });
    expect(planExport(input({ charge: charged(30) }))).toMatchObject({ kind: 'free' });
  });

  it('after the window it is a new cycle "window_expired"', () => {
    expect(planExport(input({ charge: charged(31, 2) }))).toMatchObject({ kind: 'charge', cycle: 3, reason: 'window_expired', source: 'trial' });
  });

  it('the owner\'s window and threshold come from the licence card', () => {
    const c = claims({ credits: { freeWindowDays: 7, photoChangeThresholdPct: 25 } });
    expect(planExport(input({ claims: c, charge: charged(8) }))).toMatchObject({ reason: 'window_expired' });
    const oneOfFourReplaced = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '5a5a5a5a5a5a5a5a'];
    expect(planExport(input({ claims: c, charge: charged(2), currentHashes: oneOfFourReplaced }))).toMatchObject({ kind: 'charge', reason: 'photos_replaced', cycle: 2 });
    expect(planExport(input({ charge: charged(2), currentHashes: oneOfFourReplaced }))).toMatchObject({ kind: 'free' });
  });

  it('most photos replaced inside the window is a new cycle "photos_replaced"; fixes and extra shots stay free; unreadable photos are not judged', () => {
    const half = ['0000000000000000', 'ffffffffffffffff', '5a5a5a5a5a5a5a5a', '3c3c3c3c3c3c3c3c'];
    expect(planExport(input({ charge: charged(3), currentHashes: half }))).toMatchObject({ kind: 'charge', cycle: 2, reason: 'photos_replaced' });
    expect(planExport(input({ charge: charged(3), currentHashes: [...HASHES, '5a5a5a5a5a5a5a5a'] }))).toMatchObject({ kind: 'free' });
    expect(planExport(input({ charge: charged(3), currentHashes: null }))).toMatchObject({ kind: 'free' });
    expect(planExport(input({ charge: { cycle: 1, chargedAt: NOW - DAY, photoHashes: [] }, currentHashes: half }))).toMatchObject({ kind: 'free' });
  });

  it('a new cycle is blocked when nothing covers it, and says why', () => {
    const empty = claims({}, { trialUsed: 3 });
    expect(planExport(input({ claims: empty, charge: charged(40) }))).toMatchObject({ kind: 'blocked', chargeReason: 'window_expired', cycle: 2 });
  });
});

describe('asksServerWhenBlocked', () => {
  it('only a used-up plan allowance is sent to the server; a used-up trial, a free re-export and a charge are not blocks', () => {
    const plan = claims({ plan: { id: 'pro', name: 'Pro', billing: 'monthly' } }, { isTrial: false, monthlyLimit: 3, usedThisPeriod: 3, periodEnd: NOW + DAY });
    expect(asksServerWhenBlocked(planExport(input({ claims: plan })))).toBe(true);
    expect(asksServerWhenBlocked(planExport(input({ claims: claims({}, { trialUsed: 3 }) })))).toBe(false);
    expect(asksServerWhenBlocked(planExport(input({ claims: plan, charge: charged(2) })))).toBe(false);
    expect(asksServerWhenBlocked(planExport(input()))).toBe(false);
  });
});

describe('case charge memory', () => {
  it('an older case that was counted is treated as cycle 1 charged when it was counted, without photo memory', () => {
    expect(effectiveCharge({ countedAt: NOW - 5 * DAY })).toEqual({ cycle: 1, chargedAt: NOW - 5 * DAY, photoHashes: [] });
    expect(effectiveCharge({ countedAt: null })).toBeNull();
    const c = charged(1, 2);
    expect(effectiveCharge({ charge: c, countedAt: 5 })).toBe(c);
    expect(planForCase({ countedAt: NOW - 40 * DAY }, { claims: claims(), countRule: 'export', pendingLocal: 0, now: NOW, currentHashes: HASHES })).toMatchObject({ reason: 'window_expired', cycle: 2 });
  });
  it('the patient is locked after the first paid export', () => {
    expect(isPatientLocked({ countedAt: null })).toBe(false);
    expect(isPatientLocked({ countedAt: 5 })).toBe(true);
    expect(isPatientLocked({ charge: charged(1) })).toBe(true);
  });
  it('the newest cycle always wins', () => {
    const a = charged(5, 1);
    const b = charged(1, 2);
    expect(newerCharge(a, b)).toBe(b);
    expect(newerCharge(b, a)).toBe(b);
    expect(newerCharge(null, a)).toBe(a);
    expect(newerCharge(a, null)).toBe(a);
    expect(newerCharge(undefined, undefined)).toBeNull();
    expect(chargeAfterExport(2, NOW, ['x'])).toEqual({ cycle: 2, chargedAt: NOW, photoHashes: ['x'] });
  });
});
