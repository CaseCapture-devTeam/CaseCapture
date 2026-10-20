import { z } from 'zod';
import { DEFAULT_TIME_ZONE, formatInstant, localDay, startOfLocalDay, startOfNextLocalDay, zonedParts } from './dates.js';
import { FINANCE_CURRENCIES, isFinanceDate } from './finance.js';

/**
 * Owner Console "Finance", the decisions the owner approves (OWNER ONLY, nothing here reaches a dentist except the notice the owner chose to show).
 *
 * THE RULE FOR ANYTHING THAT CHANGES A PRICE: a change is only ever a PROPOSAL until the owner approves it. A "rise" (a higher price, fewer cases: worse for dentists)
 * starts 7 days after the approval at the earliest and dentists see an in-app notice until then; a "cut" (better for dentists) may start at once. Every change can be
 * cancelled before it starts and undone after. The words dentists read are the owner's to edit or to switch off.
 *
 * Money is in piasters (EGP), the way the settings keep it. Times are milliseconds since 1970 UTC.
 */

export const PROPOSAL_KINDS = ['price_per_case', 'plan', 'trial_cases'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const PROPOSAL_STATUSES = ['proposed', 'scheduled', 'applied', 'cancelled', 'undone', 'rejected'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_DIRECTIONS = ['rise', 'cut'] as const;
export type ProposalDirection = (typeof PROPOSAL_DIRECTIONS)[number];

/** A rise starts at least this many days after the owner approves it. */
export const RISE_NOTICE_DAYS = 7;
export const DAY_MS = 86_400_000;
/** How far ahead a change may be scheduled. */
export const PROPOSAL_MAX_AHEAD_DAYS = 120;
/** A little slack for the clock of the console against the server's (a "start now" request that arrives a moment late is still "now"). */
export const START_NOW_SLACK_MS = 60_000;

export const NOTICE_TITLE_MAX = 80;
export const NOTICE_BODY_MAX = 600;

// ---------------------------------------------------------------- values

const piastersPrice = z.number('price_invalid').int('price_invalid').min(1, 'price_invalid').max(10_000_000, 'price_invalid');

export const pricePerCaseValueSchema = z.strictObject({ pricePerCase: piastersPrice });
export type PricePerCaseValue = z.infer<typeof pricePerCaseValueSchema>;

export const planValueSchema = z.strictObject({
  code: z.string('code_invalid').min(1, 'code_invalid').max(40, 'code_invalid'),
  priceMonthly: z.number('price_invalid').int('price_invalid').min(0, 'price_invalid').max(100_000_000, 'price_invalid'),
  priceYearly: z.number('price_invalid').int('price_invalid').min(1, 'price_invalid').max(100_000_000, 'price_invalid').nullable(),
  casesPerMonth: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(100_000, 'cases_invalid').nullable(),
});
export type PlanValue = z.infer<typeof planValueSchema>;

export const trialValueSchema = z.strictObject({ cases: z.number('cases_invalid').int('cases_invalid').min(0, 'cases_invalid').max(1000, 'cases_invalid') });
export type TrialValue = z.infer<typeof trialValueSchema>;

export type ProposalValue = PricePerCaseValue | PlanValue | TrialValue;

export const valueSchemaOf = { price_per_case: pricePerCaseValueSchema, plan: planValueSchema, trial_cases: trialValueSchema } as const;

// ---------------------------------------------------------------- the estimate and the reason

/** What the change is expected to do, EGP piasters a month. `null` = the app cannot know (it says so). `note` is a key of a plain sentence the console writes. */
export const proposalEffectSchema = z.strictObject({
  incomeMonthly: z.number('effect_invalid').int('effect_invalid').min(-100_000_000_000).max(100_000_000_000).nullable(),
  profitMonthly: z.number('effect_invalid').int('effect_invalid').min(-100_000_000_000).max(100_000_000_000).nullable(),
  note: z.enum(['same_cases', 'plan_price', 'plan_cases', 'trial_cost', 'unknown'], 'effect_invalid'),
});
export type ProposalEffect = z.infer<typeof proposalEffectSchema>;

export const proposalReasonSchema = z.strictObject({
  en: z.string('reason_invalid').trim().min(1, 'reason_invalid').max(500, 'reason_invalid'),
  ar: z.string('reason_invalid').trim().min(1, 'reason_invalid').max(500, 'reason_invalid'),
});
export type ProposalReason = z.infer<typeof proposalReasonSchema>;

export const proposalNoticeSchema = z.strictObject({
  titleEn: z.string('title_invalid').trim().min(1, 'title_invalid').max(NOTICE_TITLE_MAX, 'title_invalid'),
  titleAr: z.string('title_invalid').trim().min(1, 'title_invalid').max(NOTICE_TITLE_MAX, 'title_invalid'),
  bodyEn: z.string('body_invalid').trim().min(1, 'body_invalid').max(NOTICE_BODY_MAX, 'body_invalid'),
  bodyAr: z.string('body_invalid').trim().min(1, 'body_invalid').max(NOTICE_BODY_MAX, 'body_invalid'),
});
export type ProposalNotice = z.infer<typeof proposalNoticeSchema>;

// ---------------------------------------------------------------- requests

/** POST /v1/admin/finance/proposals: the NEW values; the server reads the current ones itself. */
export const proposalCreateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('price_per_case'), after: pricePerCaseValueSchema, reason: proposalReasonSchema, effect: proposalEffectSchema.nullable() }),
  z.strictObject({ kind: z.literal('plan'), after: planValueSchema, reason: proposalReasonSchema, effect: proposalEffectSchema.nullable() }),
  z.strictObject({ kind: z.literal('trial_cases'), after: trialValueSchema, reason: proposalReasonSchema, effect: proposalEffectSchema.nullable() }),
]);
export type ProposalCreateInput = z.infer<typeof proposalCreateSchema>;

