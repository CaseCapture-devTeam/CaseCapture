import {
  DAY_MS,
  DEFAULT_TIME_ZONE,
  SERVER_CATEGORY_ID,
  estimateEffect,
  localMonth,
  type EffectBasis,
  type FinanceFactsPlan,
  type FinanceFactsResponse,
  type FinanceGoalDto,
  type FinanceMonthDto,
  type FinanceProposalDto,
  type FinanceSummaryResponse,
  type PlanValue,
  type ProposalEffect,
  type ScenarioInputs,
} from '@casecapture/shared';

/**
 * The thinking behind the Finance tab's smart parts, as pure functions (no React, no network): which month to read, the unit economics, the three decisions, the 12-month
 * forecast with its range, the goals' progress and the alerts. Nothing here invents a number: where the data is too thin it says so (`status: 'few'` / `'none'`) and suggests
 * nothing. Money is in minor units of the currency of the summary it was given (the decisions use a pounds summary: prices are set in pounds).
 */

/** At least this many full months of data before a trend, a forecast or a stay is shown. */
export const MIN_FULL_MONTHS = 3;
export const FEES_CATEGORY_ID = 'fees';
export const MARKETING_CATEGORY_ID = 'marketing';
/** An alert fires when a cost per dentist rises by more than this share. */
export const ALERT_RISE = 0.15;

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : sum(xs) / xs.length);
const round1 = (n: number): number => Math.round(n * 10) / 10;
const categoryOf = (m: FinanceMonthDto, id: string): number => m.expenses.find((e) => e.categoryId === id)?.amount ?? 0;
const hasData = (m: FinanceMonthDto): boolean => m.available && (m.incomeTotal > 0 || m.expensesTotal > 0);

/** `YYYY-MM` of a moment on Egypt's calendar (the owner's books: the server groups the months the same way, summer time included). */
export const monthOfMs = (ms: number): string => localMonth(ms, DEFAULT_TIME_ZONE);

/** The months that are over (the current month is still filling up, so its totals are not comparable). Oldest first; only months that can be shown and have something in them. */
export function fullMonths(summary: FinanceSummaryResponse, nowMs: number): FinanceMonthDto[] {
  const current = monthOfMs(nowMs);
  return summary.months.filter((m) => m.month < current && hasData(m));
}

/** The month the economics and the alerts read: the last full month; the current month only when nothing else exists. Null when there is nothing at all. */
export function referenceMonth(summary: FinanceSummaryResponse, nowMs: number): { month: FinanceMonthDto; previous: FinanceMonthDto | null; partial: boolean } | null {
  const full = fullMonths(summary, nowMs);
  if (full.length > 0) return { month: full[full.length - 1]!, previous: full.length > 1 ? full[full.length - 2]! : null, partial: false };
  const current = summary.months.find((m) => m.month === monthOfMs(nowMs) && hasData(m));
  return current ? { month: current, previous: null, partial: true } : null;
}

// ---------------------------------------------------------------- how long a paying dentist stays

export interface StayResult {
  ok: boolean;
  /** Months of payer history that were complete enough to use. */
  months: number;
  payerMonths: number;
  /** The share of payers who went quiet (paid in a month, then not in the next two), per month. */
  leaveRate: number | null;
  /** 1 / leave rate; null when nobody left (no end in sight) or not ok. */
  stayMonths: number | null;
}

export const STAY_MIN_PAYER_MONTHS = 20;

/** A month is complete for this when the two months after it are over: payers who paid in it and not in the next two months have left. */
export function stayFromRetention(retention: FinanceFactsResponse['retention'], nowMs: number): StayResult {
  const current = monthOfMs(nowMs);
  const d = new Date(`${current}-01T00:00:00Z`);
  const cutoff = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1)).toISOString().slice(0, 7); // months before this have both following months over
  const usable = retention.filter((r) => r.month < cutoff && r.payers > 0);
  const payerMonths = sum(usable.map((r) => r.payers));
  if (usable.length < MIN_FULL_MONTHS || payerMonths < STAY_MIN_PAYER_MONTHS) return { ok: false, months: usable.length, payerMonths, leaveRate: null, stayMonths: null };
  const left = sum(usable.map((r) => r.payers - r.stayed));
  const rate = left / payerMonths;
  return { ok: true, months: usable.length, payerMonths, leaveRate: rate, stayMonths: rate > 0 ? 1 / rate : null };
}

