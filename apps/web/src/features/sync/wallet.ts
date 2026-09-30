import { nextChargeSource, type LicenceClaims } from '@casecapture/shared';

/**
 * The wallet balance on the licence card minus what this device has already spent from it (charges that are still
 * waiting in the outbox). Null when the card has no wallet (an older card, or no wallet yet).
 */
export function effectiveWalletBalance(claims: LicenceClaims | null | undefined, pendingLocal: number, now: number): number | null {
  const w = claims?.wallet;
  if (!claims || !w) return null;
  let spent = 0;
  for (let i = 0; i < Math.min(Math.max(0, pendingLocal), 500); i++) {
    const next = nextChargeSource(claims, i, now);
    if (next.source === 'wallet') spent += next.price;
    else if (next.source === null) spent += w.pricePerCase; // an offline overspend still takes the price
  }
  return w.balance - spent;
}