/** POST /v1/admin/finance/proposals/:id/approve. `startsAt` null = the earliest allowed moment. */
export const proposalApproveSchema = z
  .strictObject({
    startsAt: z.string('date_invalid').refine((v) => !Number.isNaN(Date.parse(v)), 'date_invalid').nullable(),
    noticeOn: z.boolean('flag_invalid'),
    notice: proposalNoticeSchema.nullable(),
  })
  .refine((v) => !v.noticeOn || v.notice !== null, { message: 'notice_required', path: ['notice'] });
export type ProposalApproveInput = z.infer<typeof proposalApproveSchema>;

/** PUT /v1/admin/finance/proposals/:id/notice (a scheduled change: the owner may still change what dentists read, or switch it off). */
export const proposalNoticePutSchema = z
  .strictObject({ noticeOn: z.boolean('flag_invalid'), notice: proposalNoticeSchema.nullable() })
  .refine((v) => !v.noticeOn || v.notice !== null, { message: 'notice_required', path: ['notice'] });
export type ProposalNoticePutInput = z.infer<typeof proposalNoticePutSchema>;

// ---------------------------------------------------------------- answers

export interface ProposalStep {
  /** ISO time. */
  at: string;
  /** The staff account (null: the daily job). */
  by: string | null;
}

export interface FinanceProposalDto {
  id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  direction: ProposalDirection;
  before: ProposalValue;
  after: ProposalValue;
  reason: ProposalReason | null;
  effect: ProposalEffect | null;
  /** ISO time the change starts (approved ones). */
  startsAt: string | null;
  noticeOn: boolean;
  notice: ProposalNotice | null;
  /** Dentists see the notice right now (the notice is on, the change is scheduled and has not started). */
  noticeShowing: boolean;
  proposed: ProposalStep;
  decided: ProposalStep | null;
  cancelled: ProposalStep | null;
  applied: (ProposalStep & { via: 'job' | 'console' | null }) | null;
  undone: ProposalStep | null;
  /** For a proposal that is not decided yet: the earliest moment it could start if approved now (ISO). */
  earliestStart: string;
}

export interface FinanceProposalsResponse {
  proposals: FinanceProposalDto[];
  /** How many changes this call just started (their day had come). */
  appliedNow: number;
}

// ---------------------------------------------------------------- scenarios and goals

const scenarioMoney = z.number('scenario_invalid').int('scenario_invalid').min(0, 'scenario_invalid').max(100_000_000_000, 'scenario_invalid').nullable();

