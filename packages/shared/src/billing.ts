import { z } from 'zod';
import { normalizePhone } from './phone.js';
import type { LicenceFormat } from './licence.js';
import type { GlobalFeatures } from './settings.js';
import { receiptReadSchema, type AutoDecision, type DentistAutoDecision, type ReceiptRead } from './recharge.js';

/**
 * Subscriptions, extra-case packs and manual payment requests (InstaPay / Vodafone Cash).
 * Money is always an integer number of piasters (100 piasters = 1 EGP). Dates in DTOs are ISO-8601 strings (UTC).
 */

export const CURRENCY = 'EGP' as const;

export const BILLING_CYCLES = ['monthly', 'yearly'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

/** 'plan' = subscribe/renew/upgrade, 'pack' = extra-case pack, 'topup' = add credit to the pay-as-you-go wallet. */
export const PAYMENT_KINDS = ['plan', 'pack', 'topup'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_METHODS = ['instapay', 'vodafone_cash'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['active', 'scheduled', 'expired', 'cancelled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** What an allowance covers: a calendar month that resets every month, or a whole year (a yearly pool, no monthly reset). */
export const QUOTA_PERIODS = ['month', 'year'] as const;
export type QuotaPeriod = (typeof QUOTA_PERIODS)[number];

/** The most "yearly bonus cases" a plan can add to its yearly pool. */
export const YEARLY_BONUS_MAX = 100_000;

/**
 * The cases a YEARLY subscription gives as ONE pool, usable at any speed: `casesPerMonth x 12` plus the plan's yearly bonus cases.
 * A missing or invalid bonus counts as 0 (copies of the price list saved on a device before the bonus existed carry none).
 * An unlimited plan (null cases per month) stays unlimited: `null`.
 */
export function yearlyPoolCases(casesPerMonth: number | null | undefined, bonus?: number | null): number | null {
  if (casesPerMonth === null || casesPerMonth === undefined) return null;
  const extra = typeof bonus === 'number' && Number.isFinite(bonus) && bonus > 0 ? Math.floor(bonus) : 0;
  return casesPerMonth * 12 + extra;
}

export const NOTIFICATION_TYPES = ['payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Receipt uploads: at most 8 MB; JPG, PNG, WebP or PDF, decided by the file's real bytes. */
export const RECEIPT_MAX_BYTES = 8 * 1024 * 1024;
export const RECEIPT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export type ReceiptMime = (typeof RECEIPT_MIME_TYPES)[number];

export const REJECT_NOTE_MAX = 500;

// ---------------------------------------------------------------- request validation

const planCode = z
  .string('plan_code_invalid')
  .trim()
  .min(1, 'plan_code_invalid')
  .max(40, 'plan_code_invalid')
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'plan_code_invalid');
const packCode = z
  .string('pack_code_invalid')
  .trim()
  .min(1, 'pack_code_invalid')
  .max(40, 'pack_code_invalid')
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'pack_code_invalid');
const billing = z.enum(BILLING_CYCLES, 'billing_invalid');

/**
 * The amount of a top-up, in piasters. Arrives as a number (JSON) or as digits (multipart form field). The minimum
 * (an owner setting) is checked by the server, which answers 422 'topup_below_minimum' on `topupAmount`.
 */
export const TOPUP_AMOUNT_MAX = 10_000_000;
const topupAmount = z
  .union([z.number('topup_amount_invalid'), z.string('topup_amount_invalid').regex(/^[0-9]{1,9}$/, 'topup_amount_invalid').transform(Number)], 'topup_amount_invalid')
  .pipe(z.number('topup_amount_invalid').int('topup_amount_invalid').min(1, 'topup_amount_invalid').max(TOPUP_AMOUNT_MAX, 'topup_amount_invalid'));

const planTarget = { kind: z.literal('plan', 'kind_invalid'), planCode, billing };
const packTarget = { kind: z.literal('pack', 'kind_invalid'), packCode };
const topupTarget = { kind: z.literal('topup', 'kind_invalid'), topupAmount };

/** Body of POST /v1/payment-requests/preview. */
export const paymentPreviewSchema = z.discriminatedUnion('kind', [z.strictObject(planTarget), z.strictObject(packTarget), z.strictObject(topupTarget)], {
  error: 'kind_invalid',
});
export type PaymentPreviewInput = z.infer<typeof paymentPreviewSchema>;

const method = z.enum(PAYMENT_METHODS, 'method_invalid');

const senderPhone = z.string('phone_invalid').transform((value, ctx) => {
  const normalized = normalizePhone(value);
  if (!normalized) {
    ctx.addIssue({ code: 'custom', message: 'phone_invalid' });
    return z.NEVER;
  }
  return normalized;
});

const transactionRef = z
  .string('transaction_ref_invalid')
  .trim()
  .min(1, 'transaction_ref_invalid')
  .max(64, 'transaction_ref_invalid')
  .regex(/^[A-Za-z0-9_\- ]+$/, 'transaction_ref_invalid');

/**
 * Chosen once per checkout attempt on the device and re-sent unchanged on every retry, so the server can recognise a
 * repeated submission (e.g. the first response was lost) and never create the same payment request twice.
 */
const clientRequestId = z.uuid('client_request_id_invalid');

/**
 * What the device read off the payment screenshot, sent as ONE text field `read` holding JSON (the picture itself is the `receipt` file).
 * Only the `receiptReadSchema` fields are kept: anything else in the JSON is dropped on the way in.
 */
const readField = z
  .string('read_invalid')
  .transform((value, ctx) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'read_invalid' });
      return z.NEVER;
    }
  })
  .pipe(receiptReadSchema);

