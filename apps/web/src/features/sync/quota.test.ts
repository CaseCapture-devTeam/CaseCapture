import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { allowedFormats, decideCreate, decideExport, quotaSummary } from './quota';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

function claims(over: { quota?: Partial<LicenceClaims['quota']>; countRule?: 'export' | 'create'; features?: Partial<LicenceClaims['features']> } = {}): LicenceClaims {
  return {
    v: 2,
    sub: 'u1',
    name: 'Dr Mona',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: true, branding: false, driveBackup: false, templates: false, ...over.features },
    quota: {
      monthlyLimit: null,
      usedThisPeriod: 0,
      periodStart: 0,
      periodEnd: 0,
      bonusRemaining: 0,
      trialLimit: 3,
      trialUsed: 0,
      isTrial: true,
      ...over.quota,
    },
    subscriptionEnd: null,
    countRule: over.countRule ?? 'export',
    offlineUntil: NOW + 14 * DAY,
    serverTime: NOW,
    iat: 0,
    exp: 0,
  } as LicenceClaims;
}
const fresh = { countedAt: null };

describe('export gate', () => {
  it('lets a trial case through while free cases remain', () => {
    const r = decideExport(claims({ quota: { trialUsed: 2 } }), fresh, 0, NOW);
    expect(r).toMatchObject({ allowed: true, remaining: 1, why: 'ok' });
  });

  it('blocks a new case once the free cases are used up', () => {
    expect(decideExport(claims({ quota: { trialUsed: 3 } }), fresh, 0, NOW)).toEqual({ allowed: false, remaining: 0, reason: 'trial_exhausted' });
  });

  it('counts cases already counted on this device but not yet on the card (pending outbox)', () => {
    const c = claims({ quota: { trialUsed: 1 } });
    expect(decideExport(c, fresh, 1, NOW).allowed).toBe(true); // 1 + 1 < 3
    expect(decideExport(c, fresh, 2, NOW)).toMatchObject({ allowed: false, reason: 'trial_exhausted' }); // 1 + 2 = 3
  });

  it('never blocks a case that was already counted, even when nothing is left', () => {
    const r = decideExport(claims({ quota: { trialUsed: 3 } }), { countedAt: NOW - DAY }, 5, NOW);
    expect(r).toMatchObject({ allowed: true, why: 'already_counted' });
  });

  it('a card without quota numbers (old card) never blocks', () => {
    const oldCard = { ...claims(), quota: undefined } as unknown as LicenceClaims;
    expect(decideExport(oldCard, fresh, 0, NOW)).toMatchObject({ allowed: true, why: 'no_quota' });
    expect(decideExport(null, fresh, 0, NOW)).toMatchObject({ allowed: true, why: 'no_quota' });
  });

  it('monthly plans: allowance plus extra-pack cases, minus used and pending', () => {
    const plan = claims({ quota: { isTrial: false, monthlyLimit: 20, usedThisPeriod: 19, bonusRemaining: 0, periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY } });
    expect(decideExport(plan, fresh, 0, NOW)).toMatchObject({ allowed: true, remaining: 1 });
    expect(decideExport(plan, fresh, 1, NOW)).toEqual({ allowed: false, remaining: 0, reason: 'limit_reached' });
    const withPack = claims({ quota: { isTrial: false, monthlyLimit: 20, usedThisPeriod: 20, bonusRemaining: 5, periodStart: NOW - DAY, periodEnd: NOW + DAY } });
    expect(decideExport(withPack, fresh, 4, NOW).allowed).toBe(true);
    expect(decideExport(withPack, fresh, 5, NOW).allowed).toBe(false);
  });

  it('a period that already ended counts as unused; unlimited plans always pass', () => {
    const ended = claims({ quota: { isTrial: false, monthlyLimit: 20, usedThisPeriod: 20, periodStart: NOW - 40 * DAY, periodEnd: NOW - DAY } });
    expect(decideExport(ended, fresh, 0, NOW).allowed).toBe(true);
    const unlimited = claims({ quota: { isTrial: false, monthlyLimit: null } });
    expect(decideExport(unlimited, fresh, 999, NOW)).toMatchObject({ allowed: true, remaining: null });
  });

  it('does nothing when cases are counted on creation instead', () => {
    const c = claims({ countRule: 'create', quota: { trialUsed: 3 } });
    expect(decideExport(c, fresh, 0, NOW)).toMatchObject({ allowed: true, why: 'other_rule' });
  });
});

describe('create gate', () => {
  it('only applies when cases are counted on creation', () => {
    const used = { trialUsed: 3 };
    expect(decideCreate(claims({ countRule: 'export', quota: used }), 0, NOW)).toMatchObject({ allowed: true, why: 'other_rule' });
    expect(decideCreate(claims({ countRule: 'create', quota: used }), 0, NOW)).toMatchObject({ allowed: false, reason: 'trial_exhausted' });
    expect(decideCreate(claims({ countRule: 'create', quota: { trialUsed: 2 } }), 0, NOW).allowed).toBe(true);
    expect(decideCreate(claims({ countRule: 'create', quota: { trialUsed: 2 } }), 1, NOW).allowed).toBe(false);
  });
});

describe('quotaSummary / allowedFormats', () => {
  it('summarises trial, monthly and unlimited plans for the chip', () => {
    expect(quotaSummary(claims({ quota: { trialUsed: 1 } }), 0, NOW)).toEqual({ kind: 'trial', left: 2, total: 3 });
    expect(quotaSummary(claims({ quota: { trialUsed: 1 } }), 1, NOW)).toEqual({ kind: 'trial', left: 1, total: 3 });
    const plan = claims({ quota: { isTrial: false, monthlyLimit: 20, usedThisPeriod: 8, periodEnd: NOW + DAY } });
    expect(quotaSummary(plan, 0, NOW)).toEqual({ kind: 'month', left: 12, total: 20 });
    expect(quotaSummary(claims({ quota: { isTrial: false, monthlyLimit: null } }), 0, NOW)).toEqual({ kind: 'unlimited' });
    expect(quotaSummary(null, 0, NOW)).toBeNull();
  });

  it('a yearly pool says "year" and counts the whole pool; an old card without the field stays monthly', () => {
    const pool = claims({ quota: { isTrial: false, monthlyLimit: 180, usedThisPeriod: 30, periodEnd: NOW + 200 * DAY, period: 'year' } });
    expect(quotaSummary(pool, 0, NOW)).toEqual({ kind: 'year', left: 150, total: 180 });
    expect(quotaSummary(pool, 2, NOW)).toEqual({ kind: 'year', left: 148, total: 180 });
    const old = claims({ quota: { isTrial: false, monthlyLimit: 180, usedThisPeriod: 30, periodEnd: NOW + 200 * DAY } });
    expect(quotaSummary(old, 0, NOW)).toEqual({ kind: 'month', left: 150, total: 180 });
    expect(quotaSummary(claims({ quota: { isTrial: false, monthlyLimit: null, period: 'year' } }), 0, NOW)).toEqual({ kind: 'unlimited' });
  });

  it('allows every format when the card does not say', () => {
    expect(allowedFormats(null)).toEqual(['pptx', 'pdf', 'html']);
    expect(allowedFormats(claims({ features: { formats: ['pptx'] } }))).toEqual(['pptx']);
  });
});