/** A what-if of the forecast; `null` = as today. Money in EGP piasters (the settings' currency). */
export const scenarioInputsSchema = z.strictObject({
  pricePerCase: z.number('scenario_invalid').int('scenario_invalid').min(1, 'scenario_invalid').max(10_000_000, 'scenario_invalid').nullable(),
  planPrice: z.number('scenario_invalid').int('scenario_invalid').min(0, 'scenario_invalid').max(100_000_000, 'scenario_invalid').nullable(),
  newPayingPerMonth: z.number('scenario_invalid').int('scenario_invalid').min(0, 'scenario_invalid').max(100_000, 'scenario_invalid').nullable(),
  extraMonthlyCosts: scenarioMoney,
});
export type ScenarioInputs = z.infer<typeof scenarioInputsSchema>;

export const SCENARIO_NAME_MAX = 40;
export const SCENARIOS_MAX = 6;
export const scenarioInputSchema = z.strictObject({
  name: z.string('name_required').trim().min(1, 'name_required').max(SCENARIO_NAME_MAX, 'name_too_long'),
  inputs: scenarioInputsSchema,
});
export type ScenarioInput = z.infer<typeof scenarioInputSchema>;

export interface FinanceScenarioDto {
  id: string;
  name: string;
  inputs: ScenarioInputs;
  createdAt: string;
  updatedAt: string;
}
export interface FinanceScenariosResponse {
  scenarios: FinanceScenarioDto[];
}

