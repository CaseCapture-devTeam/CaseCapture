import type { DentistAutoDecision, PaymentRequestDto, autoDecisionSchema, paymentsAutoSettingsSchema } from '@casecapture/shared';
import type { z } from 'zod';
import type { ReceiptRead } from './receiptRead';

/**
 * What the server adds to a payment request when "recharge without typing" is on: the automatic decision (with its checks, in the console
 * only: the dentist's own answer carries just the mode, the outcome and the time), when it approved by itself, until when the owner can undo
 * it, and what the phone read off the screenshot. All optional: an older server (or a request made before the feature) simply has none of them.
 */
export type AutoDecision = z.infer<typeof autoDecisionSchema>;
export type { DentistAutoDecision };
export type PaymentsAutoSettings = z.infer<typeof paymentsAutoSettingsSchema>;

export interface RechargeFields {
  auto?: AutoDecision | null;
  /** ISO text (like every other date of a request); a number of milliseconds is accepted too. */
  autoApprovedAt?: string | number | null;
  undoUntil?: string | number | null;
  read?: ReceiptRead | null;
}

/** The dentist's own request: its `auto` is the short one (no checks). */
export type RechargeRequest = PaymentRequestDto & Omit<RechargeFields, 'auto'>;

export const toMs = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/** True when the system approved this request by itself, for real (a dry run only labels). */
export const approvedByItself = (r: { auto?: Pick<DentistAutoDecision, 'mode' | 'outcome'> | null }): boolean => r.auto?.mode === 'live' && r.auto.outcome === 'approve';

/** Milliseconds left in the undo window (0 when there is none, or it is over). */
export const undoLeftMs = (r: Pick<RechargeFields, 'undoUntil'>, now = Date.now()): number => Math.max(0, (toMs(r.undoUntil) ?? 0) - now);

/**
 * The owner's "Read the screenshot on the phone" switch, as the app learns it from the public app-config (`paymentsRead`). A server that
 * does not tell (older, or not yet) counts as ON: the reading is harmless, and a failed or unwanted read falls back to typing.
 */
export const receiptReadSwitchedOn = (config: unknown): boolean => (config as { paymentsRead?: boolean } | null | undefined)?.paymentsRead !== false;