// ---------------------------------------------------------------- unit economics

export interface UnitEconomics {
  month: string;
  /** The reference month is the current, unfinished one (nothing else exists yet). */
  partial: boolean;
  incomePerPayer: { value: number; payers: number; income: number } | null;
  costPerActive: { value: number; previous: number | null; server: number; active: number } | null;
  gross: { per100: number; server: number; fees: number; income: number } | null;
  stay: StayResult;
  ltv: { value: number } | null;
  cac: { value: number; previous: number | null; marketing: number; newPayers: number } | null;
  ratio: number | null;
  payback: number | null;
}

export function unitEconomics(summary: FinanceSummaryResponse, facts: Pick<FinanceFactsResponse, 'retention'> | null, nowMs: number): UnitEconomics | null {
  const ref = referenceMonth(summary, nowMs);
  if (!ref) return null;
  const { month: m, previous: p } = ref;
  const incomePerPayer = m.payingDentists > 0 && m.incomeTotal > 0 ? { value: Math.round(m.incomeTotal / m.payingDentists), payers: m.payingDentists, income: m.incomeTotal } : null;
  const costOf = (x: FinanceMonthDto | null) => (x && x.activeDentists > 0 && categoryOf(x, SERVER_CATEGORY_ID) > 0 ? Math.round(categoryOf(x, SERVER_CATEGORY_ID) / x.activeDentists) : null);
  const serverNow = categoryOf(m, SERVER_CATEGORY_ID);
  const costPerActive = m.activeDentists > 0 && serverNow > 0 ? { value: costOf(m)!, previous: costOf(p), server: serverNow, active: m.activeDentists } : null;
  const fees = categoryOf(m, FEES_CATEGORY_ID);
  const gross = m.incomeTotal > 0 ? { per100: round1(((m.incomeTotal - serverNow - fees) / m.incomeTotal) * 100), server: serverNow, fees, income: m.incomeTotal } : null;
  const stay = facts ? stayFromRetention(facts.retention, nowMs) : { ok: false, months: 0, payerMonths: 0, leaveRate: null, stayMonths: null };
  const marketingOf = (x: FinanceMonthDto | null) => (x && x.newPayingDentists > 0 && categoryOf(x, MARKETING_CATEGORY_ID) > 0 ? Math.round(categoryOf(x, MARKETING_CATEGORY_ID) / x.newPayingDentists) : null);
  const marketing = categoryOf(m, MARKETING_CATEGORY_ID);
  const cac = m.newPayingDentists > 0 && marketing > 0 ? { value: marketingOf(m)!, previous: marketingOf(p), marketing, newPayers: m.newPayingDentists } : null;
  const monthlyLeft = incomePerPayer && gross ? (incomePerPayer.value * gross.per100) / 100 : null;
  const ltv = monthlyLeft !== null && stay.ok && stay.stayMonths !== null ? { value: Math.round(monthlyLeft * stay.stayMonths) } : null;
  return {
    month: m.month,
    partial: ref.partial,
    incomePerPayer,
    costPerActive,
    gross,
    stay,
    ltv,
    cac,
    ratio: ltv && cac ? round1(ltv.value / cac.value) : null,
    payback: monthlyLeft !== null && monthlyLeft > 0 && cac ? round1(cac.value / monthlyLeft) : null,
  };
}

// ---------------------------------------------------------------- the three decisions (pounds)

export interface SumLine {
  /** A key under `console.finance.smart.sums.*`. */
  id: string;
  /** Pre-formatted by the caller from `value` and `kind`. */
  value: number;
  kind: 'money' | 'percent' | 'count' | 'times' | 'money2';
}

export interface DecisionBase {
  effect: ProposalEffect | null;
  sums: SumLine[];
}

