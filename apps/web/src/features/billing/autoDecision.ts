import type { AdminPaymentRequestDto, AiReadInfo, DentistAutoDecision, DentistNotice, PaymentRequestDto, ReceiptRead, autoDecisionSchema, paymentsAutoSettingsSchema } from '@casecapture/shared';
import type { z } from 'zod';

/**
 * What the server adds to a payment request when "recharge without typing" is on. The dentist's own answer carries only {@link DentistAutoDecision}: whether the
 * system really approved it, when, and at most one plain notice. The console also gets the full decision (every check with its note), what the AI reader read
 * off the picture (`read`) and how the reader did (`ai`). All optional: an older server (or a request made before the feature) simply has none of them.
 */
export type AutoDecision = z.infer<typeof autoDecisionSchema>;
export type { AiReadInfo, DentistAutoDecision, DentistNotice, ReceiptRead };
export type PaymentsAutoSettings = z.infer<typeof paymentsAutoSettingsSchema>;

export interface RechargeFields {
  auto?: AutoDecision | null;
  /** ISO text (like every other date of a request); a number of milliseconds is accepted too. */
  autoApprovedAt?: string | number | null;
  undoUntil?: string | number | null;
  read?: ReceiptRead | null;
  ai?: AiReadInfo | null;
}

/** The dentist's own request: its `auto` is the short one (no checks). */
export type RechargeRequest = PaymentRequestDto;
export type ConsoleRequest = AdminPaymentRequestDto;

export const toMs = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/** True when the system approved this request by itself, for real (the server says so only for a live approval: never in a dry run). */
export const approvedByItself = (r: { auto?: Pick<DentistAutoDecision, 'approved'> | null }): boolean => r.auto?.approved === true;

/** Milliseconds left in the undo window (0 when there is none, or it is over). */
export const undoLeftMs = (r: Pick<RechargeFields, 'undoUntil'>, now = Date.now()): number => Math.max(0, (toMs(r.undoUntil) ?? 0) - now);

/**
 * "The screenshot is read by an AI service on the server", as the app learns it from the public app-config (`paymentsRead`): the owner's reading switch is on AND a
 * reader is available. A server that does not say (older, or an answer remembered from before) counts as OFF: the typed flow always works.
 */
export const receiptReadSwitchedOn = (config: unknown): boolean => (config as { paymentsRead?: boolean } | null | undefined)?.paymentsRead === true;
