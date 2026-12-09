import { isRealTime, wallDaysUntil } from '@casecapture/shared';
import { dateText, dateTimeText, userTimeZone } from '@/lib/dates';
import {
  CASE_VIDEO_CLEAN_WALLET_CYCLE,
  SHARE_DOWNLOAD_WALLET_CYCLE,
  SHARE_EXTRA_WALLET_CYCLE,
  CASE_VIDEO_WALLET_CYCLE,
  PATIENT_PAGE_WALLET_CYCLE,
  RECEIPT_MAX_BYTES,
  RECEIPT_MIME_TYPES,
  REFERRAL_TRIGGERS,
  SHARE_ID_RE,
  TEAM_CASE_ID_RE,
  TEAM_STAGE_ID_RE,
  TEAM_CASE_WALLET_CYCLE,
  TEAM_ENTRY_KINDS,
  isStaffRole,
  normalizePhone,
  yearlyPoolCases,
  type BillingCycle,
  type LicenceClaims,
  type LocalizedText,
  type NotificationDto,
  type PackDto,
  type PaymentPreview,
  type PaymentRequestDto,
  type PlanDto,
  type QuotaPeriod,
  type ReferralTrigger,
  type StaffRole,
  type SubscriptionResponse,
  type TeamEntryKind,
  type WalletLedgerEntryDto,
  type WalletPageEntryDto,
  type WalletResponse,
} from '@casecapture/shared';
import { SHARED_ROUTE, sharedCaseRoute } from '@/features/team/links';

/** Pure helpers behind the plan, checkout and notification screens (no React, no network) so they are easy to test. */

const DAY_MS = 24 * 60 * 60 * 1000;

/* ------------------------------ money & text ------------------------------ */

/** Arabic money ends "ج.م" (the currency's own trailing dot met a sentence's full stop: "50 ج.م.."). Western digits (owner 2026-11-28). English is untouched. */
const arMoney = (text: string, lang: string): string => (lang === 'ar' ? text.replace(/ج\.م\.(\u200f)?/g, 'ج.م$1') : text);

/** Piasters → "EGP 250" / "250 ج.م". Whole pounds only: prices are set in whole pounds. */
export function formatMoney(piasters: number, lang: string): string {
  return arMoney(new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 0 }).format(piasters / 100), lang);
}

