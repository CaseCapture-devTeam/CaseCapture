import { create } from 'zustand';
import type { CheckoutTarget } from './logic';
import { useBilling } from './store';

/** The checkout sheet is mounted once in the app root and opened from anywhere (plan cards, the "out of cases" pop-up). */
export const useCheckout = create<{ target: CheckoutTarget | null; open: (t: CheckoutTarget) => void; close: () => void }>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

/** "Top up" from anywhere: opens the checkout on the amount step (`amount` = piasters to start from, 0 = nothing picked yet). */
export const openTopupCheckout = (amount = 0) => useCheckout.getState().open({ kind: 'topup', topupAmount: amount });

/**
 * "Buy +5 cases" from anywhere: opens the checkout for the first extra-cases pack.
 * Returns false when no pack is available (plans could not be loaded) so the caller can point to the plans page instead.
 */
export async function openFirstPackCheckout(): Promise<boolean> {
  if (!useBilling.getState().plans) await useBilling.getState().loadPlans();
  const pack = useBilling.getState().plans?.packs[0];
  if (!pack) return false;
  useCheckout.getState().open({ kind: 'pack', packCode: pack.code });
  return true;
}
