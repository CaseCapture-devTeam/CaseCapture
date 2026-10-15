import { yearlyPoolCases, type AdminPlanDto } from '@casecapture/shared';

/**
 * The maths behind the Marketing "Prices" tab. Pure: it takes the prices as saved (piasters) and answers "what does a dentist who makes N cases a
 * month pay on each way?". Nothing here is saved or sent anywhere.
 *
 * Rules (the same the app follows): a wallet case costs `pricePerCase`; a plan costs its price and covers its cases; cases beyond a plan's allowance
 * are paid from the wallet at `pricePerCase`; a plan with no case limit has no extras; a yearly payment gives ONE pool of (cases x 12 + bonus) for
 * the year, so its monthly share is the year's price / 12 and its monthly allowance is the pool / 12.
 */

export interface PlanTerms {
  code: string;
  name: { en: string; ar: string };
  /** Piasters a month. */
  priceMonthly: number;
  /** Piasters a year, null = no yearly option. */
  priceYearly: number | null;
  /** null = unlimited. */
  casesPerMonth: number | null;
  yearlyBonusCases: number;
  badge?: 'popular' | null;
}

export interface BonusTier {
  pay: number;
  bonus: number;
}

export interface PriceBook {
  /** Piasters one wallet credit (= one case) costs. */
  pricePerCase: number;
  tiers: readonly BonusTier[];
  plans: readonly PlanTerms[];
}

/** One way to pay on the chart: the wallet, a plan paid monthly, or a plan paid yearly (shown as a monthly share). */
export interface Way {
  /** `wallet`, `basic`, `basic:year` ... */
  id: string;
  kind: 'wallet' | 'plan' | 'year';
  planCode: string | null;
}

export const waysOf = (book: PriceBook): Way[] => [
  { id: 'wallet', kind: 'wallet', planCode: null },
  ...book.plans.map((p): Way => ({ id: p.code, kind: 'plan', planCode: p.code })),
  ...book.plans.filter((p) => p.priceYearly !== null && p.priceYearly > 0).map((p): Way => ({ id: `${p.code}:year`, kind: 'year', planCode: p.code })),
];

/** The price list as the console has it saved: the credits settings and the plans (archived plans are not on offer, so they are left out), in the order dentists see them. */
export function bookFrom(credits: { pricePerCase: number; tiers: readonly BonusTier[] }, plans: readonly AdminPlanDto[]): PriceBook {
  return {
    pricePerCase: credits.pricePerCase,
    tiers: credits.tiers,
    plans: plans
      .filter((p) => p.active)
      .sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code))
      .map((p) => ({ code: p.code, name: p.name, priceMonthly: p.priceMonthly, priceYearly: p.priceYearly, casesPerMonth: p.casesPerMonth, yearlyBonusCases: p.yearlyBonusCases, badge: p.badge })),
  };
}

const planOf = (book: PriceBook, code: string | null): PlanTerms | undefined => book.plans.find((p) => p.code === code);

/** Piasters a month for `cases` cases on one way (extra cases beyond a plan are paid from the wallet). */
export function monthlyCost(book: PriceBook, way: Way, cases: number): number {
  const n = Math.max(0, cases);
  if (way.kind === 'wallet') return n * book.pricePerCase;
  const plan = planOf(book, way.planCode);
  if (!plan) return Number.POSITIVE_INFINITY;
  if (way.kind === 'plan') {
    if (plan.casesPerMonth === null) return plan.priceMonthly;
    return plan.priceMonthly + Math.max(0, n - plan.casesPerMonth) * book.pricePerCase;
  }
  const pool = yearlyPoolCases(plan.casesPerMonth, plan.yearlyBonusCases);
  const share = (plan.priceYearly ?? 0) / 12;
  if (pool === null) return share;
  return share + Math.max(0, n - pool / 12) * book.pricePerCase;
}

export interface CostRow {
  way: Way;
  /** Piasters a month. */
  cost: number;
}

/** Every way's monthly cost at `cases`, cheapest first (the wallet wins a tie: it asks for no commitment). */
export function costsAt(book: PriceBook, cases: number, ways: Way[] = waysOf(book)): CostRow[] {
  return ways
    .map((way, order) => ({ way, cost: monthlyCost(book, way, cases), order }))
    .sort((a, b) => a.cost - b.cost || a.order - b.order)
    .map(({ way, cost }) => ({ way, cost }));
}

/** The monthly ways only (the wallet and each plan paid monthly): what the one plain sentence compares. */
export const monthlyWays = (book: PriceBook): Way[] => waysOf(book).filter((w) => w.kind !== 'year');
export const yearlyWays = (book: PriceBook): Way[] => waysOf(book).filter((w) => w.kind === 'year');

