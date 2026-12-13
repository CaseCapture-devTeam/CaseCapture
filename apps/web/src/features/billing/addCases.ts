import type { PlanDto } from '@casecapture/shared';
import { cycleOptions, hasYearly, poolOf } from './logic';

/** Pure helpers behind the "Add cases" pop-up (no React, no network): what each card says, which card is shown, and whether the badge may say "Best value". */

/** What the Plan card says. `one` = one plan to describe (the dentist's own, or the only one on offer); `many` = a free-trial dentist with several to compare. */
export type PlanCard =
  | {
      kind: 'one';
      /** Cases a month; null = unlimited. */
      monthly: number | null;
      /** Cases a year (the whole yearly pool); null when the plan has no yearly price or is unlimited. */
      yearly: number | null;
      /** The lowest price per case across the plan's cycles, in piasters; null for an unlimited plan. */
      perCase: number | null;
      /** The monthly price, for an unlimited plan that has no price per case. */
      priceMonthly: number;
    }
  | { kind: 'many'; perCase: number | null; priceMonthly: number };

const lowest = (values: (number | null)[]): number | null => {
  const real = values.filter((v): v is number => v !== null && v > 0);
  return real.length ? Math.min(...real) : null;
};

/** The lowest honest price per case of a plan: the better of its monthly and yearly price (rounded to the piaster, like the checkout shows it). */
export function lowestPerCase(plan: Pick<PlanDto, 'priceMonthly' | 'priceYearly' | 'casesPerMonth' | 'yearlyBonusCases'>): number | null {
  const { month, year } = cycleOptions(plan);
  return lowest([month.perCase, year?.perCase ?? null]);
}

/**
 * The plan the Plan card talks about: the dentist's own plan while it is on sale, else the only plan on offer. With several plans and no
 * plan of the dentist's own (a free trial) the card is the general one. No plan on sale = no card (null).
 */
export function planCardFor(onSale: readonly PlanDto[], ownCode: string | null): PlanCard | null {
  if (onSale.length === 0) return null;
  const own = ownCode ? onSale.find((p) => p.code === ownCode) : undefined;
  const one = own ?? (onSale.length === 1 ? onSale[0] : undefined);
  if (one) {
    return {
      kind: 'one',
      monthly: one.casesPerMonth,
      yearly: hasYearly(one) && one.casesPerMonth !== null ? poolOf(one) : null,
      perCase: lowestPerCase(one),
      priceMonthly: one.priceMonthly,
    };
  }
  return { kind: 'many', perCase: lowest(onSale.map(lowestPerCase)), priceMonthly: Math.min(...onSale.map((p) => p.priceMonthly)) };
}

/**
 * The Plan card is ALWAYS the highlighted one (the owner's choice), but its badge only says "Best value" when a case on the plan really costs
 * less than a credit. Otherwise (a plan that is not cheaper, or an unlimited one with no price per case) it says "Recommended".
 */
export function planBadge(card: PlanCard, creditPrice: number): 'best' | 'recommended' {
  return card.perCase !== null && card.perCase < creditPrice ? 'best' : 'recommended';
}

export type AddCasesRoute =
  /** The wallet is off and the dentist is on a plan: straight to the renew pop-up, no prices needed. */
  | 'renew'
  /** The wallet is off and there is a plan on sale: straight to the plan step (the renew pop-up, or the Plans page to compare several). */
  | 'plan'
  /** No plan is on sale: straight to the recharge pop-up. */
  | 'wallet'
  /** Both are possible: the pop-up with two cards. */
  | 'both'
  /** The prices are not here yet: the pop-up loads them. */
  | 'wait'
  /** Neither a plan nor the wallet is available. */
  | 'none';

/** Which way "Add cases" goes. `plans` = the plans on sale (null = not loaded yet). `walletOn` = the owner's pay-as-you-go switch is not off. */
export function addCasesRoute(input: { walletOn: boolean; hasPlan: boolean; plans: readonly PlanDto[] | null }): AddCasesRoute {
  if (!input.walletOn && input.hasPlan) return 'renew';
  if (input.plans === null) return 'wait';
  const planOnSale = input.plans.length > 0;
  if (planOnSale && input.walletOn) return 'both';
  if (planOnSale) return 'plan';
  return input.walletOn ? 'wallet' : 'none';
}
