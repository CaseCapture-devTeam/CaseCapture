import { describe, expect, it } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { effectiveWalletBalance } from './wallet';

const NOW = 1_780_000_000_000;
const card = (balance: number, trialUsed: number, withWallet = true): LicenceClaims =>
  ({
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed, isTrial: true },
    ...(withWallet ? { wallet: { balance, pricePerCase: 500, enabled: true } } : {}),
  }) as unknown as LicenceClaims;

describe('effectiveWalletBalance', () => {
  it('is null without a wallet on the card', () => {
    expect(effectiveWalletBalance(card(0, 0, false), 0, NOW)).toBeNull();
    expect(effectiveWalletBalance(null, 0, NOW)).toBeNull();
  });
  it('takes off only the pending charges that were paid from the wallet (free trial cases first)', () => {
    expect(effectiveWalletBalance(card(2000, 3), 0, NOW)).toBe(2000);
    expect(effectiveWalletBalance(card(2000, 3), 2, NOW)).toBe(1000);
    expect(effectiveWalletBalance(card(2000, 1), 3, NOW)).toBe(1500); // 2 free trial cases, then 1 from the wallet
  });
  it('the balance never shows below what is left: an uncovered legacy charge takes nothing', () => {
    expect(effectiveWalletBalance(card(500, 3), 2, NOW)).toBe(0);
  });
});