export const GOAL_KINDS = ['paying_dentists', 'keep_per_100', 'profit_month'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

export const goalInputSchema = z
  .strictObject({
    target: z.number('target_invalid').int('target_invalid').min(1, 'target_invalid').max(1_000_000_000_000, 'target_invalid'),
    byDate: z.string('date_invalid').refine(isFinanceDate, 'date_invalid').nullable(),
    currency: z.enum(FINANCE_CURRENCIES, 'currency_invalid').nullable(),
  });
export type GoalInput = z.infer<typeof goalInputSchema>;

/** The rules that depend on the kind (also run in the console form). */
export function goalProblems(kind: GoalKind, g: GoalInput): { path: string; code: string }[] {
  const out: { path: string; code: string }[] = [];
  if (kind === 'keep_per_100' && g.target > 100) out.push({ path: 'target', code: 'target_invalid' });
  if (kind === 'paying_dentists' && g.target > 1_000_000) out.push({ path: 'target', code: 'target_invalid' });
  if (kind === 'profit_month' && g.currency === null) out.push({ path: 'currency', code: 'currency_invalid' });
  if (kind !== 'profit_month' && g.currency !== null) out.push({ path: 'currency', code: 'currency_invalid' });
  return out;
}

export interface FinanceGoalDto {
  kind: GoalKind;
  target: number;
  byDate: string | null;
  currency: 'EGP' | 'USD' | null;
  updatedAt: string;
}
export interface FinanceGoalsResponse {
  goals: FinanceGoalDto[];
}

// ---------------------------------------------------------------- the facts the Decisions read (GET /v1/admin/finance/facts)

export interface FinanceFactsPlan {
  code: string;
  nameEn: string;
  nameAr: string;
  priceMonthly: number;
  priceYearly: number | null;
  casesPerMonth: number | null;
  active: boolean;
  /** Dentists who have this plan in force right now, and how many of them pay monthly / yearly. */
  subscribers: number;
  subscribersMonthly: number;
  subscribersYearly: number;
  /** Cases those dentists took from the plan's own allowance in the last 30 days. */
  casesUsed30d: number;
}

export interface FinanceFactsResponse {
  /** The prices as saved in Settings right now (EGP piasters). */
  prices: { pricePerCase: number; trialCases: number; walletEnabled: boolean };
  plans: FinanceFactsPlan[];
  /** What dentists really paid per case from their wallet in the last 90 days. */
  wallet: { cases90: number; paid90: number; dentists90: number };
  /** Cases charged per month (all sources), oldest first. */
  casesByMonth: { month: string; cases: number }[];
  /** Accounts that signed up 30 to 120 days ago, by how many free cases they used (20 = 20 or more), and how many of them paid within 30 days. */
  trial: { used: number; accounts: number; paid30: number }[];
  /** Payers by month and how many of them paid again in the next two months (months with the two months not over yet are left out by the console). */
  retention: { month: string; payers: number; stayed: number }[];
  newAccounts30d: number;
}

// ---------------------------------------------------------------- direction, earliest start

/** Is `after` worse (rise), better (cut) or no different from `before` for a dentist? Null = nothing changes. A mix of better and worse counts as a rise (it needs notice). */
export function proposalDirection(kind: ProposalKind, before: ProposalValue, after: ProposalValue): ProposalDirection | null {
  if (kind === 'price_per_case') {
    const b = (before as PricePerCaseValue).pricePerCase;
    const a = (after as PricePerCaseValue).pricePerCase;
    return a === b ? null : a > b ? 'rise' : 'cut';
  }
  if (kind === 'trial_cases') {
    const b = (before as TrialValue).cases;
    const a = (after as TrialValue).cases;
    return a === b ? null : a < b ? 'rise' : 'cut';
  }
  const b = before as PlanValue;
  const a = after as PlanValue;
  let worse = false;
  let better = false;
  const note = (delta: number) => {
    if (delta > 0) worse = true;
    else if (delta < 0) better = true;
  };
  note(a.priceMonthly - b.priceMonthly);
  if (a.priceYearly !== b.priceYearly) {
    // a plan that gains or loses its yearly option: losing it is worse, gaining it is better
    if (a.priceYearly === null) worse = true;
    else if (b.priceYearly === null) better = true;
    else note(a.priceYearly - b.priceYearly);
  }
  if (a.casesPerMonth !== b.casesPerMonth) {
    // null = unlimited
    if (b.casesPerMonth === null) worse = true;
    else if (a.casesPerMonth === null) better = true;
    else note(b.casesPerMonth - a.casesPerMonth);
  }
  if (!worse && !better) return null;
  return worse ? 'rise' : 'cut';
}

/** The earliest moment a change may start if it is approved at `now`: a rise after the notice days, a cut at once. */
export function earliestStart(direction: ProposalDirection, now: number): number {
  return direction === 'rise' ? now + RISE_NOTICE_DAYS * DAY_MS : now;
}

export type StartProblem = 'too_early' | 'too_late' | null;

/** Is `startsAt` allowed for a change approved at `now`? A rise: not before the notice days; a cut: not in the past. Never more than PROPOSAL_MAX_AHEAD_DAYS ahead. */
export function startProblem(direction: ProposalDirection, startsAt: number, now: number): StartProblem {
  const earliest = direction === 'rise' ? earliestStart('rise', now) : now - START_NOW_SLACK_MS;
  if (startsAt < earliest) return 'too_early';
  if (startsAt > now + PROPOSAL_MAX_AHEAD_DAYS * DAY_MS) return 'too_late';
  return null;
}

/**
 * The first whole day (in Egypt, the country the prices are for, with its summer time) that is not before `ms`: the picker's smallest date, as `YYYY-MM-DD`.
 * A change starts at 00:00 of that day in Egypt, so "from 5 Nov" in the notice is true to the minute for the dentists it is written for.
 */
export function firstDayAtOrAfter(ms: number, tz: string = DEFAULT_TIME_ZONE): string {
  return localDay(startOfLocalDay(ms, tz) === ms ? ms : startOfNextLocalDay(ms, tz), tz);
}

// ---------------------------------------------------------------- the estimate

export interface EffectBasis {
  /** Wallet top-up money a month (average of the last months), EGP piasters. */
  walletTopupMonthly: number;
  /** Payment fees as a share of income (0..1). */
  feeRate: number;
  /** Dentists with this plan in force, by billing. */
  planSubscribersMonthly: number;
  planSubscribersYearly: number;
  /** Accounts that signed up in the last 30 days, and the saved price per case (for the cost of free cases). */
  newAccounts30d: number;
  pricePerCase: number;
}

/**
 * What a change is expected to do to income and profit a month, from the owner's own numbers. It is an ESTIMATE with the plain assumption named in `note`:
 * the price per case assumes dentists keep buying the same number of cases; a plan price counts the dentists who have the plan now; a plan's cases and the free cases
 * cannot be turned into income, so only their cost is shown (or nothing).
 */
export function estimateEffect(kind: ProposalKind, before: ProposalValue, after: ProposalValue, basis: EffectBasis): ProposalEffect {
  const withFees = (income: number) => ({ incomeMonthly: income, profitMonthly: Math.round(income * (1 - basis.feeRate)) });
  if (kind === 'price_per_case') {
    const b = (before as PricePerCaseValue).pricePerCase;
    const a = (after as PricePerCaseValue).pricePerCase;
    if (b <= 0 || basis.walletTopupMonthly <= 0) return { incomeMonthly: null, profitMonthly: null, note: 'unknown' };
    return { ...withFees(Math.round(basis.walletTopupMonthly * (a / b - 1))), note: 'same_cases' };
  }
  if (kind === 'plan') {
    const b = before as PlanValue;
    const a = after as PlanValue;
    const priceChanged = a.priceMonthly !== b.priceMonthly || a.priceYearly !== b.priceYearly;
    if (!priceChanged) return { incomeMonthly: null, profitMonthly: null, note: 'plan_cases' };
    const monthly = basis.planSubscribersMonthly * (a.priceMonthly - b.priceMonthly);
    const yearly = a.priceYearly !== null && b.priceYearly !== null ? Math.round((basis.planSubscribersYearly * (a.priceYearly - b.priceYearly)) / 12) : 0;
    return { ...withFees(monthly + yearly), note: 'plan_price' };
  }
  const b = (before as TrialValue).cases;
  const a = (after as TrialValue).cases;
  if (a <= b) return { incomeMonthly: null, profitMonthly: null, note: 'unknown' };
  // The most it can give away: every new account uses every extra free case at today's price per case.
  return { incomeMonthly: null, profitMonthly: -(a - b) * basis.newAccounts30d * basis.pricePerCase, note: 'trial_cost' };
}

// ---------------------------------------------------------------- the notice dentists read

/** A day in the notice, in Egypt's calendar (the notice is written for the dentists the prices are for). */
const dateText = (ms: number, lang: 'en' | 'ar'): string => formatInstant(ms, lang, DEFAULT_TIME_ZONE, { day: 'numeric', month: 'long', year: 'numeric' });

const numText = (n: number, lang: 'en' | 'ar'): string =>
  new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 }).format(n);

