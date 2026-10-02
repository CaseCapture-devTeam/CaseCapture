import {
  RECEIPT_MAX_BYTES,
  RECEIPT_MIME_TYPES,
  REFERRAL_TRIGGERS,
  normalizePhone,
  type BillingCycle,
  type LicenceClaims,
  type LocalizedText,
  type NotificationDto,
  type PackDto,
  type PaymentPreview,
  type PaymentRequestDto,
  type PlanDto,
  type ReferralTrigger,
  type SubscriptionResponse,
} from '@casecapture/shared';

/** Pure helpers behind the plan, checkout and notification screens (no React, no network) so they are easy to test. */

const DAY_MS = 24 * 60 * 60 * 1000;

/* ------------------------------ money & text ------------------------------ */

/** Piasters → "EGP 250" / "٢٥٠ ج.م.‏". Whole pounds only: prices are set in whole pounds. */
export function formatMoney(piasters: number, lang: string): string {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 0 }).format(piasters / 100);
}

/** Piasters to money with cents when there are any: "EGP 5", "EGP 2.50". Used for wallet amounts, which are not always whole pounds. */
export function formatMoneyExact(piasters: number, lang: string): string {
  const whole = piasters % 100 === 0;
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(piasters / 100);
}

/** Piasters to money with at most one decimal: "EGP 6.7" (used for "about EGP 6.7 per case"). */
export function formatMoneyApprox(piasters: number, lang: string): string {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(piasters / 100);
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

export const pick = (text: LocalizedText | null | undefined, lang: string): string => (text ? (lang === 'ar' ? text.ar : text.en) || text.en : '');

export function formatDate(iso: string | number, lang: string, withYear = true): string {
  return new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) });
}

export function formatDateTime(iso: string | number, lang: string): string {
  return new Date(iso).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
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
}

export const daysLeftUntil = (endIso: string | null, now: number): number | null => (endIso ? Math.max(0, Math.ceil((new Date(endIso).getTime() - now) / DAY_MS)) : null);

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
  };
}

/** Cases left this month (or of the free trial); null = unlimited. Bonus cases count on top of a monthly limit. */
export function casesLeft(s: Standing): number | null {
  if (s.limit === null) return null;
  return Math.max(0, s.limit + (s.kind === 'plan' ? s.bonusRemaining : 0) - s.used);
}

/* ------------------------------ checkout ------------------------------ */

export type CheckoutTarget = { kind: 'plan'; planCode: string; billing: BillingCycle } | { kind: 'pack'; packCode: string } | { kind: 'topup'; topupAmount: number };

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
export function previewNoteText(note: NonNullable<PreviewNote>, t: (key: string, opts?: Record<string, unknown>) => string, lang: string, plan: { billing: BillingCycle; casesPerMonth: number | null } | null): string {
  switch (note.kind) {
    case 'extraDays':
      return t('checkout.extraDays', { count: note.days });
    case 'startsNow':
      if (!plan || plan.casesPerMonth === null) return t('checkout.startsNowUnlimited');
      return t(plan.billing === 'yearly' ? 'checkout.startsNowYearly' : 'checkout.startsNow', { count: plan.casesPerMonth });
    case 'scheduled':
      return note.casesLeft !== null ? t('checkout.scheduledLeft', { date: formatDate(note.startsAt, lang), count: note.casesLeft }) : t('checkout.scheduled', { date: formatDate(note.startsAt, lang) });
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
}

/** Field → error code, using the server's own codes so one set of messages covers both. Empty object = fine to send. */
export function validateReceiptFields(f: ReceiptFields): Record<string, string> {
  const out: Record<string, string> = {};
  if (!normalizePhone(f.senderPhone)) out.senderPhone = 'phone_invalid';
  const ref = f.transactionRef.trim();
  if (!ref || ref.length > 64 || !TX_REF_RE.test(ref)) out.transactionRef = 'transaction_ref_invalid';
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
  fd.set('transactionRef', fields.transactionRef.trim());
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

export type NoticeView =
  | { kind: 'plan_active'; name: string; endsAt: string | null; scheduled: boolean; startsAt: string | null; renewedEarly: boolean; monthlyCases: number | null }
  | { kind: 'pack_added'; cases: number }
  | { kind: 'topup_added'; amount: number; bonus: number; credited: number }
  | { kind: 'rejected'; name: string; note: string }
  | { kind: 'submitted'; name: string; user: string }
  | { kind: 'expiring'; endsAt: string | null }
  | { kind: 'level_reached'; level: string; giftCredits: number }
  | { kind: 'referral_reward'; role: 'inviter' | 'invitee'; credits: number; amount: number; trigger: ReferralTrigger }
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
      return { kind: 'plan_active', name: loc(d.name, lang), endsAt: str(d.endsAt), scheduled: d.scheduled === true, startsAt: str(d.startsAt), renewedEarly: d.renewedEarly === true, monthlyCases: num(d.monthlyCases) };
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
      return { kind: 'referral_reward', role: d.role === 'inviter' ? 'inviter' : 'invitee', credits: num(d.credits) ?? 0, amount: num(d.amount) ?? 0, trigger: asTrigger(d.trigger) };
    default:
      return { kind: 'unknown' };
  }
}

/** Notifications that change what the dentist can do: the licence card must be refreshed when one arrives. */
export const changesEntitlement = (n: Pick<NotificationDto, 'type'>): boolean => n.type === 'payment_approved' || n.type === 'level_reached' || n.type === 'referral_reward';

/* ------------------------------ wallet ------------------------------ */

/** How many history rows the wallet card shows before "See all". */
export const WALLET_RECENT = 10;

/** The words for a ledger row: a translation key under `wallet.kind.*`. */
export const ledgerKindKey = (kind: string): string => `wallet.kind.${['topup', 'bonus', 'charge', 'adjustment', 'refund'].includes(kind) ? kind : 'other'}`;

/* ------------------------------ owner review ------------------------------ */

export type CurrentPackage = { kind: 'trial'; remaining: number } | { kind: 'plan'; name: string; billing: BillingCycle | null; endsAt: string | null };

/** What the dentist had when they asked (the server's snapshot), ready for the owner's table: "Free trial · 1 case left" or "Basic monthly · ends 12 Oct". */
export function currentPackageOf(c: { planId: string; name: string; billing: BillingCycle | null; endsAt: string | null; trialRemaining: number }): CurrentPackage {
  if (c.planId === 'trial') return { kind: 'trial', remaining: c.trialRemaining };
  return { kind: 'plan', name: c.name, billing: c.billing, endsAt: c.endsAt };
}
