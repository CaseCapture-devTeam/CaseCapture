import { creditsOf } from '@casecapture/shared';
import { useQuota } from '@/features/sync/useQuota';
import { effectiveWalletBalance } from '@/features/sync/wallet';
import { useBilling } from './store';
import { useCreditPrice } from './useCreditPrice';

/**
 * What is in the dentist's wallet right now: the server's balance minus what this device spent since its licence card
 * was made. `balance` is in piasters (null when unknown), `credits` is the whole number of cases it covers (0 when
 * unknown or below zero), `negative` is true when the balance is below zero.
 */
export function useCreditsBalance(): { balance: number | null; credits: number; negative: boolean } {
  const { claims, pending } = useQuota();
  const wallet = useBilling((s) => s.wallet);
  const price = useCreditPrice();

  const cardBalance = effectiveWalletBalance(claims, pending, Date.now());
  const spentHere = claims?.wallet && cardBalance !== null ? Math.max(0, claims.wallet.balance - cardBalance) : 0;
  const balance = wallet ? wallet.balance - spentHere : cardBalance;
  const negative = balance !== null && balance < 0;
  const credits = balance === null || negative ? 0 : creditsOf(balance, price);
  return { balance, credits, negative };
}