export interface PriceDecision extends DecisionBase {
  kind: 'price_per_case';
  /** `ready` has a suggested number; the rest say why not. */
  status: 'ready' | 'no_goal' | 'few' | 'already' | 'too_big';
  current: number;
  suggested: number | null;
  keepNow: number | null;
  targetKeep: number | null;
  keepAfter: number | null;
  keepIfTenLeave: number | null;
  costPerCase: number | null;
  /** What the target would need, for `too_big`. */
  neededFactor: number | null;
}

export interface PlanDecision extends DecisionBase {
  kind: 'plan';
  status: 'ready' | 'few' | 'fine';
  plan: FinanceFactsPlan | null;
  suggested: PlanValue | null;
  casesUsed: number | null;
  perCaseNow: number | null;
  perCaseAfter: number | null;
  walletPerCase: number;
  walletSource: 'paid' | 'saved';
}

export interface TrialDecision extends DecisionBase {
  kind: 'trial_cases';
  status: 'ready' | 'few' | 'no_gain';
  current: number;
  suggested: number | null;
  accounts: number;
  finished: number;
  finishedPaidPer100: number | null;
  othersPaidPer100: number | null;
}

export const TRIAL_MIN_ACCOUNTS = 100;
export const TRIAL_MIN_GROUP = 20;
export const TRIAL_STEP = 2;
export const TRIAL_MAX = 10;
export const PLAN_MIN_SUBSCRIBERS = 5;
/** A plan should cost this share of the wallet price per case actually used. */
export const PLAN_TARGET_SHARE = 0.9;
/** A price change smaller than this share of the price is not worth proposing. */
export const MIN_STEP_SHARE = 0.05;
/** The largest rise the price card will suggest in one step. */
export const MAX_PRICE_STEP = 1.5;
/** The "what if" the card shows: this share of wallet dentists stop buying after a rise. This is a what-if, not something measured. */
export const WHAT_IF_LEAVE = 0.1;

const ceilTo = (value: number, step: number): number => Math.ceil(value / step - 1e-9) * step;
const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

/** What the effect estimate needs, from the same pounds summary and the facts. */
export function effectBasis(pounds: FinanceSummaryResponse, facts: FinanceFactsResponse, plan: FinanceFactsPlan | null, nowMs: number): EffectBasis {
  const last = fullMonths(pounds, nowMs).slice(-3);
  const income = sum(last.map((m) => m.incomeTotal));
  const fees = sum(last.map((m) => categoryOf(m, FEES_CATEGORY_ID)));
  return {
    walletTopupMonthly: last.length > 0 ? Math.round(sum(last.map((m) => m.income.topup)) / last.length) : 0,
    feeRate: income > 0 ? fees / income : 0,
    planSubscribersMonthly: plan?.subscribersMonthly ?? 0,
    planSubscribersYearly: plan?.subscribersYearly ?? 0,
    newAccounts30d: facts.newAccounts30d,
    pricePerCase: facts.prices.pricePerCase,
  };
}