/** An amount of piasters in words for the notice: "6 EGP" / "٦ جنيه". */
export function egpWords(piasters: number, lang: 'en' | 'ar'): string {
  const pounds = piasters / 100;
  return lang === 'ar' ? `${numText(pounds, 'ar')} جنيه` : `${numText(pounds, 'en')} EGP`;
}

export interface NoticeContext {
  kind: ProposalKind;
  direction: ProposalDirection;
  before: ProposalValue;
  after: ProposalValue;
  startsAt: number;
  /** The plan's names (plan proposals). */
  plan?: { nameEn: string; nameAr: string };
}

/**
 * The words dentists read by default, written to be TRUE for how charging works today:
 *  - a wallet balance is money; each case is charged at the price of the day it is charged, so a higher price buys fewer cases and a lower one more;
 *  - a plan that is paid keeps running; a plan's price is taken from the payment a dentist starts (a request already sent keeps its price);
 *  - a plan's cases a month are read live, so a change of cases applies to everyone on the plan, even those who have paid;
 *  - the free taste is read live too (every dentist who has not subscribed yet).
 */
export function defaultNotice(c: NoticeContext): ProposalNotice {
  const d = (lang: 'en' | 'ar') => dateText(c.startsAt, lang);
  if (c.kind === 'price_per_case') {
    const b = (c.before as PricePerCaseValue).pricePerCase;
    const a = (c.after as PricePerCaseValue).pricePerCase;
    if (c.direction === 'rise') {
      return {
        titleEn: `The price of a case changes on ${d('en')}`,
        titleAr: `سعر الحالة يتغيّر في ${d('ar')}`,
        bodyEn: `From ${d('en')}, a case paid from your wallet costs ${egpWords(a, 'en')} instead of ${egpWords(b, 'en')}. Your wallet balance is money, so after that day it pays for fewer cases. Cases you have already paid for stay paid, and a plan you have paid keeps its cases.`,
        bodyAr: `من ${d('ar')} تكلّف الحالة المدفوعة من محفظتك ${egpWords(a, 'ar')} بدلاً من ${egpWords(b, 'ar')}. رصيد محفظتك مبلغ مالي، لذلك يغطّي بعد ذلك اليوم عدداً أقل من الحالات. الحالات التي دفعتَ ثمنها تبقى مدفوعة، والباقة المدفوعة تحتفظ بحالاتها.`,
      };
    }
    return {
      titleEn: `A lower price per case from ${d('en')}`,
      titleAr: `سعر أقل للحالة من ${d('ar')}`,
      bodyEn: `From ${d('en')}, a case paid from your wallet costs ${egpWords(a, 'en')} instead of ${egpWords(b, 'en')}. Your wallet balance is money, so after that day it pays for more cases. Cases you have already paid for stay as they are.`,
      bodyAr: `من ${d('ar')} تكلّف الحالة المدفوعة من محفظتك ${egpWords(a, 'ar')} بدلاً من ${egpWords(b, 'ar')}. رصيد محفظتك مبلغ مالي، لذلك يغطّي بعد ذلك اليوم عدداً أكبر من الحالات. الحالات التي دفعتَ ثمنها تبقى كما هي.`,
    };
  }
  if (c.kind === 'trial_cases') {
    const b = (c.before as TrialValue).cases;
    const a = (c.after as TrialValue).cases;
    return {
      titleEn: `The free start changes on ${d('en')}`,
      titleAr: `البداية المجانية تتغيّر في ${d('ar')}`,
      bodyEn: `From ${d('en')}, the free start is ${numText(a, 'en')} cases instead of ${numText(b, 'en')} for every dentist who has not subscribed yet.`,
      bodyAr: `من ${d('ar')} تصبح البداية المجانية ${numText(a, 'ar')} حالات بدلاً من ${numText(b, 'ar')} لكل طبيب لم يشترك بعد.`,
    };
  }
  const b = c.before as PlanValue;
  const a = c.after as PlanValue;
  const nameEn = c.plan?.nameEn ?? a.code;
  const nameAr = c.plan?.nameAr ?? a.code;
  const partsEn: string[] = [];
  const partsAr: string[] = [];
  if (a.priceMonthly !== b.priceMonthly) {
    partsEn.push(`the plan “${nameEn}” costs ${egpWords(a.priceMonthly, 'en')} a month instead of ${egpWords(b.priceMonthly, 'en')}`);
    partsAr.push(`تكلّف باقة «${nameAr}» ${egpWords(a.priceMonthly, 'ar')} شهرياً بدلاً من ${egpWords(b.priceMonthly, 'ar')}`);
  }
  if (a.priceYearly !== b.priceYearly && a.priceYearly !== null) {
    partsEn.push(`the yearly price is ${egpWords(a.priceYearly, 'en')}${b.priceYearly !== null ? ` instead of ${egpWords(b.priceYearly, 'en')}` : ''}`);
    partsAr.push(`السعر السنوي ${egpWords(a.priceYearly, 'ar')}${b.priceYearly !== null ? ` بدلاً من ${egpWords(b.priceYearly, 'ar')}` : ''}`);
  }
  const casesChanged = a.casesPerMonth !== b.casesPerMonth;
  const casesEn = (n: number | null) => (n === null ? 'unlimited cases' : `${numText(n, 'en')} cases a month`);
  const casesAr = (n: number | null) => (n === null ? 'حالات غير محدودة' : `${numText(n, 'ar')} حالة شهرياً`);
  if (casesChanged) {
    partsEn.push(`the plan “${nameEn}” gives ${casesEn(a.casesPerMonth)} instead of ${casesEn(b.casesPerMonth)}`);
    partsAr.push(`تمنح باقة «${nameAr}» ${casesAr(a.casesPerMonth)} بدلاً من ${casesAr(b.casesPerMonth)}`);
  }
  const priceChanged = a.priceMonthly !== b.priceMonthly || a.priceYearly !== b.priceYearly;
  const tailEn = `${priceChanged ? 'A plan you have already paid keeps running at the price you paid; the new price applies to plan payments you start after that day. ' : ''}${casesChanged ? 'The cases a month apply to everyone on the plan from that day, plans already paid included.' : ''}`.trim();
  const tailAr = `${priceChanged ? 'الباقة التي دفعتَ ثمنها تستمر بالسعر الذي دفعتَه، ويسري السعر الجديد على دفعات الباقة التي تبدؤها بعد ذلك اليوم. ' : ''}${casesChanged ? 'يسري عدد الحالات الشهري على كل مشتركي الباقة من ذلك اليوم، بما فيهم من دفع مسبقاً.' : ''}`.trim();
  return {
    titleEn: `The plan “${nameEn}” changes on ${d('en')}`,
    titleAr: `باقة «${nameAr}» تتغيّر في ${d('ar')}`,
    bodyEn: `From ${d('en')}, ${partsEn.join(' and ')}. ${tailEn}`.trim(),
    bodyAr: `من ${d('ar')} ${partsAr.join(' و')}. ${tailAr}`.trim(),
  };
}

