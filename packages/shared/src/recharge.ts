import { z } from 'zod';

/**
 * RECHARGE WITHOUT TYPING: what an AI service reads off a payment screenshot (on OUR server), the automatic decision the server
 * makes about it, and the owner's switches (Settings -> Payments). Money is integer piasters; times are UTC milliseconds.
 */

/** The payment apps the reader recognises. */
export const RECEIPT_APPS = ['instapay', 'vodafone_cash', 'unknown'] as const;

/** What the picture says (read by the server's AI reader; older rows were read on the device). Every field is optional: a field that could not be read is simply missing. */
export const receiptReadSchema = z.object({
  app: z.enum(RECEIPT_APPS).optional(),
  /** Piasters. */
  amount: z.number().int().positive().optional(),
  ref: z.string().min(4).max(64).optional(),
  receiver: z.string().max(80).optional(),
  paidAt: z.number().int().positive().optional(),
  confidence: z.number().min(0).max(1).optional(),
  /** SHA-256 of the picture's bytes (lower-case hex): the server uses it to spot the same picture sent twice. */
  imageHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** Did the payment go through? Only the AI reader says. */
  status: z.enum(['success', 'pending', 'failed', 'not_a_receipt']).optional(),
  /** The reader thinks the picture was edited. A hold reason only, never an approval reason. */
  edited: z.boolean().optional(),
  /** Who read the picture: the dentist's device (old rows) or our server's AI reader. */
  by: z.enum(['device', 'server']).optional(),
});

/** The checks the server can run on one payment request. */
export const AUTO_CHECKS = ['method', 'status', 'amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap', 'unedited'] as const;

export const autoDecisionSchema = z.object({
  mode: z.enum(['off', 'dry_run', 'live']),
  outcome: z.enum(['approve', 'hold']),
  checks: z.array(z.object({ id: z.enum(AUTO_CHECKS), ok: z.boolean(), note: z.string().max(120).optional() })),
  at: z.number(),
});

/** The one plain line a dentist may be shown about a request that is not approved (chosen from the server's read; every fraud-type failure is `being_checked`). */
export const DENTIST_NOTICES = ['method_mismatch', 'not_a_receipt', 'not_successful', 'amount_differs', 'being_checked'] as const;
export type DentistNotice = (typeof DENTIST_NOTICES)[number];

/**
 * What the DENTIST is told about the automatic decision on their own request: whether the system really approved it (never in dry run or off) and when,
 * plus at most one plain notice. Never the checks, their notes, the mode or the outcome ("this picture was sent before", or "it would have passed" would teach
 * a cheater what to change); those stay in {@link autoDecisionSchema}, which only the console gets.
 */
export const dentistAutoSchema = z.object({
  approved: z.boolean(),
  at: z.number(),
  notice: z.enum(DENTIST_NOTICES).optional(),
});

/** The owner's switches. Amounts are piasters; `null` = no limit. */
export const paymentsAutoSettingsSchema = z.object({
  read: z.boolean().default(true),
  auto: z.object({ instapay: z.boolean().default(false), vodafone_cash: z.boolean().default(false) }).prefault({}),
  dryRun: z.boolean().default(true),
  holdFirst: z.boolean().default(true),
  holdAbove: z.number().int().positive().nullable().default(50000),
  dailyCap: z.number().int().positive().nullable().default(100000),
  undoDays: z.union([z.literal(1), z.literal(3), z.literal(7)]).default(3),
  recentHours: z.number().int().min(1).max(168).default(24),
  /** Which AI reads the screenshot: Cloudflare's, Anthropic's (needs a key on the server), or nobody (every request waits for a person). */
  reader: z.enum(['workers_ai', 'anthropic', 'off']).default('workers_ai'),
  /** Reads per dentist per hour; beyond it the request is saved for a person. */
  readsPerHour: z.number().int().min(1).max(100).default(10),
  /** The most the AI reader may cost per day, in US cents; beyond it requests are saved for a person. */
  aiDailyCapCents: z.number().int().min(0).max(100000).default(100),
});

/** The AI readers the owner can choose. */
export const PAYMENT_READERS = ['workers_ai', 'anthropic', 'off'] as const;

export type ReceiptApp = (typeof RECEIPT_APPS)[number];
export type ReceiptRead = z.infer<typeof receiptReadSchema>;
export type AutoCheckId = (typeof AUTO_CHECKS)[number];
export type AutoDecision = z.infer<typeof autoDecisionSchema>;
export type DentistAutoDecision = z.infer<typeof dentistAutoSchema>;
export type PaymentsAutoSettings = z.infer<typeof paymentsAutoSettingsSchema>;

// ---------------------------------------------------------------- how the AI reader did (console only)

/** Why a read did not give an answer. Plain codes: the console shows each in words. */
export const READER_FAILURES = ['no_key', 'disabled', 'budget', 'rate_limited', 'timeout', 'provider_error', 'refused', 'bad_output', 'unsupported_file', 'too_large'] as const;
export type ReaderFailureCode = (typeof READER_FAILURES)[number];

/**
 * What is stored with a request about its AI read (`payment_requests.ai_json`) and shown in the console. `extra` holds what the reader saw that
 * `receiptReadSchema` has no place for; `raw` is the model's own answer as text, cut to 2,000 characters. Read-only for everyone but the owner's console.
 */
export const aiReadSchema = z.object({
  v: z.literal(1),
  provider: z.string().max(40),
  model: z.string().max(100).optional(),
  ms: z.number().int().min(0),
  at: z.number(),
  ok: z.boolean(),
  reason: z.enum(READER_FAILURES).optional(),
  issues: z.array(z.string().max(100)).max(60),
  usage: z.object({ inputTokens: z.number().optional(), outputTokens: z.number().optional() }).optional(),
  extra: z.object({
    status: z.enum(['success', 'pending', 'failed', 'not_a_receipt']).optional(),
    /** Piasters. */
    fee: z.number().int().optional(),
    total: z.number().int().optional(),
    sender: z.string().max(100).optional(),
    receiverName: z.string().max(100).optional(),
    currency: z.string().max(10).optional(),
    digits: z.enum(['western', 'arabic_indic', 'mixed']).optional(),
    edited: z.object({ value: z.boolean(), reason: z.string().max(300).optional() }).optional(),
  }),
  raw: z.string().max(2000).optional(),
});
export type AiReadInfo = z.infer<typeof aiReadSchema>;

/** GET /v1/admin/payments/reader-health?days=7 (owner): how the AI reader has been doing. */
export interface ReaderHealthResponse {
  days: number;
  reads: number;
  ok: number;
  /** 0..1; null when nothing was read. */
  okRate: number | null;
  medianMs: number | null;
  p90Ms: number | null;
  failures: { reason: string; count: number }[];
  /** Millionths of a US dollar spent on reads today (UTC day) and the daily cap in the same unit; the cap is 0 when the owner set 0. */
  spendTodayMicroUsd: number;
  capMicroUsd: number;
  /** Which reader is chosen and whether it could read right now (binding or key present). */
  reader: 'workers_ai' | 'anthropic' | 'off';
  available: boolean;
}