export function priceDecision(pounds: FinanceSummaryResponse, facts: FinanceFactsResponse, keepGoal: FinanceGoalDto | null, nowMs: number): PriceDecision {
  const current = facts.prices.pricePerCase;
  const base: PriceDecision = { kind: 'price_per_case', status: 'few', current, suggested: null, keepNow: null, targetKeep: keepGoal?.target ?? null, keepAfter: null, keepIfTenLeave: null, costPerCase: null, neededFactor: null, effect: null, sums: [] };
  const last = fullMonths(pounds, nowMs).slice(-3);
  const income = sum(last.map((m) => m.incomeTotal));
  const wallet = sum(last.map((m) => m.income.topup));
  if (last.length < MIN_FULL_MONTHS || income <= 0) return base;
  const expenses = sum(last.map((m) => m.expensesTotal));
  const fees = sum(last.map((m) => categoryOf(m, FEES_CATEGORY_ID)));
  const server = sum(last.map((m) => categoryOf(m, SERVER_CATEGORY_ID)));
  const feeRate = fees / income;
  const keepNow = round1(((income - expenses) / income) * 100);
  const cases = sum(facts.casesByMonth.filter((c) => last.some((m) => m.month === c.month)).map((c) => c.cases));
  const costPerCase = cases > 0 && server > 0 ? Math.round(server / cases) : null;
  const withNow: PriceDecision = { ...base, keepNow, costPerCase, sums: [{ id: 'income3', value: Math.round(income / last.length), kind: 'money' }, { id: 'expenses3', value: Math.round(expenses / last.length), kind: 'money' }, { id: 'walletIncome3', value: Math.round(wallet / last.length), kind: 'money' }, { id: 'feeRate', value: round1(feeRate * 100), kind: 'percent' }] };
  if (keepGoal === null) return { ...withNow, status: 'no_goal' };
  if (wallet <= 0) return { ...withNow, status: 'few' };
  const k = keepGoal.target / 100;
  if (keepNow >= keepGoal.target) return { ...withNow, status: 'already' };
  const denom = 1 - feeRate - k;
  if (denom <= 0) return { ...withNow, status: 'too_big' };
  const neededIncome = (expenses - feeRate * income) / denom;
  const factor = (wallet + (neededIncome - income)) / wallet;
  if (factor > MAX_PRICE_STEP) return { ...withNow, status: 'too_big', neededFactor: round1(factor * 100) / 100 };
  // A step in whole 50 piasters, never below today's price.
  const suggested = Math.max(current + 50, ceilTo(current * factor, 50));
  const f = suggested / current;
  const keepWith = (attrition: number): number => {
    const delta = wallet * f * (1 - attrition) - wallet;
    const newIncome = income + delta;
    const newExpenses = expenses + feeRate * delta;
    return newIncome > 0 ? round1(((newIncome - newExpenses) / newIncome) * 100) : 0;
  };
  const effect = estimateEffect('price_per_case', { pricePerCase: current }, { pricePerCase: suggested }, effectBasis(pounds, facts, null, nowMs));
  return {
    ...withNow,
    status: 'ready',
    suggested,
    keepAfter: keepWith(0),
    keepIfTenLeave: keepWith(WHAT_IF_LEAVE),
    effect,
    sums: [...withNow.sums, { id: 'neededIncome', value: Math.round(neededIncome / last.length), kind: 'money' }, { id: 'factor', value: round1(factor * 100) / 100, kind: 'times' }],
  };
}

export function planDecision(pounds: FinanceSummaryResponse, facts: FinanceFactsResponse, nowMs: number): PlanDecision {
  const walletPaid = facts.wallet.cases90 >= 10 ? Math.round(facts.wallet.paid90 / facts.wallet.cases90) : null;
  const walletPerCase = walletPaid ?? facts.prices.pricePerCase;
  const base: PlanDecision = { kind: 'plan', status: 'few', plan: null, suggested: null, casesUsed: null, perCaseNow: null, perCaseAfter: null, walletPerCase, walletSource: walletPaid !== null ? 'paid' : 'saved', effect: null, sums: [] };
  const plan = [...facts.plans].filter((p) => p.active).sort((a, b) => b.subscribers - a.subscribers)[0] ?? null;
  if (!plan || plan.subscribers < PLAN_MIN_SUBSCRIBERS || plan.priceMonthly <= 0) return { ...base, plan };
  const used = plan.casesUsed30d / plan.subscribers;
  const usedCapped = plan.casesPerMonth === null ? used : Math.min(used, plan.casesPerMonth);
  if (usedCapped < 1) return { ...base, plan, casesUsed: round1(used) };
  const perCaseNow = Math.round(plan.priceMonthly / usedCapped);
  const withNow: PlanDecision = {
    ...base,
    plan,
    casesUsed: round1(usedCapped),
    perCaseNow,
    sums: [
      { id: 'planPrice', value: plan.priceMonthly, kind: 'money' },
      { id: 'casesUsed', value: round1(usedCapped), kind: 'count' },
      { id: 'perCaseNow', value: perCaseNow, kind: 'money2' },
      { id: 'walletPerCase', value: walletPerCase, kind: 'money2' },
    ],
  };
  const target = roundTo(PLAN_TARGET_SHARE * walletPerCase * usedCapped, 500);
  if (target <= 0 || Math.abs(target - plan.priceMonthly) / plan.priceMonthly < MIN_STEP_SHARE) return { ...withNow, status: 'fine' };
  const suggested: PlanValue = { code: plan.code, priceMonthly: target, priceYearly: plan.priceYearly, casesPerMonth: plan.casesPerMonth };
  const effect = estimateEffect('plan', { code: plan.code, priceMonthly: plan.priceMonthly, priceYearly: plan.priceYearly, casesPerMonth: plan.casesPerMonth }, suggested, effectBasis(pounds, facts, plan, nowMs));
  return { ...withNow, status: 'ready', suggested, perCaseAfter: Math.round(target / usedCapped), effect, sums: [...withNow.sums, { id: 'targetShare', value: PLAN_TARGET_SHARE * 100, kind: 'percent' }, { id: 'planTarget', value: target, kind: 'money' }] };
}