/** The facts the words must not contradict. Each says whether the owner's words (either language) seem to promise the opposite. */
export interface NoticeCheck {
  id: string;
  /** True when the words seem to say something the system does not do. */
  warn: boolean;
}

const digitsOf = (text: string): string =>
  text
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/(\d)[,٬](?=\d{3}\b)/g, '$1')
    .replace(/٫/g, '.');

/** Does the text mention the number (in Western or Arabic-Indic digits)? */
const mentionsNumber = (text: string, n: number): boolean => new RegExp(`(^|[^0-9.])${String(n).replace('.', '\\.')}(?![0-9])`).test(digitsOf(text));

/**
 * The short checklist beside the editor: the facts about how charging works today (see {@link defaultNotice}) and whether the words promise otherwise.
 * It looks for the common wrong promises in English and Arabic; it cannot read minds, so it says "seems".
 */
export function noticeChecks(c: NoticeContext, notice: ProposalNotice): NoticeCheck[] {
  const en = `${notice.titleEn} ${notice.bodyEn}`;
  const ar = `${notice.titleAr} ${notice.bodyAr}`;
  const says = (reEn: RegExp, reAr: RegExp) => reEn.test(en) || reAr.test(ar);
  const startDay = zonedParts(c.startsAt, DEFAULT_TIME_ZONE).day;
  const monthEn = dateText(c.startsAt, 'en').split(' ')[1]!.slice(0, 3).toLowerCase();
  const monthAr = dateText(c.startsAt, 'ar').split(' ')[1] ?? '';
  // the day must be written in BOTH languages (a dentist reads the one of their screen)
  const startNamed = mentionsNumber(en, startDay) && en.toLowerCase().includes(monthEn) && mentionsNumber(ar, startDay) && monthAr !== '' && ar.includes(monthAr);
  const out: NoticeCheck[] = [];

  if (c.kind === 'price_per_case') {
    const price = (c.after as PricePerCaseValue).pricePerCase / 100;
    out.push({
      id: 'wallet_is_money',
      warn: c.direction === 'rise' && says(/same (number of )?cases|keeps? (all )?(of )?your cases|cases? (in your wallet )?(will )?(stay|remain)|balance (will be )?(converted|kept)/i, /نفس عدد|يبقى عدد الحالات|تبقى حالاتك/),
    });
    out.push({ id: 'paid_stays_paid', warn: says(/refund|money back|pay (the )?difference|charged again|extra charge on/i, /استرداد|استرجاع|فرق السعر/) });
    out.push({ id: 'plans_not_affected', warn: says(/plans? (will )?(cost|be) (more|higher)|your plan (price|cost) (will )?(rise|increase|change)/i, /(باقتك|الباقات).{0,30}(ترتفع|أغلى|سترتفع)/) });
    out.push({ id: 'price_named', warn: !(mentionsNumber(en, price) && mentionsNumber(ar, price)) });
  } else if (c.kind === 'plan') {
    const a = c.after as PlanValue;
    const b = c.before as PlanValue;
    const priceChanged = a.priceMonthly !== b.priceMonthly || a.priceYearly !== b.priceYearly;
    out.push({ id: 'no_auto_charge', warn: says(/(charged|renew\w*|deducted)\s+automatically|automatic(ally)?\s+(charge|renew|deduct)/i, /تلقائي/) });
    if (priceChanged) {
      out.push({ id: 'paid_plan_keeps_price', warn: says(/already paid[^.;]{0,40}(new price|pay more)|you will pay (more|the new price) (now|immediately)/i, /(دفعتَ|دفعت)[^.،]{0,40}السعر الجديد/) });
      out.push({ id: 'price_named', warn: !(mentionsNumber(en, a.priceMonthly / 100) && mentionsNumber(ar, a.priceMonthly / 100)) && a.priceMonthly !== b.priceMonthly });
    }
    if (a.casesPerMonth !== b.casesPerMonth) {
      out.push({ id: 'cases_apply_now', warn: says(/(already paid|current plan|existing).{0,60}(not (be )?affected|keep (their|your) (current )?cases)/i, /(دفعتَ|دفعت|الحالية).{0,60}(لن تتأثر|بدون تغيير)/) });
    }
  } else {
    out.push({ id: 'trial_live', warn: says(/only (new|future) (accounts|dentists)|new (accounts|dentists) only|only for new/i, /الجدد فقط|للحسابات الجديدة فقط/) });
  }
  out.push({ id: 'start_named', warn: !startNamed });
  return out;
}
