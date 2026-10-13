import { z } from 'zod';

/**
 * RECHARGE WITHOUT TYPING: what the app reads off a payment screenshot (on the dentist's device), the automatic decision the server
 * makes about it, and the owner's switches (Settings -> Payments). Money is integer piasters; times are UTC milliseconds.
 */

/** The payment apps the reader recognises. */
export const RECEIPT_APPS = ['instapay', 'vodafone_cash', 'unknown'] as const;

/** What the phone read off the screenshot. Every field is optional: a field that could not be read is simply missing. */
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
});

/** The checks the server can run on one payment request. */
export const AUTO_CHECKS = ['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap'] as const;

export const autoDecisionSchema = z.object({
  mode: z.enum(['off', 'dry_run', 'live']),
  outcome: z.enum(['approve', 'hold']),
  checks: z.array(z.object({ id: z.enum(AUTO_CHECKS), ok: z.boolean(), note: z.string().max(120).optional() })),
  at: z.number(),
});

/**
 * What the DENTIST is told about the automatic decision on their own request: the mode, the outcome and when. Never the checks or their notes
 * ("this picture was sent before" would teach a cheater what to change); those stay in {@link autoDecisionSchema}, which only the console gets.
 */
export const dentistAutoSchema = autoDecisionSchema.pick({ mode: true, outcome: true, at: true });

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
});

export type ReceiptApp = (typeof RECEIPT_APPS)[number];
export type ReceiptRead = z.infer<typeof receiptReadSchema>;
export type AutoCheckId = (typeof AUTO_CHECKS)[number];
export type AutoDecision = z.infer<typeof autoDecisionSchema>;
export type DentistAutoDecision = z.infer<typeof dentistAutoSchema>;
export type PaymentsAutoSettings = z.infer<typeof paymentsAutoSettingsSchema>;