/** Piasters to money with cents when there are any: "EGP 5", "EGP 2.50". Used for wallet amounts, which are not always whole pounds. */
export function formatMoneyExact(piasters: number, lang: string): string {
  const whole = piasters % 100 === 0;
  return arMoney(new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', { style: 'currency', currency: 'EGP', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(piasters / 100), lang);
}

/** Piasters to money with at most one decimal: "EGP 6.7" (used for "about EGP 6.7 per case"). */
export function formatMoneyApprox(piasters: number, lang: string): string {
  return arMoney(new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', { style: 'currency', currency: 'EGP', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(piasters / 100), lang);
}

/** Piasters to money with two decimals, always: "EGP 6.67", "EGP 5.00" (a price per case, where the cents matter). */
export function formatMoneyCents(piasters: number, lang: string): string {
  return arMoney(new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', { style: 'currency', currency: 'EGP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(piasters / 100), lang);
}

/** What the dentist typed in the "other amount" box (whole pounds, Arabic digits work too) to piasters; null when it is not a whole number above zero. */
export function parsePounds(text: string): number | null {
  const digits = text
    .trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (!/^\d{1,7}$/.test(digits)) return null;
  const pounds = Number(digits);
  return pounds > 0 ? pounds * 100 : null;
}

export const pick = (text: LocalizedText | string | null | undefined, lang: string): string => {
  if (!text) return '';
  if (typeof text === 'string') return text;
  return (lang === 'ar' ? text.ar : text.en) || text.en;
};

/** A date on the dentist's own calendar (their time zone, summer time included). A moment that is not real (0, missing) prints a dash, never "1 January 1970". */
export function formatDate(iso: string | number, lang: string, withYear = true): string {
  return dateText(iso, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }) || '–';
}

export function formatDateTime(iso: string | number, lang: string): string {
  return dateTimeText(iso, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) || '–';
}

/** Does the plan have a yearly option? (The owner may leave the yearly price out.) */
export const hasYearly = (plan: Pick<PlanDto, 'priceYearly'>): boolean => plan.priceYearly !== null && plan.priceYearly > 0;

/** Is there any plan with a yearly option? The yearly switch is shown only then. */
export const anyYearly = (plans: readonly Pick<PlanDto, 'priceYearly'>[]): boolean => plans.some(hasYearly);

/** The price of a cycle. Yearly on a plan without a yearly price counts as 12 months (callers hide that choice anyway). */
export const priceOf = (plan: Pick<PlanDto, 'priceMonthly' | 'priceYearly'>, billing: BillingCycle): number =>
  billing === 'yearly' && hasYearly(plan) ? plan.priceYearly! : billing === 'yearly' ? plan.priceMonthly * 12 : plan.priceMonthly;

/** What a year costs per month when paid yearly (rounded to a whole piaster). */
export const yearlyPerMonth = (plan: Pick<PlanDto, 'priceYearly'>): number => (hasYearly(plan) ? Math.round(plan.priceYearly! / 12) : 0);

/** "Save 17%": how much cheaper a year is than 12 monthly payments. 0 when there is no saving. */
export function yearlySavingPercent(plan: Pick<PlanDto, 'priceMonthly' | 'priceYearly'>): number {
  if (!hasYearly(plan)) return 0;
  const twelve = plan.priceMonthly * 12;
  if (twelve <= 0 || plan.priceYearly! >= twelve) return 0;
  return Math.round((1 - plan.priceYearly! / twelve) * 100);
}

/** The biggest yearly saving over all plans (shown on the toggle). */
export const bestSavingPercent = (plans: PlanDto[]): number => plans.reduce((m, p) => Math.max(m, yearlySavingPercent(p)), 0);

/* ------------------------------ what to offer for each plan ------------------------------ */

export type PlanAction = 'current' | 'upgrade' | 'choose' | 'switch';

export interface CurrentRef {
  planCode: string;
  billing: BillingCycle;
}

/** Same rule as the server: a different plan whose monthly-equivalent price is strictly higher is an upgrade. */
const perYear = (plan: Pick<PlanDto, 'priceMonthly' | 'priceYearly'>, billing: BillingCycle) => (billing === 'yearly' ? (hasYearly(plan) ? plan.priceYearly! : plan.priceMonthly * 12) : plan.priceMonthly * 12);

/**
 * The button a plan card shows, given the billing choice on the toggle:
 *  - current:  the plan you are on, with this billing (renewing is done from the "your plan" card)
 *  - switch:   the plan you are on, but the other billing
 *  - upgrade:  a different plan that costs more per month → starts now, leftover days carry over
 *  - choose:   anything else (cheaper plan, or no paid plan yet) → starts when the current one ends, or right away on the trial
 */
export function planAction(plan: PlanDto, billing: BillingCycle, current: CurrentRef | null, allPlans: PlanDto[]): PlanAction {
  if (!current) return 'choose';
  if (current.planCode === plan.code) return current.billing === billing ? 'current' : 'switch';
  const cur = allPlans.find((p) => p.code === current.planCode);
  if (cur && perYear(plan, billing) > perYear(cur, current.billing)) return 'upgrade';
  return 'choose';
}

/* ------------------------------ where the dentist stands ------------------------------ */

export interface Standing {
  kind: 'trial' | 'plan';
  planCode: string | null;
  /** Localized on screen; the licence card only has one name. */
  planName: LocalizedText | string;
  billing: BillingCycle | null;
  endsAt: string | null;
  daysLeft: number | null;
  /** null = unlimited. For the trial: the free-case limit. */
  limit: number | null;
  used: number;
  bonusRemaining: number;
  periodEnd: string | null;
  /** What `limit` covers: 'month' (resets every month; also the trial and old cards) or 'year' (a yearly pool for the whole subscription). */
  period: QuotaPeriod;
}

/** "N days left": whole days on the dentist's own wall clock, rounded up (a clock change in between does not add a day). null when there is no (real) end. */
const daysLeftUntil = (endIso: string | null, now: number): number | null => {
  const end = endIso ? Date.parse(endIso) : Number.NaN;
  return isRealTime(end) ? Math.max(0, wallDaysUntil(now, end, userTimeZone())) : null;
};

/** From the server's answer. `pending` = cases counted on this device that the server has not been told about yet. */
export function standingFromSubscription(sub: SubscriptionResponse, pending: number, now: number): Standing {
  const u = sub.usage;
  if (!sub.current) {
    return {
      kind: 'trial',
      planCode: null,
      planName: '',
      billing: null,
      endsAt: null,
      daysLeft: null,
      limit: sub.trial.limit,
      used: Math.min(sub.trial.limit, sub.trial.used + pending),
      bonusRemaining: u.bonusRemaining,
      periodEnd: null,
      period: 'month',
    };
  }
  const expired = u.periodEnd !== null && now > new Date(u.periodEnd).getTime();
  return {
    kind: 'plan',
    planCode: sub.current.planCode,
    planName: sub.current.planName,
    billing: sub.current.billing,
    endsAt: sub.current.endsAt,
    daysLeft: daysLeftUntil(sub.current.endsAt, now),
    limit: u.monthlyLimit,
    used: (expired ? 0 : u.usedThisPeriod) + pending,
    bonusRemaining: u.bonusRemaining,
    periodEnd: u.periodEnd,
    period: u.period === 'year' ? 'year' : 'month',
  };
}

/** From the licence card kept on this device: used when the server has not answered (offline). */
export function standingFromLicence(claims: LicenceClaims, pending: number, now: number): Standing {
  const q = claims.quota;
  if (q.isTrial) {
    return {
      kind: 'trial',
      planCode: null,
      planName: '',
      billing: null,
      endsAt: null,
      daysLeft: null,
      limit: q.trialLimit,
      used: Math.min(q.trialLimit, q.trialUsed + pending),
      bonusRemaining: q.bonusRemaining,
      periodEnd: null,
      period: 'month',
    };
  }
  const ends = claims.subscriptionEnd ? new Date(claims.subscriptionEnd).toISOString() : null;
  const expired = q.periodEnd > 0 && now > q.periodEnd;
  return {
    kind: 'plan',
    planCode: claims.plan.id,
    planName: claims.plan.name,
    billing: claims.plan.billing,
    endsAt: ends,
    daysLeft: daysLeftUntil(ends, now),
    limit: q.monthlyLimit,
    used: (expired ? 0 : q.usedThisPeriod) + pending,
    bonusRemaining: q.bonusRemaining,
    periodEnd: q.periodEnd > 0 ? new Date(q.periodEnd).toISOString() : null,
    period: q.period === 'year' ? 'year' : 'month',
  };
}

/** Cases left this month (or of the free trial); null = unlimited. Bonus cases count on top of a monthly limit. */
export function casesLeft(s: Standing): number | null {
  if (s.limit === null) return null;
  return Math.max(0, s.limit + (s.kind === 'plan' ? s.bonusRemaining : 0) - s.used);
}

/**
 * The server's rule (EARLY_RENEWAL_MAX_TAIL_DAYS): a plan with MORE than this many days still to run after its current allowance month has
 * "more allowance coming", so a waiting renewal never starts early because of it.
 */
const EARLY_RENEWAL_MAX_TAIL_DAYS = 7;

/**
 * Would a renewal that is paid and waiting start the moment this plan's cases run out? The same conditions the server uses to start it
 * (`planCasesCanRunOut`): a monthly plan or a yearly pool, a finite limit, and no long tail of extra days after the current month (a pool's
 * window ends with the subscription, so it never has one). When the dates are unknown it answers no, so nothing is promised that may not happen.
 */
export function startsWhenUsedUp(s: Standing): boolean {
  if (s.kind !== 'plan' || s.limit === null || s.limit <= 0) return false;
  if (s.period === 'year') return true;
  if (s.billing !== 'monthly' || !s.endsAt || !s.periodEnd) return false;
  return new Date(s.endsAt).getTime() - new Date(s.periodEnd).getTime() <= EARLY_RENEWAL_MAX_TAIL_DAYS * DAY_MS;
}

/* ------------------------------ checkout ------------------------------ */

/** A plan with its billing cycle already chosen (the plan cards): the checkout goes straight to the summary. */
type PlanTarget = { kind: 'plan'; planCode: string; billing: BillingCycle; choose?: undefined; heading?: undefined };

/**
 * "Renew" / "Choose your plan": the checkout opens on a "How long?" step. `planCode` null = the plan the dentist is on (or the only
 * paid plan, for a free trial), worked out inside the pop-up once the prices are loaded. `billing` is only the starting choice; without it
 * the dentist's current cycle is used. `heading` 'choose' titles the pop-up "Choose your plan" instead of "Renew {name}".
 */
type ChooseTarget = { kind: 'plan'; choose: true; planCode: string | null; billing?: BillingCycle; heading?: 'renew' | 'choose' };

export type CheckoutTarget = PlanTarget | ChooseTarget | { kind: 'pack'; packCode: string } | { kind: 'topup'; topupAmount: number };

/** What is sent to the server for a plan payment: exactly this (the server's schema is strict), never the pop-up's own flags. */
export type PlanPaymentTarget = { kind: 'plan'; planCode: string; billing: BillingCycle };

/** The cycle a renew pop-up starts on: the one the dentist is on now (yearly stays yearly), a trial starts on monthly. */
export const defaultCycle = (standing: Pick<Standing, 'kind' | 'billing'> | null | undefined): BillingCycle => (standing?.kind === 'plan' && standing.billing === 'yearly' ? 'yearly' : 'monthly');

/** One choice in the "How long?" step. Money is piasters. */
export interface CycleOption {
  cycle: BillingCycle;
  price: number;
  /** Unlimited plan: no case count, no per-case price. */
  unlimited: boolean;
  /** Cases the payment gives: one month's cases, or the whole year's pool. null = unlimited. */
  cases: number | null;
  /** Yearly only: the plan's free bonus cases inside `cases` (0 = none). */
  bonus: number;
  /** Price per case in piasters (rounded); null = unlimited. */
  perCase: number | null;
  /** Yearly only: what a year saves against twelve monthly payments (0 unless it is really cheaper). */
  saving: number;
  /** Yearly only: true ONLY when a case really costs less on the yearly price than on the monthly one. */
  bestValue: boolean;
}

/**
 * The two choices of the "How long?" step for a plan: `month` always, `year` only when the plan has a yearly price (no dead option).
 * "Best value" is never claimed unless the yearly price per case is lower than the monthly one (an unlimited plan: unless the year costs less
 * than twelve months). A missing bonus on a price list saved before bonuses existed counts as 0.
 */
export function cycleOptions(plan: Pick<PlanDto, 'priceMonthly' | 'priceYearly' | 'casesPerMonth' | 'yearlyBonusCases'>): { month: CycleOption; year: CycleOption | null } {
  const cpm = plan.casesPerMonth;
  const month: CycleOption = { cycle: 'monthly', price: plan.priceMonthly, unlimited: cpm === null, cases: cpm, bonus: 0, perCase: cpm === null || cpm <= 0 ? null : Math.round(plan.priceMonthly / cpm), saving: 0, bestValue: false };
  if (!hasYearly(plan)) return { month, year: null };
  const yearly = plan.priceYearly!;
  const pool = yearlyPoolCases(cpm, plan.yearlyBonusCases);
  const bonus = pool === null || cpm === null ? 0 : pool - cpm * 12;
  const perCase = pool === null || pool <= 0 ? null : Math.round(yearly / pool);
  const bestValue = pool === null || cpm === null ? yearly < plan.priceMonthly * 12 : pool > 0 && cpm > 0 && yearly * cpm < plan.priceMonthly * pool;
  const year: CycleOption = { cycle: 'yearly', price: yearly, unlimited: pool === null, cases: pool, bonus, perCase, saving: Math.max(0, plan.priceMonthly * 12 - yearly), bestValue };
  return { month, year };
}

/** The pool a yearly payment on this plan gives right now (null = unlimited plan). A price list saved before bonuses existed counts the bonus as 0. */
export const poolOf = (plan: Pick<PlanDto, 'casesPerMonth' | 'yearlyBonusCases'>): number | null => yearlyPoolCases(plan.casesPerMonth, plan.yearlyBonusCases);

export type PreviewNote =
  | { kind: 'extraDays'; days: number }
  /** Early renewal: the cases of the current plan are used up, so the new month starts as soon as the payment is confirmed. */
  | { kind: 'startsNow' }
  /** Queued behind the current period; `casesLeft` = plan cases still to use until then (null = not worth saying). */
  | { kind: 'scheduled'; startsAt: string; casesLeft: number | null }
  | null;

/**
 * The one sentence under the price: leftover days of an upgrade, "starts as soon as we confirm your payment" (cases used up),
 * or "starts on {date}, when your current month ends" (cases left, so nothing is lost).
 */
export function previewNote(p: Pick<PaymentPreview, 'kind' | 'isUpgrade' | 'extraDays' | 'scheduled' | 'startsAt'> & Partial<Pick<PaymentPreview, 'renewsNow' | 'casesLeft'>>): PreviewNote {
  if (p.kind !== 'plan') return null;
  if (p.isUpgrade && p.extraDays > 0) return { kind: 'extraDays', days: p.extraDays };
  if (p.renewsNow && !p.isUpgrade) return { kind: 'startsNow' };
  if (p.scheduled && p.startsAt) return { kind: 'scheduled', startsAt: p.startsAt, casesLeft: p.casesLeft && p.casesLeft > 0 ? p.casesLeft : null };
  return null;
}

/**
 * The sentence for a preview note, in the reader's language. `plan` = what is being bought (its cases decide "with 15 new cases").
 * Plurals (English one/other, Arabic zero/one/two/few/many) come from the translation keys.
 */
export function previewNoteText(
  note: NonNullable<PreviewNote>,
  t: (key: string, opts?: Record<string, unknown>) => string,
  lang: string,
  /**
   * `poolCases` = the cases of a yearly payment (the server's promise, else worked out from the plan); `currentPeriod` = what the
   * dentist's CURRENT plan covers now, so a queued renewal says "when your current year ends" for a yearly pool.
   */
  plan: { billing: BillingCycle; casesPerMonth: number | null; poolCases?: number | null; currentPeriod?: QuotaPeriod } | null,
): string {
  switch (note.kind) {
    case 'extraDays':
      return t('checkout.extraDays', { count: note.days });
    case 'startsNow':
      if (!plan || plan.casesPerMonth === null) return t('checkout.startsNowUnlimited');
      if (plan.billing === 'yearly') return t('checkout.startsNowYearly', { count: plan.poolCases ?? yearlyPoolCases(plan.casesPerMonth) ?? 0 });
      return t('checkout.startsNow', { count: plan.casesPerMonth });
    case 'scheduled':
      if (note.casesLeft === null) return t('checkout.scheduled', { date: formatDate(note.startsAt, lang) });
      return t(plan?.currentPeriod === 'year' ? 'checkout.scheduledLeftYear' : 'checkout.scheduledLeft', { date: formatDate(note.startsAt, lang), count: note.casesLeft });
  }
}

export type RequestTiming = { kind: 'now' } | { kind: 'on'; startsAt: string } | null;

/**
 * When a PENDING plan request will start if it is approved: "now" (early renewal, the cases are used up) or on a date (queued).
 * Uses what approving would do right now (`outcome`, sent with the lists) and falls back to what was promised when the dentist asked
 * (`preview`). Upgrades and first plans start at approval too, but there is nothing to explain there: null.
 */
export function requestTiming(r: Pick<PaymentRequestDto, 'kind' | 'status' | 'preview' | 'outcome'>): RequestTiming {
  if (r.kind !== 'plan' || r.status !== 'pending') return null;
  const o = r.outcome ?? r.preview;
  if (o.isUpgrade) return null;
  if (o.renewsNow) return { kind: 'now' };
  if (o.scheduled && o.startsAt) return { kind: 'on', startsAt: o.startsAt };
  return null;
}

export type ReceiptProblem = 'receipt_required' | 'receipt_too_large' | 'receipt_type_invalid';

/** The same rules the server applies (it re-checks the real file bytes): a file, up to 8 MB, JPG / PNG / WebP / PDF. */
export function validateReceipt(file: { size: number; type: string } | null | undefined): ReceiptProblem | null {
  if (!file || file.size <= 0) return 'receipt_required';
  if (file.size > RECEIPT_MAX_BYTES) return 'receipt_too_large';
  if (!(RECEIPT_MIME_TYPES as readonly string[]).includes(file.type)) return 'receipt_type_invalid';
  return null;
}

const TX_REF_RE = /^[A-Za-z0-9_\- ]+$/;

export interface ReceiptFields {
  senderPhone: string;
  transactionRef: string;
  file: { size: number; type: string } | null;
  /** The phone read the transaction id off the picture: the box may then stay empty (it is only checked when something is typed). */
  refOptional?: boolean;
}

/** Field → error code, using the server's own codes so one set of messages covers both. Empty object = fine to send. */
export function validateReceiptFields(f: ReceiptFields): Record<string, string> {
  const out: Record<string, string> = {};
  if (!normalizePhone(f.senderPhone)) out.senderPhone = 'phone_invalid';
  const ref = f.transactionRef.trim();
  if (ref ? ref.length > 64 || !TX_REF_RE.test(ref) : !f.refOptional) out.transactionRef = 'transaction_ref_invalid';
  const problem = validateReceipt(f.file);
  if (problem) out.receipt = problem;
  return out;
}

/** The text fields of a submission (never the amount: the server always works out the price itself). */
export type SubmissionFields = (
  | { kind: 'plan'; planCode: string; billing: BillingCycle }
  | { kind: 'pack'; packCode: string }
  /** A wallet top-up: `topupAmount` in piasters (the server checks the owner's minimum and works out the bonus). */
  | { kind: 'topup'; topupAmount: number }
) & {
  method: 'instapay' | 'vodafone_cash';
  senderPhone: string;
  transactionRef: string;
  /** UUID chosen once per checkout attempt and reused by every retry, so the server can drop duplicates. */
  clientRequestId: string;
};

export function toFormData(fields: SubmissionFields, receipt: Blob, fileName: string): FormData {
  const fd = new FormData();
  fd.set('kind', fields.kind);
  if (fields.kind === 'plan') {
    fd.set('planCode', fields.planCode);
    fd.set('billing', fields.billing);
  } else if (fields.kind === 'pack') {
    fd.set('packCode', fields.packCode);
  } else {
    fd.set('topupAmount', String(fields.topupAmount));
  }
  fd.set('method', fields.method);
  fd.set('senderPhone', fields.senderPhone);
  // The id is optional when the server reads the screenshot: an empty one is simply not sent.
  if (fields.transactionRef.trim() !== '') fd.set('transactionRef', fields.transactionRef.trim());
  fd.set('clientRequestId', fields.clientRequestId);
  fd.set('receipt', receipt, fileName);
  return fd;
}

/* ------------------------------ requests & notifications ------------------------------ */

export const requestTitle = (r: Pick<PaymentRequestDto, 'kind' | 'planName' | 'packName'>, lang: string): string =>
  r.kind === 'plan' ? pick(r.planName, lang) : r.kind === 'pack' ? pick(r.packName, lang) : lang === 'ar' ? 'شحن رصيد' : 'Credit recharge';

export function packLabel(p: Pick<PackDto, 'name' | 'cases'>, lang: string): string {
  return pick(p.name, lang) || `+${p.cases}`;
}

const asTrigger = (v: unknown): ReferralTrigger => ((REFERRAL_TRIGGERS as readonly unknown[]).includes(v) ? (v as ReferralTrigger) : 'first_export');

export type SharedNoticeType = 'shared_joined' | 'shared_activity' | 'shared_removed' | 'shared_invited' | 'shared_turn' | 'shared_mention' | 'shared_suggested';

export type NoticeView =
  | { kind: 'plan_active'; name: string; endsAt: string | null; scheduled: boolean; startsAt: string | null; renewedEarly: boolean; monthlyCases: number | null; poolCases: number | null; startsWhenUsedUp: boolean; startedBecause: 'cases_used_up' | null; paidAt: string | null }
  | { kind: 'pack_added'; cases: number }
  | { kind: 'topup_added'; amount: number; bonus: number; credited: number }
  | { kind: 'rejected'; name: string; note: string }
  | { kind: 'submitted'; name: string; user: string }
  | { kind: 'expiring'; endsAt: string | null }
  | { kind: 'level_reached'; level: string; giftCredits: number }
  | { kind: 'referral_reward'; role: 'inviter' | 'invitee' | 'sharer'; credits: number; amount: number; trigger: ReferralTrigger }
  | { kind: 'team_promoted'; role: StaffRole | null }
  | { kind: 'portfolio_taken_down' }
  | { kind: 'stage_specialist'; fromName: string; stageTitle: string }
  /** A colleague joined from a case this dentist shared. Carries nothing: no name, no case. */
  | { kind: 'share_signup' }
  /** A viewer asked a question about a shared case (Pro). Carries nothing: the question is locked, and this device opens it. */
  | { kind: 'share_ask' }
  /** A patient needs a look (a low rating, some pain, a call request). Carries nothing: not a word about the patient; Home's "Patient ratings" card lists who. */
  | { kind: 'patient_low' }
  /** A dentist this one follows updated the shared case. Carries only the sharer's name (never the case): the title stays on the follower's own device. */
  | { kind: 'share_updated'; fromName: string }
  /**
   * A team case notice (joined / activity / removed / invited / turn / mention / suggested): one view, worded and linked by `type`. Only an id, a name and an entry kind (one of six words)
   * ever travel: never a patient or a case title. `teamCaseId` is '' when it is missing or malformed; `entry` is the kind of a `shared_activity` notice (null
   * when missing or unknown, and always null on the other types). `stageId` is the structural id of the stage a `shared_mention` points at (`p:1`, `x:abc`), else null.
   */
  | { kind: 'shared'; type: SharedNoticeType; teamCaseId: string; fromName: string; entry: TeamEntryKind | null; stageId: string | null; inviteId: string | null }
  | { kind: 'unknown' };

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const loc = (v: unknown, lang: string): string => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const o = v as Partial<LocalizedText>;
    return (lang === 'ar' ? o.ar : o.en) || o.en || o.ar || '';
  }
  return '';
};