/** The id is typed OR read off the picture: one of the two must be there. */
const needsTransactionRef = (value: { transactionRef?: string; read?: ReceiptRead }, ctx: z.RefinementCtx) => {
  if (value.transactionRef === undefined && value.read?.ref === undefined) ctx.addIssue({ code: 'custom', path: ['transactionRef'], message: 'transaction_ref_invalid' });
};

const paymentCommon = { method, senderPhone, transactionRef: transactionRef.optional(), clientRequestId, read: readField.optional() };

/**
 * The text fields of POST /v1/payment-requests (multipart/form-data; the `receipt` file is validated separately).
 * Note there is deliberately NO amount field: the server always recomputes the price.
 */
export const paymentRequestFieldsSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ ...planTarget, ...paymentCommon }).superRefine(needsTransactionRef),
    z.strictObject({ ...packTarget, ...paymentCommon }).superRefine(needsTransactionRef),
    z.strictObject({ ...topupTarget, ...paymentCommon }).superRefine(needsTransactionRef),
  ],
  { error: 'kind_invalid' },
);
export type PaymentRequestFields = z.infer<typeof paymentRequestFieldsSchema>;

/** Body of POST /v1/admin/payment-requests/:id/reject. */
export const rejectRequestSchema = z.strictObject({
  note: z.string('note_invalid').trim().min(1, 'note_invalid').max(REJECT_NOTE_MAX, 'note_invalid'),
});
export type RejectRequestInput = z.infer<typeof rejectRequestSchema>;

/**
 * Body of POST /v1/notifications/read: either the exact ids to mark (1-100, the original form), or `all: true` to mark
 * every unread notice of the user created at or before `upTo` (default: now), however many there are.
 */
export const markNotificationsReadSchema = z.union([
  z.strictObject({
    ids: z.array(z.uuid('id_invalid')).min(1, 'ids_invalid').max(100, 'ids_invalid'),
  }),
  z.strictObject({
    all: z.literal(true),
    upTo: z.iso.datetime({ message: 'up_to_invalid' }).optional(),
  }),
]);
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;

// ---------------------------------------------------------------- plan features