export const cheapestAt = (book: PriceBook, cases: number, ways: Way[] = monthlyWays(book)): CostRow => costsAt(book, cases, ways)[0]!;

export interface Crossover {
  /** The first number of cases at which `to` becomes the cheapest. */
  at: number;
  from: Way;
  to: Way;
  /** The monthly cost (piasters) at `at` on the new cheapest way. */
  cost: number;
}

/**
 * The numbers of cases where the cheapest way changes, scanning 1..max one case at a time. ("The wallet is cheapest up to 7 cases; from 8 it is Basic.")
 * `ways` decides what is compared: the monthly ways by default.
 */
export function crossovers(book: PriceBook, max = 40, ways: Way[] = monthlyWays(book)): Crossover[] {
  const out: Crossover[] = [];
  let prev = cheapestAt(book, 1, ways);
  for (let n = 2; n <= max; n++) {
    const now = cheapestAt(book, n, ways);
    if (now.way.id !== prev.way.id) out.push({ at: n, from: prev.way, to: now.way, cost: now.cost });
    prev = now;
  }
  return out;
}

export interface SeriesPoint {
  cases: number;
  /** Piasters a month, by way id. */
  costs: Record<string, number>;
}

/** The chart's lines: every way's monthly cost for 0..max cases. */
export function costSeries(book: PriceBook, max = 40): SeriesPoint[] {
  const ways = waysOf(book);
  const points: SeriesPoint[] = [];
  for (let n = 0; n <= max; n++) points.push({ cases: n, costs: Object.fromEntries(ways.map((w) => [w.id, monthlyCost(book, w, n)])) });
  return points;
}

/* ------------------------------ price per case ladder ------------------------------ */

export interface LadderStep {
  id: string;
  kind: 'wallet' | 'topup' | 'plan' | 'year';
  planCode: string | null;
  /** Piasters one case costs on this way. */
  perCase: number;
  /** topup only: the recharge, and how many whole cases it gives (bonus included). */
  pay?: number;
  cases?: number;
}

/**
 * What one case costs on each way, dearest first: the wallet, the wallet after the biggest bonus recharge, each plan monthly (a plan with no limit has no
 * price per case and is left out) and yearly (its price over the whole year's pool).
 */
export function ladder(book: PriceBook): LadderStep[] {
  const steps: LadderStep[] = [{ id: 'wallet', kind: 'wallet', planCode: null, perCase: book.pricePerCase }];
  const top = [...book.tiers].filter((t) => t.bonus > 0).sort((a, b) => b.pay - a.pay)[0];
  if (top && book.pricePerCase > 0) {
    const cases = Math.floor((top.pay + top.bonus) / book.pricePerCase);
    if (cases > 0) steps.push({ id: 'topup', kind: 'topup', planCode: null, perCase: top.pay / cases, pay: top.pay, cases });
  }
  for (const p of book.plans) {
    if (p.casesPerMonth !== null && p.casesPerMonth > 0) steps.push({ id: p.code, kind: 'plan', planCode: p.code, perCase: p.priceMonthly / p.casesPerMonth });
    const pool = yearlyPoolCases(p.casesPerMonth, p.yearlyBonusCases);
    if (p.priceYearly !== null && p.priceYearly > 0 && pool !== null && pool > 0) steps.push({ id: `${p.code}:year`, kind: 'year', planCode: p.code, perCase: p.priceYearly / pool });
  }
  return steps.sort((a, b) => b.perCase - a.perCase);
}

/* ------------------------------ income estimate ------------------------------ */

export interface IncomeInput {
  /** Paying dentists on each plan, by plan code. */
  onPlan: Record<string, number>;
  /** Dentists who pay with the wallet only, and the cases a month each makes. */
  walletDentists: number;
  walletCases: number;
}

export interface IncomeResult {
  /** Piasters a month. */
  income: number;
  fromPlans: number;
  fromWallet: number;
  paying: number;
  /** Paying dentists as a share of the target (0..1, can pass 1). */
  shareOfTarget: number;
}

/** Monthly income from a guess of how many dentists pay each way (plans at their monthly price; the wallet at price per case x cases). */
export function estimateIncome(book: PriceBook, input: IncomeInput, target: number): IncomeResult {
  const clean = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  let fromPlans = 0;
  let paying = 0;
  for (const p of book.plans) {
    const n = clean(input.onPlan[p.code] ?? 0);
    fromPlans += n * p.priceMonthly;
    paying += n;
  }
  const wallet = clean(input.walletDentists);
  const fromWallet = wallet * clean(input.walletCases) * book.pricePerCase;
  paying += wallet;
  return { income: fromPlans + fromWallet, fromPlans, fromWallet, paying, shareOfTarget: target > 0 ? paying / target : 0 };
}
