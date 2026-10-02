import { create } from 'zustand';
import type { LicenceClaims } from '@casecapture/shared';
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
 * "Renew my plan" from anywhere: the ONE entry for every renew button. It opens the plan checkout on its "How long?" step (1 year or 1 month)
 * right where the dentist is, and NEVER navigates. The plan is the one the dentist is on (or `planCode`); the prices are loaded inside the pop-up.
 * `heading: 'choose'` titles it "Choose your plan" (a free-trial dentist picking the first plan).
 */
export function openRenewCheckout(opts: { planCode?: string; heading?: 'renew' | 'choose' } = {}): void {
  useCheckout.getState().open({ kind: 'plan', choose: true, planCode: opts.planCode ?? null, ...(opts.heading ? { heading: opts.heading } : {}) });
}

/** True when the licence card says the dentist is on a paid plan (not the free trial). A missing card counts as no plan. */
export const hasPaidPlan = (claims: Pick<LicenceClaims, 'quota'> | null | undefined): boolean => !!claims?.quota && !claims.quota.isTrial;

/**
 * "Upgrade plan" / "See plans" from anywhere:
 *  - a dentist on a plan gets the renew pop-up (never a page change);
 *  - a free-trial dentist gets the same pop-up titled "Choose your plan" when exactly ONE paid plan is on offer (the prices are loaded first);
 *  - with two or more plans (or none could be loaded) the Plans page is the place to compare: \`goToPlans\` runs.
 */
export async function openPlansOrRenew(hasPlan: boolean, goToPlans: () => void): Promise<void> {
  if (hasPlan) return openRenewCheckout();
  if (!useBilling.getState().plans) await useBilling.getState().loadPlans();
  const list = useBilling.getState().plans?.plans ?? [];
  if (list.length === 1) return openRenewCheckout({ planCode: list[0]!.code, heading: 'choose' });
  goToPlans();
}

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