export const planFeaturesSchema = z.strictObject({
  formats: z.array(z.enum(['pptx', 'pdf', 'html'])).min(1),
  watermark: z.boolean(),
  branding: z.boolean(),
  driveBackup: z.boolean(),
  templates: z.boolean(),
  maxDevices: z.number().int().min(1).max(100),
  prioritySupport: z.boolean(),
});
export interface PlanFeatures {
  formats: LicenceFormat[];
  watermark: boolean;
  branding: boolean;
  driveBackup: boolean;
  templates: boolean;
  maxDevices: number;
  prioritySupport: boolean;
}

// ---------------------------------------------------------------- DTOs

export interface LocalizedText {
  en: string;
  ar: string;
}

export interface PlanDto {
  code: string;
  name: LocalizedText;
  description: LocalizedText;
  /** Piasters. */
  priceMonthly: number;
  /** null = the plan has no yearly option. */
  priceYearly: number | null;
  /** null = unlimited. */
  casesPerMonth: number | null;
  /**
   * Extra cases a YEARLY subscription of this plan adds to its pool (pool = `casesPerMonth x 12 + yearlyBonusCases`, see `yearlyPoolCases`).
   * Missing on copies of the price list saved before the bonus existed = 0.
   */
  yearlyBonusCases?: number;
  features: PlanFeatures;
  badge: 'popular' | null;
}

export interface PackDto {
  code: string;
  name: LocalizedText;
  cases: number;
  /** Piasters. */
  price: number;
}

export interface PaymentInstructions {
  /** `qrUrl`: public path of the QR image (fetch it without a login), or null when there is none. */
  instapay: { ipa: string; link: string; holder: string; /** The phone number to send to (empty = not set). */ number: string; qrUrl: string | null };
  vodafone_cash: { number: string; holder: string };
  note_en: string;
  note_ar: string;
}

/** Response of GET /v1/plans (public). */
export interface PlansResponse {
  plans: PlanDto[];
  packs: PackDto[];
  payment: PaymentInstructions;
  currency: typeof CURRENCY;
  /** Global kill switches set by the owner (a switch that is off disables the feature for everyone). */
  globalFeatures: GlobalFeatures;
}

export interface SubscriptionDto {
  id: string;
  planCode: string;
  planName: LocalizedText;
  billing: BillingCycle;
  status: SubscriptionStatus;
  startsAt: string;
  endsAt: string;
  extraDays: number;
  /** Piasters actually paid. */
  pricePaid: number;
  /**
   * A yearly subscription's cases for the whole year as ONE pool (fixed when it was bought). null / missing = no pool: the plan's cases
   * reset every month (monthly plans, unlimited plans and yearly subscriptions bought before pools existed).
   */
  poolCases?: number | null;
  /** Why it ended early ('upgraded', 'renewed_early' = renewed because the cases were used up, 'replaced_by_admin', 'admin_cancelled'); null otherwise. */
  endedReason: string | null;
}

/** Response of GET /v1/subscription. */
export interface SubscriptionResponse {
  current: SubscriptionDto | null;
  scheduled: SubscriptionDto[];
  history: SubscriptionDto[];
  trial: { limit: number; used: number; remaining: number };
  usage: {
    /** null = unlimited (or trial). */
    monthlyLimit: number | null;
    usedThisPeriod: number;
    /** null on the trial. */
    periodStart: string | null;
    periodEnd: string | null;
    /** 'year' = `monthlyLimit` is a yearly pool and [periodStart, periodEnd) is the whole subscription; missing / 'month' = it resets every month. */
    period?: QuotaPeriod;
    bonusRemaining: number;
  };
}