/** Turn a stored notification into something the screen can word (in the reader's language). */
export function describeNotification(n: Pick<NotificationDto, 'type' | 'data'>, lang: string): NoticeView {
  const d = n.data ?? {};
  switch (n.type) {
    case 'payment_approved':
      if (d.kind === 'pack') return { kind: 'pack_added', cases: num(d.cases) ?? 0 };
      if (d.kind === 'topup') return { kind: 'topup_added', amount: num(d.amount) ?? 0, bonus: num(d.bonus) ?? 0, credited: num(d.credited) ?? num(d.amount) ?? 0 };
      return { kind: 'plan_active', name: loc(d.name, lang), endsAt: str(d.endsAt), scheduled: d.scheduled === true, startsAt: str(d.startsAt), renewedEarly: d.renewedEarly === true, monthlyCases: num(d.monthlyCases), poolCases: num(d.poolCases), startsWhenUsedUp: d.startsWhenUsedUp === true, startedBecause: d.startedBecause === 'cases_used_up' ? 'cases_used_up' : null, paidAt: str(d.paidAt) };
    case 'payment_rejected':
      return { kind: 'rejected', name: loc(d.name, lang), note: str(d.note) ?? '' };
    case 'payment_request_submitted':
      return { kind: 'submitted', name: loc(d.name, lang), user: str(d.userName) ?? '' };
    case 'subscription_expiring':
      return { kind: 'expiring', endsAt: str(d.endsAt) };
    case 'level_reached':
      return { kind: 'level_reached', level: str(d.level) ?? '', giftCredits: num(d.giftCredits) ?? 0 };
    case 'referral_reward':
      // Notices saved before the owner could choose the trigger have none: they were paid on the first export.
      return { kind: 'referral_reward', role: d.role === 'inviter' || d.role === 'sharer' ? d.role : 'invitee', credits: num(d.credits) ?? 0, amount: num(d.amount) ?? 0, trigger: asTrigger(d.trigger) };
    case 'portfolio_taken_down':
      return { kind: 'portfolio_taken_down' };
    case 'team_promoted':
      return { kind: 'team_promoted', role: isStaffRole(String(d.role)) ? (d.role as StaffRole) : null };
    case 'stage_specialist':
      // A colleague named you specialist for a stage: only their name and the stage's title travel (never a patient or a case). Capped again here, whatever arrives.
      return { kind: 'stage_specialist', fromName: (str(d.fromName) ?? '').slice(0, 120), stageTitle: (str(d.stageTitle) ?? '').slice(0, 80) };
    case 'share_signup':
      return { kind: 'share_signup' };
    case 'share_ask':
      return { kind: 'share_ask' };
    case 'patient_low':
      return { kind: 'patient_low' };
    case 'share_updated':
      return { kind: 'share_updated', fromName: (str(d.fromName) ?? '').trim().slice(0, 120) };
    case 'shared_joined':
    case 'shared_activity':
    case 'shared_removed':
    case 'shared_invited':
    case 'shared_turn':
    case 'shared_mention':
    case 'shared_suggested':
      // Only an id and a name travel (never a patient or a case title). Checked again here, whatever arrives.
      return {
        kind: 'shared',
        type: n.type,
        teamCaseId: TEAM_CASE_ID_RE.test(String(d.teamCaseId)) ? String(d.teamCaseId) : '',
        fromName: (str(d.fromName) ?? '').trim().slice(0, 120),
        entry: n.type === 'shared_activity' && (TEAM_ENTRY_KINDS as readonly unknown[]).includes(d.kind) ? (d.kind as TeamEntryKind) : null,
        stageId: n.type === 'shared_mention' && typeof d.stageId === 'string' && TEAM_STAGE_ID_RE.test(d.stageId) ? d.stageId : null,
        inviteId: n.type === 'shared_invited' && typeof d.inviteId === 'string' && SHARE_ID_RE.test(d.inviteId) ? d.inviteId : null,
      };
    default:
      return { kind: 'unknown' };
  }
}

