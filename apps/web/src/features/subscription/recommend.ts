import type { CaseRecord } from '@/domain/types';

/**
 * "Best for you": which of the two tracks (Credits or Monthly) costs the dentist less, judged on the cases they made
 * during the last 30 days. Pure and computed on the device, so nothing about the dentist's work leaves it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const RECOMMEND_WINDOW_DAYS = 30;

/** The plan as the recommendation sees it: its monthly price (piasters) and its cases (null = unlimited). */
export interface RecommendPlan {
  price: number;
  cases: number | null;
}

export type Recommendation =
  /** No cases yet, no plan to compare with, or no usable price: just a friendly tip. */
  | { kind: 'neutral'; recommended: null }
  /** Credits cost less (or the same) than the plan. `saving` is how much (piasters, 0 = the same). */
  | { kind: 'credits'; recommended: 'credits'; casesLast30: number; creditsCost: number; planCost: number; saving: number }
  /** The plan costs less. `extraCases` = cases beyond the plan that credits would pay for (0 when the plan covers them all). */
  | { kind: 'plan'; recommended: 'plan'; casesLast30: number; creditsCost: number; planCost: number; saving: number; extraCases: number };

export interface RecommendInput {
  casesLast30: number;
  /** Price of one case on credits, piasters. */
  pricePerCase: number;
  plan: RecommendPlan | null;
}

export function recommendTrack({ casesLast30, pricePerCase, plan }: RecommendInput): Recommendation {
  const n = Math.max(0, Math.floor(casesLast30));
  if (n === 0 || !(pricePerCase > 0) || !plan || !(plan.price > 0)) return { kind: 'neutral', recommended: null };

  const creditsCost = n * pricePerCase;
  // Monthly covers `plan.cases` cases for its price; cases beyond that are paid with credits. Unlimited plans cover everything.
  const extraCases = plan.cases === null ? 0 : Math.max(0, n - plan.cases);
  const planCost = plan.price + extraCases * pricePerCase;

  if (planCost < creditsCost) {
    return { kind: 'plan', recommended: 'plan', casesLast30: n, creditsCost, planCost, saving: creditsCost - planCost, extraCases };
  }
  return { kind: 'credits', recommended: 'credits', casesLast30: n, creditsCost, planCost, saving: planCost - creditsCost };
}

export interface RecommendAmongInput {
  casesLast30: number;
  pricePerCase: number;
  /** Every plan on offer (null cases = unlimited). */
  plans: readonly (RecommendPlan & { code: string })[];
}

/**
 * Credits against ALL plans: the plan that would cost this dentist least for their last 30 days is the one compared with credits
 * (the first of equals). `planCode` is that plan's code, or null when there is nothing to compare. Nothing is hidden by it: it only picks a ribbon.
 */
export function recommendAmong({ casesLast30, pricePerCase, plans }: RecommendAmongInput): { rec: Recommendation; planCode: string | null } {
  let best: { rec: Exclude<Recommendation, { kind: 'neutral' }>; code: string } | null = null;
  for (const plan of plans) {
    const rec = recommendTrack({ casesLast30, pricePerCase, plan });
    if (rec.kind === 'neutral') continue;
    if (best === null || rec.planCost < best.rec.planCost) best = { rec, code: plan.code };
  }
  return best ? { rec: best.rec, planCode: best.code } : { rec: { kind: 'neutral', recommended: null }, planCode: null };
}

/** What the price of one case is on the plan (piasters), or null for an unlimited plan. Used by the comparison table. */
export function planPricePerCase(plan: RecommendPlan): number | null {
  return plan.cases && plan.cases > 0 ? Math.round(plan.price / plan.cases) : null;
}

/**
 * How many cases the dentist made in the last 30 days, counted from this device's cases: a case counts once when its
 * latest export or its latest charge falls inside the window (a re-export of the same case does not add a case).
 */
export function casesInLast30Days(cases: readonly Pick<CaseRecord, 'exportedAt' | 'charge'>[], now: number): number {
  const since = now - RECOMMEND_WINDOW_DAYS * DAY_MS;
  let n = 0;
  for (const c of cases) {
    const last = Math.max(c.exportedAt ?? 0, c.charge?.chargedAt ?? 0);
    if (last >= since && last <= now + DAY_MS) n++;
  }
  return n;
}