/** Response of POST /v1/payment-requests/preview, and stored on each request. */
export interface PaymentPreview {
  kind: PaymentKind;
  /** Piasters the dentist must pay (computed on the server). */
  amount: number;
  /** True when the new plan is worth more per month than the current one (starts immediately, leftover -> extra days). */
  isUpgrade: boolean;
  /** Extra days added to the new plan from the leftover value of the current one (0 unless upgrade). */
  extraDays: number;
  /** null for packs. */
  startsAt: string | null;
  endsAt: string | null;
  /** True when it will only start after the current subscription ends (renewal). */
  scheduled: boolean;
  /**
   * True for an early renewal: the dentist has used up all the cases of the current plan (this month's cases on a monthly plan, the
   * whole pool on a yearly pool), so this payment starts right away (the current subscription ends at that moment) with a full new
   * allowance and a fresh period. Missing on requests saved before this rule existed (= false).
   */
  renewsNow?: boolean;
  /**
   * Renewals that are queued (`scheduled`) while the dentist is on a monthly plan with a monthly limit or on a yearly pool: how many
   * cases of the current plan they still have ("You still have 3 cases until then"). Pack cases and credits are not counted.
   * A queued renewal that is already paid starts as soon as those cases run out, so `startsAt` is the LATEST it can start.
   * null / missing = not applicable: nothing is waiting, or the current plan's cases cannot start it early (unlimited, an old yearly plan
   * without a pool, or a plan with a long tail of extra days still to come). So a number here ALWAYS means "if you use them all first, it starts right away".
   */
  casesLeft?: number | null;
  /**
   * A YEARLY plan payment on a limited plan: the cases for the whole year as one pool (cases per month x 12 + the plan's yearly bonus), fixed
   * when the dentist asked, so a later console edit never changes a year that was already requested or paid. null / missing = no pool.
   */
  poolCases?: number | null;
  /**
   * Top-ups only: what the wallet will get. `bonus` is what the tiers give today; the bonus that is actually credited is the
   * one in force when the owner approves (see `PaymentRequestDto.topupBonus`).
   */
  topup?: { amount: number; bonus: number; total: number };
}

/** What the dentist had when the request was made (shown to the admin). */
export interface CurrentPlanSnapshot {
  /** Plan code, or 'trial'. */
  planId: string;
  name: string;
  billing: BillingCycle | null;
  endsAt: string | null;
  trialRemaining: number;
}

export interface PaymentRequestDto {
  id: string;
  kind: PaymentKind;
  planCode: string | null;
  planName: LocalizedText | null;
  billing: BillingCycle | null;
  packCode: string | null;
  packName: LocalizedText | null;
  packCases: number | null;
  /** Top-ups only: piasters the dentist paid into the wallet (same as `amount`); null for plans and packs. */
  topupAmount: number | null;
  /** Top-ups only: the bonus credited on approval (null while pending, rejected or cancelled). */
  topupBonus: number | null;
  /** Piasters. */
  amount: number;
  method: PaymentMethod;
  referenceCode: string;
  senderPhone: string;
  transactionRef: string;
  status: PaymentStatus;
  /** Only set on a rejection. */
  adminNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** What was promised when the dentist asked (kept as it was; it can be out of date by the time the owner decides). */
  preview: PaymentPreview;
  /**
   * What approving this request would do RIGHT NOW (only on PENDING plan requests in the lists), or what approving it really did
   * (only in the answer of the approve call). Present = prefer it over `preview`; missing = fall back to `preview`.
   */
  outcome?: PaymentPreview | null;
  /** Relative API path; fetch it with the bearer token (it is not a public URL). */
  receiptUrl: string;
  receiptMime: ReceiptMime;
  /** What the device read off the screenshot (only the `receiptReadSchema` fields); missing = nothing was read (a typed request). */
  read?: ReceiptRead;
  /** What the automatic checks decided, in the dentist's words only (mode, outcome, when): never the checks or their notes. Missing = the checks did not run. */
  auto?: DentistAutoDecision;
  /** ISO time the system approved this request by itself; missing/null = a person decided it (or it is still pending). */
  autoApprovedAt?: string | null;
  /** ISO time until which an automatic approval can be undone (console only); missing/null = nothing to undo. */
  undoUntil?: string | null;
}

export interface AdminPaymentRequestDto extends PaymentRequestDto {
  /** The console also gets every check with its note. */
  auto?: AutoDecision;
  user: { id: string; name: string; phone: string; email: string };
  currentPlan: CurrentPlanSnapshot;
}

export interface AdminPaymentRequestsResponse {
  items: AdminPaymentRequestDto[];
  nextCursor: string | null;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  /** Ids, names and amounts only (plus `note` on a rejection). Never patient data. */
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}