/**
 * Where a team case notice leads. A named invitation opens the accept screen; joined and activity open the case itself. A notice that the case is no longer
 * available goes to the shared list. A missing or malformed id leads to the list.
 */
export function sharedNoticeLink(v: { type: SharedNoticeType; teamCaseId: string; stageId?: string | null; inviteId?: string | null }): string {
  if (v.type === 'shared_removed') return SHARED_ROUTE;
  if (!TEAM_CASE_ID_RE.test(v.teamCaseId)) return SHARED_ROUTE;
  const base = sharedCaseRoute(v.teamCaseId);
  if (v.type === 'shared_invited' && v.inviteId && SHARE_ID_RE.test(v.inviteId)) return `${base}?invite=${v.inviteId}`;
  // Round 7: "it is your turn" and "a colleague suggests" land on the Overview; a mention opens the Journey with that stage's comments (or just the Journey when the stage is not named).
  if (v.type === 'shared_turn' || v.type === 'shared_suggested') return `${base}?tab=overview`;
  if (v.type === 'shared_mention') return v.stageId && TEAM_STAGE_ID_RE.test(v.stageId) ? `${base}?tab=journey&comments=${v.stageId}` : `${base}?tab=journey`;
  return base;
}

/**
 * Where a bell notice leads (the row is a link). The phone notification of the same notice opens the same place: `pushLink` in packages/shared/src/push.ts, and a test
 * (logic.test.ts) holds the two together. Staff-only: a new payment request goes to the console's requests list.
 */
