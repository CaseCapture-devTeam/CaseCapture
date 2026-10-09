import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { planShareCost } from './charge';

const DAY = 86_400_000;
const NOW = 1_780_000_000_000;
const claims = (quota: Partial<LicenceClaims['quota']> = {}, over: Partial<LicenceClaims> = {}): LicenceClaims =>
  ({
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
  }) as LicenceClaims;

describe('planShareCost (the forecast above "Create link")', () => {
  it('a case never charged: the first link uses one case from the usual source, like a first export', () => {
    expect(planShareCost({ charge: null, countedAt: null }, claims(), 0, NOW)).toMatchObject({ kind: 'charge', cycle: 1, reason: 'first', source: 'trial' });
    expect(planShareCost({ charge: null, countedAt: null }, claims({ trialUsed: 3 }, { wallet: { balance: 900, pricePerCase: 500, enabled: true } }), 0, NOW)).toMatchObject({ kind: 'charge', source: 'wallet', price: 500 });
  });

  it('nothing covers it: blocked, with the reason', () => {
    expect(planShareCost({ charge: null, countedAt: null }, claims({ trialUsed: 3 }), 0, NOW)).toMatchObject({ kind: 'blocked', reason: 'trial_exhausted' });
  });

  it('a charged case (a charge memory, or only a counted time from an older app) says nothing, even when its free window is over', () => {
    expect(planShareCost({ charge: { cycle: 1, chargedAt: NOW - DAY, photoHashes: [] }, countedAt: null }, claims(), 0, NOW)).toEqual({ kind: 'none' });
    expect(planShareCost({ charge: null, countedAt: NOW - 90 * DAY }, claims(), 0, NOW)).toEqual({ kind: 'none' });
    expect(planShareCost({ charge: { cycle: 1, chargedAt: NOW - 90 * DAY, photoHashes: [] }, countedAt: NOW - 90 * DAY }, claims(), 0, NOW)).toEqual({ kind: 'none' });
  });

  it('an old licence card (no quota numbers) or no card says nothing', () => {
    expect(planShareCost({ charge: null, countedAt: null }, null, 0, NOW)).toEqual({ kind: 'none' });
    expect(planShareCost({ charge: null, countedAt: null }, { ...claims(), quota: undefined } as unknown as LicenceClaims, 0, NOW)).toEqual({ kind: 'none' });
  });
});