export function trialDecision(pounds: FinanceSummaryResponse, facts: FinanceFactsResponse, nowMs: number): TrialDecision {
  const current = facts.prices.trialCases;
  const accounts = sum(facts.trial.map((r) => r.accounts));
  const base: TrialDecision = { kind: 'trial_cases', status: 'few', current, suggested: null, accounts, finished: 0, finishedPaidPer100: null, othersPaidPer100: null, effect: null, sums: [] };
  // The meter groups "20 or more" together, so a free start of more than 20 cases cannot be read.
  if (current < 1 || current > 20) return base;
  const fin = facts.trial.filter((r) => r.used >= current);
  const oth = facts.trial.filter((r) => r.used < current);
  const finAccounts = sum(fin.map((r) => r.accounts));
  const othAccounts = sum(oth.map((r) => r.accounts));
  const finPaid = sum(fin.map((r) => r.paid30));
  const othPaid = sum(oth.map((r) => r.paid30));
  const withNow: TrialDecision = {
    ...base,
    finished: finAccounts,
    finishedPaidPer100: finAccounts > 0 ? round1((finPaid / finAccounts) * 100) : null,
    othersPaidPer100: othAccounts > 0 ? round1((othPaid / othAccounts) * 100) : null,
    sums: [
      { id: 'trialAccounts', value: accounts, kind: 'count' },
      { id: 'trialFinished', value: finAccounts, kind: 'count' },
      { id: 'trialFinishedPaid', value: finAccounts > 0 ? round1((finPaid / finAccounts) * 100) : 0, kind: 'percent' },
      { id: 'trialOthersPaid', value: othAccounts > 0 ? round1((othPaid / othAccounts) * 100) : 0, kind: 'percent' },
    ],
  };
  if (accounts < TRIAL_MIN_ACCOUNTS || finAccounts < TRIAL_MIN_GROUP || othAccounts < TRIAL_MIN_GROUP) return withNow;
  const gain = (finPaid / finAccounts - othPaid / othAccounts) * 100;
  if (gain < 10 || current >= TRIAL_MAX) return { ...withNow, status: 'no_gain' };
  const suggested = Math.min(TRIAL_MAX, current + TRIAL_STEP);
  return { ...withNow, status: 'ready', suggested, effect: estimateEffect('trial_cases', { cases: current }, { cases: suggested }, effectBasis(pounds, facts, null, nowMs)) };
}

// ---------------------------------------------------------------- the forecast

export interface ForecastRow {
  month: string;
  paying: number;
  income: number;
  expenses: number;
  profit: number;
  low: number;
  high: number;
}

export interface ForecastOk {
  ok: true;
  rows: ForecastRow[];
  /** Index of the first month whose expected profit is above zero; `'already'` when the first month already is; null = not within the 12 months. */
  turns: number | 'already' | null;
  totals: { paying: number; incomeMonthly: number; profitMonthly: number; profitTotal: number };
  assumptions: { newPerMonth: number; leavePer100: number; leaveSource: 'measured' | 'trend'; extraMonthly: number; incomePerPayer: number; basedOnMonths: number };
}
export interface ForecastNone {
  ok: false;
  reason: 'few' | 'none';
  months: number;
}
export type Forecast = ForecastOk | ForecastNone;