export function noticeTarget(view: NoticeView): string {
  if (view.kind === 'submitted') return '/admin/requests';
  if (view.kind === 'team_promoted') return '/admin';
  if (view.kind === 'portfolio_taken_down') return '/portfolio';
  if (view.kind === 'stage_specialist') return '/cases';
  if (view.kind === 'share_signup') return '/';
  // The "Followed cases" section of the Cases page: it opens the case with the key this device keeps (the same place the phone notice opens).
  if (view.kind === 'share_updated') return '/cases';
  // A viewer's question: the cases list (the question itself is shown in the bell and on the link's card).
  if (view.kind === 'share_ask') return '/cases';
  // A patient needs a look: Patient feedback, where "Needs a look" lists them (the phone notice opens the same place).
  if (view.kind === 'patient_low') return '/feedback';
  if (view.kind === 'shared') return sharedNoticeLink(view);
  return '/subscription';
}

/** Notifications that change what the dentist can do: the licence card must be refreshed when one arrives. */
export const changesEntitlement = (n: Pick<NotificationDto, 'type'>): boolean => n.type === 'payment_approved' || n.type === 'level_reached' || n.type === 'referral_reward';

/* ------------------------------ wallet ------------------------------ */

/** How many history rows the wallet card shows before "See all". */
export const WALLET_RECENT = 10;

