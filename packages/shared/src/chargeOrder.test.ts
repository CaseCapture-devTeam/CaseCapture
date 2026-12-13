import { describe, expect, it } from 'vitest';
import { selectCharge } from './chargeOrder.js';

describe('selectCharge (shared charge order)', () => {
  it('uses trial, then plan, then bonus, then wallet, then overage', () => {
    expect(selectCharge({ isTrial: true, trialLimit: 1, trialUsed: 0, monthlyLimit: null, usedThisPeriod: 0, periodEnd: 0, bonusRemaining: 0, walletBalance: 100, pricePerCase: 10, now: 0 }).source).toBe('trial');
    expect(selectCharge({ isTrial: true, trialLimit: 1, trialUsed: 1, monthlyLimit: null, usedThisPeriod: 0, periodEnd: 0, bonusRemaining: 0, walletBalance: 100, pricePerCase: 10, now: 0 }).source).toBe('wallet');
    expect(selectCharge({ isTrial: true, trialLimit: 1, trialUsed: 1, monthlyLimit: null, usedThisPeriod: 0, periodEnd: 0, bonusRemaining: 0, walletBalance: 5, pricePerCase: 10, now: 0 })).toMatchObject({ source: null, reason: 'trial_exhausted' });

    const subscriber = { isTrial: false, trialLimit: 0, trialUsed: 0, monthlyLimit: 1, usedThisPeriod: 1, periodEnd: 100, bonusRemaining: 1, walletBalance: 100, pricePerCase: 10, now: 0 };
    expect(selectCharge(subscriber).source).toBe('bonus');
    expect(selectCharge({ ...subscriber, bonusRemaining: 0 }).source).toBe('wallet');
    expect(selectCharge({ ...subscriber, bonusRemaining: 0, walletBalance: 5 }).source).toBeNull();
  });

  it('spends pending legacy charges through the same order first', () => {
    const result = selectCharge({ isTrial: true, trialLimit: 2, trialUsed: 0, monthlyLimit: null, usedThisPeriod: 0, periodEnd: 0, bonusRemaining: 0, walletBalance: 100, pricePerCase: 10, pendingLocal: 2, now: 0 });
    expect(result).toMatchObject({ source: 'wallet', charged: 10 });
  });

  it('resets an expired subscriber period', () => {
    const result = selectCharge({ isTrial: false, trialLimit: 0, trialUsed: 0, monthlyLimit: 1, usedThisPeriod: 1, periodEnd: 10, bonusRemaining: 0, walletBalance: 0, pricePerCase: 10, now: 20 });
    expect(result.source).toBe('plan');
  });
});