export interface ForecastContext {
  /** The saved wallet price (pounds, piasters) and the main plan's monthly price: what a scenario's prices are compared with. */
  pricePerCase: number | null;
  planPrice: number | null;
  /** The measured leave rate when there is one (else the trend of the paying dentists is used). */
  measuredLeave: number | null;
  /** Pounds-to-dollars conversion for a scenario's extra costs (typed in pounds) when the summary is in dollars. */
  egpPerUsd: number | null;
}

export const FORECAST_MONTHS = 12;

const nextMonth = (month: string, by: number): string => {
  const d = new Date(`${month}-01T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + by, 1)).toISOString().slice(0, 7);
};

export function buildForecast(summary: FinanceSummaryResponse, nowMs: number, scenario: ScenarioInputs | null, ctx: ForecastContext): Forecast {
  const full = fullMonths(summary, nowMs).slice(-6);
  if (full.length === 0) return { ok: false, reason: 'none', months: 0 };
  if (full.length < MIN_FULL_MONTHS) return { ok: false, reason: 'few', months: full.length };
  const last3 = full.slice(-3);
  const paying = full.map((m) => m.payingDentists);
  const newPer = full.map((m) => m.newPayingDentists);
  const startPaying = paying[paying.length - 1]!;
  const baseNew = mean(newPer);
  const trend = (paying[paying.length - 1]! - paying[0]!) / (paying.length - 1);
  const impliedLeave = Math.min(0.5, Math.max(0, (baseNew - trend) / Math.max(1, mean(paying))));
  const leave = ctx.measuredLeave ?? impliedLeave;
  const income3 = sum(last3.map((m) => m.incomeTotal));
  const payers3 = sum(last3.map((m) => m.payingDentists));
  if (payers3 <= 0 || income3 <= 0) return { ok: false, reason: 'few', months: full.length };
  const incomePerPayer = income3 / payers3;
  const walletShare = sum(last3.map((m) => m.income.topup)) / income3;
  const planShare = sum(last3.map((m) => m.income.plan)) / income3;
  const server3 = sum(last3.map((m) => categoryOf(m, SERVER_CATEGORY_ID)));
  const fees3 = sum(last3.map((m) => categoryOf(m, FEES_CATEGORY_ID)));
  const feeRate = fees3 / income3;
  const serverPerPayer = server3 / payers3;
  const fixed = mean(last3.map((m) => m.expensesTotal - categoryOf(m, SERVER_CATEGORY_ID) - categoryOf(m, FEES_CATEGORY_ID)));

  const fw = scenario?.pricePerCase != null && ctx.pricePerCase ? scenario.pricePerCase / ctx.pricePerCase : 1;
  const fp = scenario?.planPrice != null && ctx.planPrice ? scenario.planPrice / ctx.planPrice : 1;
  const multiplier = 1 + walletShare * (fw - 1) + planShare * (fp - 1);
  const newPerMonth = scenario?.newPayingPerMonth ?? baseNew;
  const spread = baseNew > 0 ? { low: Math.min(...newPer) / baseNew, high: Math.max(...newPer) / baseNew } : { low: 1, high: 1 };
  let extra = scenario?.extraMonthlyCosts ?? 0;
  if (extra > 0 && summary.currency === 'USD') extra = ctx.egpPerUsd ? Math.round((extra * 100) / ctx.egpPerUsd) : 0;

  const path = (newMonthly: number): ForecastRow[] => {
    let p = startPaying;
    const out: ForecastRow[] = [];
    const firstMonth = nextMonth(monthOfMs(nowMs), 0);
    for (let i = 0; i < FORECAST_MONTHS; i += 1) {
      p = p * (1 - leave) + newMonthly;
      const income = p * incomePerPayer * multiplier;
      const expenses = fixed + extra + serverPerPayer * p + feeRate * income;
      out.push({ month: nextMonth(firstMonth, i), paying: p, income, expenses, profit: income - expenses, low: 0, high: 0 });
    }
    return out;
  };
  const mid = path(newPerMonth);
  const lowPath = path(newPerMonth * spread.low);
  const highPath = path(newPerMonth * spread.high);
  const rows = mid.map((r, i) => ({ ...r, low: Math.min(lowPath[i]!.profit, r.profit), high: Math.max(highPath[i]!.profit, r.profit) }));
  const firstPositive = rows.findIndex((r) => r.profit > 0);
  const lastRow = rows[rows.length - 1]!;
  return {
    ok: true,
    rows,
    turns: firstPositive === 0 ? 'already' : firstPositive > 0 ? firstPositive : null,
    totals: { paying: Math.round(lastRow.paying), incomeMonthly: Math.round(lastRow.income), profitMonthly: Math.round(lastRow.profit), profitTotal: Math.round(sum(rows.map((r) => r.profit))) },
    assumptions: { newPerMonth: round1(newPerMonth), leavePer100: round1(leave * 100), leaveSource: ctx.measuredLeave !== null ? 'measured' : 'trend', extraMonthly: extra, incomePerPayer: Math.round(incomePerPayer), basedOnMonths: full.length },
  };
}

// ---------------------------------------------------------------- goals

export type GoalStatus = 'reached' | 'on_track' | 'behind' | 'far_behind' | 'no_date' | 'few' | 'no_rate';

export interface GoalProgress {
  goal: FinanceGoalDto;
  /** The value now (reference month) in the goal's own unit; null when it cannot be known. */
  now: number | null;
  /** The target in the same unit and currency as `now`. */
  target: number;
  pct: number;
  status: GoalStatus;
  /** Where today's pace ends up on the goal's day; null when no date, or the pace is not known yet. */
  projected: number | null;
  /** The extra gain a month that would close the gap (paying dentists only). */
  extraPerMonth: number | null;
  /** The month the value was read in, and how many months ahead the goal's day is. */
  month: string | null;
  monthsAhead: number | null;
}

const monthsBetween = (fromMonth: string, toDay: string): number => {
  const a = new Date(`${fromMonth}-01T00:00:00Z`);
  const b = new Date(`${toDay}T00:00:00Z`);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
};

export function goalProgress(goal: FinanceGoalDto, summary: FinanceSummaryResponse, nowMs: number): GoalProgress {
  const ref = referenceMonth(summary, nowMs);
  const full = fullMonths(summary, nowMs).slice(-4);
  const none: GoalProgress = { goal, now: null, target: goal.target, pct: 0, status: 'few', projected: null, extraPerMonth: null, month: null, monthsAhead: null };
  if (!ref) return none;
  const read = (m: FinanceMonthDto): number | null => (goal.kind === 'paying_dentists' ? m.payingDentists : goal.kind === 'keep_per_100' ? m.keepPer100 : m.profit);
  let target = goal.target;
  if (goal.kind === 'profit_month' && goal.currency && goal.currency !== summary.currency) {
    const rate = ref.month.rate?.egpPerUsd ?? summary.latestRate?.egpPerUsd ?? null;
    if (!rate) return { ...none, status: 'no_rate', month: ref.month.month };
    target = goal.currency === 'EGP' ? Math.round((goal.target * 100) / rate) : Math.round((goal.target * rate) / 100);
  }
  const now = read(ref.month);
  if (now === null) return { ...none, target, month: ref.month.month };
  const pct = target > 0 ? Math.max(0, Math.min(100, Math.round((Math.max(0, now) / target) * 100))) : 0;
  const base: GoalProgress = { ...none, now, target, pct, month: ref.month.month };
  if (now >= target) return { ...base, status: 'reached', pct: 100 };
  if (!goal.byDate) return { ...base, status: 'no_date' };
  const monthsAhead = Math.max(0, monthsBetween(ref.month.month, goal.byDate));
  const values = full.map(read).filter((v): v is number => v !== null);
  if (full.length < MIN_FULL_MONTHS || values.length < MIN_FULL_MONTHS) return { ...base, status: 'few', monthsAhead };
  const pace = (values[values.length - 1]! - values[0]!) / (values.length - 1);
  const projected = now + pace * monthsAhead;
  const reachable = projected >= target;
  const extra = goal.kind === 'paying_dentists' && monthsAhead > 0 ? Math.max(0, Math.ceil((target - projected) / monthsAhead)) : null;
  return { ...base, projected: goal.kind === 'paying_dentists' ? Math.round(projected) : round1(projected), status: reachable ? 'on_track' : projected >= target * 0.85 ? 'behind' : 'far_behind', extraPerMonth: extra, monthsAhead };
}

// ---------------------------------------------------------------- alerts

export type AlertId = 'cost_per_active' | 'cost_to_win' | 'income_falling' | 'rise_soon';
export type AlertTarget = 'usage' | 'marketing' | 'income' | 'approvals';

export interface FinanceAlert {
  id: AlertId;
  target: AlertTarget;
  /** The two values compared and the change (a share, 0.19 = up 19 %); for `income_falling` the three months' income; for `rise_soon` the proposal. */
  from?: number;
  to?: number;
  change?: number;
  series?: number[];
  proposalId?: string;
  startsAt?: string;
  /** The month the newer value belongs to. */
  month?: string;
  extra?: { fromExtra: number; toExtra: number; fromCount: number; toCount: number };
}

/** The things that moved the wrong way: each with the thing to open. The cost alerts compare the last full month with the one before it; a month with no number for either side is skipped. */
export function buildAlerts(summary: FinanceSummaryResponse, proposals: readonly FinanceProposalDto[], nowMs: number): FinanceAlert[] {
  const out: FinanceAlert[] = [];
  const full = fullMonths(summary, nowMs);
  const m = full[full.length - 1];
  const p = full[full.length - 2];
  if (m && p) {
    const perActive = (x: FinanceMonthDto) => (x.activeDentists > 0 && categoryOf(x, SERVER_CATEGORY_ID) > 0 ? categoryOf(x, SERVER_CATEGORY_ID) / x.activeDentists : null);
    const a = perActive(p);
    const b = perActive(m);
    if (a !== null && b !== null && b > a * (1 + ALERT_RISE)) {
      out.push({ id: 'cost_per_active', target: 'usage', from: Math.round(a), to: Math.round(b), change: (b - a) / a, month: m.month, extra: { fromExtra: categoryOf(p, SERVER_CATEGORY_ID), toExtra: categoryOf(m, SERVER_CATEGORY_ID), fromCount: p.activeDentists, toCount: m.activeDentists } });
    }
    const perWin = (x: FinanceMonthDto) => (x.newPayingDentists > 0 && categoryOf(x, MARKETING_CATEGORY_ID) > 0 ? categoryOf(x, MARKETING_CATEGORY_ID) / x.newPayingDentists : null);
    const c = perWin(p);
    const d = perWin(m);
    if (c !== null && d !== null && d > c * (1 + ALERT_RISE)) {
      out.push({ id: 'cost_to_win', target: 'marketing', from: Math.round(c), to: Math.round(d), change: (d - c) / c, month: m.month, extra: { fromExtra: categoryOf(p, MARKETING_CATEGORY_ID), toExtra: categoryOf(m, MARKETING_CATEGORY_ID), fromCount: p.newPayingDentists, toCount: m.newPayingDentists } });
    }
  }
  if (full.length >= 3) {
    const [x, y, z] = full.slice(-3).map((mm) => mm.incomeTotal) as [number, number, number];
    if (z < y && y < x) out.push({ id: 'income_falling', target: 'income', series: [x, y, z], month: full[full.length - 1]!.month });
  }
  for (const pr of proposals) {
    if (pr.status !== 'scheduled' || pr.direction !== 'rise' || !pr.startsAt) continue;
    const at = Date.parse(pr.startsAt);
    if (at > nowMs && at - nowMs <= 2 * DAY_MS) out.push({ id: 'rise_soon', target: 'approvals', proposalId: pr.id, startsAt: pr.startsAt });
  }
  return out;
}