/**
 * The words for a ledger row: a translation key under `wallet.kind.*`. A charge with cycle 0 is the case's patient page (see PATIENT_PAGE_WALLET_CYCLE); one with
 * cycle -1 is the case shared with colleagues (see TEAM_CASE_WALLET_CYCLE); cycle -2 is the case's video (see CASE_VIDEO_WALLET_CYCLE); cycle -3 is removing the CaseCapture line from it (see CASE_VIDEO_CLEAN_WALLET_CYCLE).
 */
export const ledgerKindKey = (kind: string, cycle?: number | null): string =>
  kind === 'charge' && cycle === PATIENT_PAGE_WALLET_CYCLE
    ? 'wallet.kind.page'
    : kind === 'charge' && cycle === TEAM_CASE_WALLET_CYCLE
      ? 'wallet.kind.team'
      : kind === 'charge' && cycle === CASE_VIDEO_WALLET_CYCLE
        ? 'wallet.kind.video'
        : kind === 'charge' && cycle === CASE_VIDEO_CLEAN_WALLET_CYCLE
          ? 'wallet.kind.videoClean'
          : kind === 'charge' && cycle === SHARE_EXTRA_WALLET_CYCLE
            ? 'wallet.kind.shareExtra'
            : kind === 'charge' && cycle === SHARE_DOWNLOAD_WALLET_CYCLE
              ? 'wallet.kind.shareDownload'
              : `wallet.kind.${['topup', 'bonus', 'charge', 'adjustment', 'refund'].includes(kind) ? kind : 'other'}`;

