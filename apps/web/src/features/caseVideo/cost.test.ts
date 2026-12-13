import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { planCleanCost, planVideoCost } from './cost';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

type Quota = LicenceClaims['quota'];
const claims = (over: { quota?: Partial<Quota>; wallet?: LicenceClaims['wallet']; videos?: LicenceClaims['videos'] | null } = {}): LicenceClaims =>
  ({
    v: 2,
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...over.quota },
    wallet: over.wallet ?? { balance: 0, pricePerCase: 500, enabled: true },
    ...(over.videos === null ? {} : { videos: over.videos ?? { free: 1, freeLeft: 1 } }),
  }) as unknown as LicenceClaims;

const plan = (c: LicenceClaims | null, over: object = {}) => planVideoCost(c, over as never, NOW);
const onPlan = (limit: number | null, used: number, extra: Partial<Quota> = {}) => ({ isTrial: false, monthlyLimit: limit, usedThisPeriod: used, periodStart: NOW - DAY, periodEnd: NOW + 20 * DAY, ...extra });
const none = { free: 1, freeLeft: 0 };

describe('planVideoCost: what the video of a case will cost', () => {
  it('the first video is free, and says how many free ones are left after it', () => {
    expect(plan(claims({ videos: { free: 1, freeLeft: 1 } }))).toEqual({ kind: 'free', total: 1, leftAfter: 0 });
    expect(plan(claims({ videos: { free: 3, freeLeft: 3 } }))).toEqual({ kind: 'free', total: 3, leftAfter: 2 });
    // before the plan, the pack and the wallet, whatever the dentist has
    expect(plan(claims({ quota: onPlan(10, 0, { bonusRemaining: 3 }), wallet: { balance: 5000, pricePerCase: 500, enabled: true } }))).toMatchObject({ kind: 'free' });
  });

  it('when the free one is used it is one case from the same sources, in the same order, as an export: trial, plan, pack, wallet', () => {
    expect(plan(claims({ videos: none }))).toEqual({ kind: 'charge', source: 'trial', price: 0, unlimited: false, leftAfter: 2 });
    expect(plan(claims({ videos: none, quota: onPlan(10, 1) }))).toMatchObject({ kind: 'charge', source: 'plan', leftAfter: 8 });
    expect(plan(claims({ videos: none, quota: onPlan(10, 10, { bonusRemaining: 2 }) }))).toMatchObject({ source: 'bonus', leftAfter: 1 });
    expect(plan(claims({ videos: none, quota: onPlan(10, 10), wallet: { balance: 1000, pricePerCase: 500, enabled: true } }))).toEqual({ kind: 'charge', source: 'wallet', price: 500, unlimited: false, leftAfter: null });
    expect(plan(claims({ videos: none, quota: onPlan(null, 4) }))).toMatchObject({ source: 'plan', unlimited: true, leftAfter: null });
  });

  it('is blocked when nothing covers it, and says which stop it is', () => {
    expect(plan(claims({ videos: none, quota: onPlan(10, 10) }))).toEqual({ kind: 'blocked', reason: 'limit_reached' });
    expect(plan(claims({ videos: none, quota: { trialUsed: 3 } }))).toEqual({ kind: 'blocked', reason: 'trial_exhausted' });
  });

  it('a case that is already paid for is free to make again, whatever the licence says', () => {
    expect(plan(claims({ videos: none, quota: onPlan(10, 10) }), { videoCharge: { chargedAt: 5 } })).toEqual({ kind: 'paid' });
    expect(plan(null, { videoCharge: { chargedAt: 5 } })).toEqual({ kind: 'paid' });
  });

  it('a charge memory without a time is no memory', () => {
    expect(plan(claims(), { videoCharge: {} })).toMatchObject({ kind: 'free' });
  });

  it('the sample is free and marked, charges nothing, needs nothing', () => {
    expect(plan(claims({ videos: none, quota: onPlan(10, 10) }), { sample: { v: 1, at: 1, story: 'x' } })).toEqual({ kind: 'sample' });
    expect(plan(null, { sample: { v: 1, at: 1, story: 'x' } })).toEqual({ kind: 'sample' });
  });

  it('an old licence card with no quota numbers forecasts nothing (the server decides)', () => {
    expect(plan(null)).toEqual({ kind: 'open' });
    expect(plan({ v: 2 } as unknown as LicenceClaims)).toEqual({ kind: 'open' });
  });

  it('a card from before videos existed (no `videos` field) falls back to the normal sources', () => {
    expect(plan(claims({ videos: null }))).toMatchObject({ kind: 'charge', source: 'trial' });
  });
});

describe('planCleanCost: what removing the CaseCapture line will cost', () => {
  const clean = (c: LicenceClaims | null, over: object = {}, alsoPaysVideo = false) => planCleanCost(c, over as never, NOW, alsoPaysVideo);

  it('has no free first one: a dentist whose free video is unused still pays a case, from the same sources in the same order', () => {
    const free = { free: 1, freeLeft: 1 };
    expect(clean(claims({ videos: free }))).toEqual({ kind: 'charge', source: 'trial', price: 0, unlimited: false, leftAfter: 2 });
    expect(clean(claims({ videos: free, quota: onPlan(10, 1) }))).toMatchObject({ kind: 'charge', source: 'plan', leftAfter: 8 });
    expect(clean(claims({ quota: onPlan(10, 10, { bonusRemaining: 2 }) }))).toMatchObject({ source: 'bonus', leftAfter: 1 });
    expect(clean(claims({ quota: onPlan(10, 10), wallet: { balance: 1000, pricePerCase: 500, enabled: true } }))).toEqual({ kind: 'charge', source: 'wallet', price: 500, unlimited: false, leftAfter: null });
    expect(clean(claims({ quota: onPlan(null, 4) }))).toMatchObject({ source: 'plan', unlimited: true, leftAfter: null });
  });

  it('comes after the video when the video takes a case too (one case less is left for it)', () => {
    expect(clean(claims({ quota: onPlan(10, 1) }), {}, true)).toMatchObject({ source: 'plan', leftAfter: 7 });
    expect(clean(claims({ quota: onPlan(10, 9) }), {}, true)).toEqual({ kind: 'blocked', reason: 'limit_reached' });
    expect(clean(claims({ quota: onPlan(10, 9) }), {}, false)).toMatchObject({ kind: 'charge', source: 'plan', leftAfter: 0 });
  });

  it('is blocked when nothing covers it, says which stop, and is free for a paid case and for the sample', () => {
    expect(clean(claims({ quota: onPlan(10, 10) }))).toEqual({ kind: 'blocked', reason: 'limit_reached' });
    expect(clean(claims({ quota: { trialUsed: 3 } }))).toEqual({ kind: 'blocked', reason: 'trial_exhausted' });
    expect(clean(claims({ quota: { trialUsed: 3 } }), { videoCleanCharge: { chargedAt: 5 } })).toEqual({ kind: 'paid' });
    expect(clean(claims({ quota: { trialUsed: 3 } }), { sample: { v: 1, at: 1, story: 'cosmetic' } })).toEqual({ kind: 'sample' });
    expect(clean(null)).toEqual({ kind: 'open' });
    // the video's own memory is not this one
    expect(clean(claims({ quota: { trialUsed: 3 } }), { videoCharge: { chargedAt: 5 } })).toEqual({ kind: 'blocked', reason: 'trial_exhausted' });
  });
});
