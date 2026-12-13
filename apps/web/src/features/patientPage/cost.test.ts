import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { planPageCost } from './cost';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

type Quota = LicenceClaims['quota'];
const claims = (over: { quota?: Partial<Quota>; wallet?: LicenceClaims['wallet']; patientPages?: LicenceClaims['patientPages'] | null } = {}): LicenceClaims =>
  ({
    v: 2,
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...over.quota },
    wallet: over.wallet ?? { balance: 0, pricePerCase: 1000, enabled: true },
    ...(over.patientPages === null ? {} : { patientPages: over.patientPages ?? { free: 2, freeLeft: 2 } }),
  }) as unknown as LicenceClaims;

const fresh = {};
const plan = (c: LicenceClaims, over: { patientPage?: unknown; patientPageCharge?: unknown } = fresh, pending = 0) => planPageCost(c, over as never, pending, NOW);
const onPlan = (limit: number | null, used: number, extra: Partial<Quota> = {}) => ({ isTrial: false, monthlyLimit: limit, usedThisPeriod: used, periodStart: NOW - DAY, periodEnd: NOW + 20 * DAY, ...extra });

describe('planPageCost: what the first page of a case will cost', () => {
  it('the dentist\'s first free pages come first, and say how many are left after this one', () => {
    expect(plan(claims({ patientPages: { free: 2, freeLeft: 2 } }))).toEqual({ kind: 'free', total: 2, leftAfter: 1 });
    expect(plan(claims({ patientPages: { free: 2, freeLeft: 1 } }))).toEqual({ kind: 'free', total: 2, leftAfter: 0 });
    // free pages are used before the plan, the pack and the wallet, whatever the dentist has
    expect(plan(claims({ quota: onPlan(10, 0, { bonusRemaining: 3 }), wallet: { balance: 5000, pricePerCase: 1000, enabled: true } }))).toMatchObject({ kind: 'free' });
  });

  it('when none are left it is one case from the same sources, in the same order, as an export (trial, plan, pack, wallet)', () => {
    const none = { free: 2, freeLeft: 0 };
    expect(plan(claims({ patientPages: none }))).toEqual({ kind: 'charge', source: 'trial', price: 0, unlimited: false, leftAfter: 2 });
    expect(plan(claims({ patientPages: none, quota: { trialUsed: 2 } }))).toMatchObject({ source: 'trial', leftAfter: 0 });
    expect(plan(claims({ patientPages: none, quota: onPlan(10, 1) }))).toEqual({ kind: 'charge', source: 'plan', price: 0, unlimited: false, leftAfter: 8 });
    expect(plan(claims({ patientPages: none, quota: onPlan(10, 10, { bonusRemaining: 4 }) }))).toMatchObject({ source: 'bonus', leftAfter: 3 });
    expect(plan(claims({ patientPages: none, quota: onPlan(10, 10), wallet: { balance: 2500, pricePerCase: 1000, enabled: true } }))).toEqual({ kind: 'charge', source: 'wallet', price: 1000, unlimited: false, leftAfter: null });
    expect(plan(claims({ patientPages: none, quota: onPlan(null, 4) }))).toEqual({ kind: 'charge', source: 'plan', price: 0, unlimited: true, leftAfter: null });
  });

  it('an old licence card without the free-page numbers is forecast as a normal charge (the server still decides)', () => {
    expect(plan(claims({ patientPages: null }))).toMatchObject({ kind: 'charge', source: 'trial' });
  });

  it('nothing covers it: blocked, with the reason the export would give', () => {
    const none = { free: 2, freeLeft: 0 };
    expect(plan(claims({ patientPages: none, quota: { trialUsed: 3 } }))).toEqual({ kind: 'blocked', reason: 'trial_exhausted' });
    expect(plan(claims({ patientPages: none, quota: onPlan(10, 10) }))).toEqual({ kind: 'blocked', reason: 'limit_reached' });
    expect(plan(claims({ patientPages: none, quota: onPlan(10, 10), wallet: { balance: 999, pricePerCase: 1000, enabled: true } }))).toEqual({ kind: 'blocked', reason: 'limit_reached' });
  });

  it('cases an old app queued but the card does not include yet count against the dentist', () => {
    const none = { free: 2, freeLeft: 0 };
    expect(plan(claims({ patientPages: none, quota: { trialUsed: 2 } }), fresh, 1)).toEqual({ kind: 'blocked', reason: 'trial_exhausted' });
  });

  it('once the case\'s page is paid for (it exists, or it was made and stopped, or it is an old page) nothing is forecast, whatever the licence says', () => {
    const broke = claims({ patientPages: { free: 2, freeLeft: 0 }, quota: { trialUsed: 3 } });
    expect(plan(broke, { patientPageCharge: { chargedAt: 5 } })).toEqual({ kind: 'paid' });
    expect(plan(broke, { patientPage: { id: 'x' } })).toEqual({ kind: 'paid' });
    expect(plan(broke, { patientPageCharge: { legacy: true } })).toEqual({ kind: 'paid' });
  });

  it('a licence card with no quota numbers forecasts nothing', () => {
    expect(planPageCost(null, fresh as never, 0, NOW)).toEqual({ kind: 'open' });
    expect(planPageCost({ v: 2 } as unknown as LicenceClaims, fresh as never, 0, NOW)).toEqual({ kind: 'open' });
  });
});