/**
 * One line of the dentist's history: a wallet movement, or a patient page or shared team case that cost no credits (a free first one, or a case of the plan, the
 * trial or a pack; the ones the wallet paid are wallet 'charge' rows of cycle 0 for a page and -1 for a shared case). Newest first.
 */
export type HistoryRow =
  | { kind: 'ledger'; id: string; at: number; entry: WalletLedgerEntryDto }
  | { kind: 'page'; id: string; at: number; source: WalletPageEntryDto['source']; what: 'patient_page' | 'team_case' | 'video' | 'video_clean' | 'share_extra' | 'share_download' };

export function historyRows(wallet: Pick<WalletResponse, 'ledger' | 'pages'> | null | undefined): HistoryRow[] {
  if (!wallet) return [];
  const rows: HistoryRow[] = [
    ...wallet.ledger.map((entry) => ({ kind: 'ledger' as const, id: entry.id, at: Date.parse(entry.createdAt) || 0, entry })),
    ...(wallet.pages ?? []).map((p) => ({ kind: 'page' as const, id: p.id, at: p.at, source: p.source, what: p.kind ?? ('patient_page' as const) })),
  ];
  return rows.sort((a, b) => b.at - a.at);
}

/* ------------------------------ owner review ------------------------------ */

export type CurrentPackage = { kind: 'trial'; remaining: number } | { kind: 'plan'; name: string; billing: BillingCycle | null; endsAt: string | null };

/** What the dentist had when they asked (the server's snapshot), ready for the owner's table: "Free trial · 1 case left" or "Basic monthly · ends 12 Oct". */
export function currentPackageOf(c: { planId: string; name: string; billing: BillingCycle | null; endsAt: string | null; trialRemaining: number }): CurrentPackage {
  if (c.planId === 'trial') return { kind: 'trial', remaining: c.trialRemaining };
  return { kind: 'plan', name: c.name, billing: c.billing, endsAt: c.endsAt };
}
