import { z } from 'zod';
import { cairoToUtc, MAX_RECEIPT_EGP, normalizeReceiptText, receiptPhoneDigits, toPiasters, type ReceiptRead } from '@casecapture/shared';

/**
 * The model's answer -> the facts we are willing to use. PURE: no network, no clock except the `now` it is given.
 *
 * The model is never trusted. Every field is checked on its own; a field that fails is DROPPED (never "fixed") and the reason is written to
 * `issues`. Any issue caps the confidence at 0.5. Fields we cannot confirm independently (the amount against the amount as printed, against the
 * fee and the total) are the ones that matter most for money.
 */

export interface NormalizeContext {
  /** Now, UTC milliseconds. */
  now: number;
}

/** What the model read that the shared `ReceiptRead` has no place for (yet). Money in piasters. */
export interface NormalizedExtra {
  status?: 'success' | 'pending' | 'failed' | 'not_a_receipt';
  fee?: number;
  total?: number;
  sender?: string;
  receiverName?: string;
  currency?: string;
  digits?: 'western' | 'arabic_indic' | 'mixed';
  edited?: { value: boolean; reason?: string };
}

export interface NormalizedRead {
  read: ReceiptRead;
  extra: NormalizedExtra;
  /** Short machine-readable codes, e.g. `amount_text_mismatch`, `bad_type:reference`. Empty when everything checked out. */
  issues: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_SLACK_MS = 10 * 60 * 1000;
const MAX_AGE_MS = 400 * DAY_MS;
const MAX_CONFIDENCE_WITH_ISSUES = 0.5;

const str = z.string();
const num = z.number();
const appSchema = z.enum(['instapay', 'vodafone_cash', 'other']);
const statusSchema = z.enum(['success', 'pending', 'failed', 'not_a_receipt']);
const digitsSchema = z.enum(['western', 'arabic_indic', 'mixed']);
const editedSchema = z.object({ value: z.boolean(), reason: z.string().nullable().optional() });

/** One field: absent / null -> undefined; present with the wrong type -> undefined plus an issue. */
function take<T>(obj: Record<string, unknown>, key: string, schema: z.ZodType<T>, issues: string[]): T | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  const parsed = schema.safeParse(v);
  if (parsed.success) return parsed.data;
  issues.push(`bad_type:${key}`);
  return undefined;
}

const hasAtMostTwoDecimals = (x: number): boolean => Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
const inRange = (x: number, allowZero: boolean): boolean => Number.isFinite(x) && (allowZero ? x >= 0 : x > 0) && x <= MAX_RECEIPT_EGP;

/**
 * The amount as printed ("4,300", "٤٬٣٠٠", "EGP 650.00") -> piasters, by our own reading of the text. Exactly one number must be in it, with
 * proper thousands commas and at most two decimals; anything else is undefined.
 */
export function parseAmountText(text: string): number | undefined {
  const t = normalizeReceiptText(text);
  const tokens = t.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!tokens || tokens.length !== 1) return undefined;
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(tokens[0]!);
  if (!m) return undefined;
  return toPiasters(m[1]!, m[2]);
}

const EGP_NAMES = new Set(['EGP', 'LE', 'EGYPTIANPOUND', 'EGYPTIANPOUNDS', 'جنيه', 'جنية', 'جم', 'جنيهمصري', 'جنيهاتمصرية']);
const isEgp = (currency: string): boolean => EGP_NAMES.has(normalizeReceiptText(currency).toUpperCase().replace(/[.\s£]/g, ''));

const ADDRESS = /^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]*$/;

/** A phone (-> 11 digits 01[0125]xxxxxxxx) or an InstaPay address (-> lower-case name@bank), else undefined. */
export function normalizeParty(value: string): string | undefined {
  const t = normalizeReceiptText(value).trim();
  if (t.length === 0 || t.length > 80) return undefined;
  if (t.includes('@')) {
    const address = t.toLowerCase().replace(/\s+/g, '');
    return ADDRESS.test(address) ? address : undefined;
  }
  return /^[+\d\s().-]+$/.test(t) ? receiptPhoneDigits(t) : undefined;
}

const REFERENCE = /^[A-Za-z0-9_-]{4,64}$/;

export function normalizeAiRead(raw: unknown, ctx: NormalizeContext): NormalizedRead {
  const issues: string[] = [];
  const read: ReceiptRead = {};
  const extra: NormalizedExtra = {};

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { read, extra, issues: ['not_an_object'] };
  const a = raw as Record<string, unknown>;

  const status = take(a, 'status', statusSchema, issues);
  if (status) extra.status = status;
  if (status === 'not_a_receipt') return { read: {}, extra: { status }, issues: [...issues, 'not_a_receipt'] };
  if (status === 'pending' || status === 'failed') issues.push(`status_${status}`);

  const app = take(a, 'app', appSchema, issues);
  if (app) read.app = app === 'other' ? 'unknown' : app;

  // --- money ---------------------------------------------------------------------------------------------------------------------------
  const currency = take(a, 'currency', str, issues);
  const currencyIsEgp = currency === undefined || currency.trim() === '' || isEgp(currency);
  if (currency !== undefined && currency.trim() !== '') {
    if (currencyIsEgp) extra.currency = 'EGP';
    else issues.push('currency_not_egp');
  }

  let amount: number | undefined; // piasters
  const amountEgp = take(a, 'amount', num, issues);
  if (amountEgp !== undefined) {
    const amountText = take(a, 'amount_text', str, issues);
    if (!currencyIsEgp) {
      // other currency: the amount is not pounds
    } else if (!inRange(amountEgp, false)) issues.push('amount_out_of_range');
    else if (!hasAtMostTwoDecimals(amountEgp)) issues.push('amount_decimals');
    else if (amountText === undefined) issues.push('amount_text_missing');
    else if (parseAmountText(amountText) !== Math.round(amountEgp * 100)) issues.push('amount_text_mismatch');
    else amount = Math.round(amountEgp * 100);
  }

  let fee: number | undefined;
  const feeEgp = take(a, 'fee', num, issues);
  if (feeEgp !== undefined) {
    if (currencyIsEgp && inRange(feeEgp, true) && hasAtMostTwoDecimals(feeEgp)) fee = Math.round(feeEgp * 100);
    else issues.push('fee_invalid');
  }
  let total: number | undefined;
  const totalEgp = take(a, 'total', num, issues);
  if (totalEgp !== undefined) {
    if (currencyIsEgp && inRange(totalEgp, false) && hasAtMostTwoDecimals(totalEgp)) total = Math.round(totalEgp * 100);
    else issues.push('total_invalid');
  }
  // The screen's own arithmetic must hold: amount + fee = total. If not, the model took the wrong row as the amount (or misread one): the amount is dropped, never corrected.
  if (amount !== undefined && fee !== undefined && total !== undefined && Math.abs(amount + fee - total) > 1) {
    issues.push('sum_mismatch');
    amount = undefined;
  }
  if (amount !== undefined) read.amount = amount;
  if (fee !== undefined) extra.fee = fee;
  if (total !== undefined) extra.total = total;

  // --- reference -----------------------------------------------------------------------------------------------------------------------
  const reference = take(a, 'reference', str, issues);
  if (reference !== undefined) {
    const folded = normalizeReceiptText(reference).replace(/\s+/g, '');
    if (REFERENCE.test(folded)) read.ref = folded;
    else issues.push('reference_invalid');
  }

  // --- people --------------------------------------------------------------------------------------------------------------------------
  const receiver = take(a, 'receiver', str, issues);
  if (receiver !== undefined) {
    const p = normalizeParty(receiver);
    if (p) read.receiver = p;
    else issues.push('receiver_unrecognised');
  }
  const sender = take(a, 'sender', str, issues);
  if (sender !== undefined) {
    const p = normalizeParty(sender);
    if (p) extra.sender = p;
  }
  const receiverName = take(a, 'receiver_name_masked', str, issues);
  if (receiverName !== undefined) {
    const name = normalizeReceiptText(receiverName).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (name) extra.receiverName = name;
  }

  // --- time ----------------------------------------------------------------------------------------------------------------------------
  const paidAt = take(a, 'paid_at', str, issues);
  if (paidAt !== undefined) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(normalizeReceiptText(paidAt).trim());
    const [y, mo, d, h, mi] = m ? m.slice(1).map(Number) : [];
    const valid = m && mo! >= 1 && mo! <= 12 && d! >= 1 && d! <= 31 && h! <= 23 && mi! <= 59;
    const t = valid ? cairoToUtc(y!, mo!, d!, h!, mi!) : undefined;
    if (t === undefined || t <= 0) issues.push('paid_at_bad_format');
    else if (t > ctx.now + FUTURE_SLACK_MS) issues.push('paid_at_future');
    else if (t < ctx.now - MAX_AGE_MS) issues.push('paid_at_too_old');
    else read.paidAt = t;
  }

  // --- what the model saw about the picture --------------------------------------------------------------------------------------------
  const digits = take(a, 'digits_script', digitsSchema, issues);
  if (digits) extra.digits = digits;
  const edited = take(a, 'looks_edited', editedSchema, issues);
  if (edited) {
    extra.edited = edited.reason ? { value: edited.value, reason: edited.reason.slice(0, 200) } : { value: edited.value };
    if (edited.value) issues.push('looks_edited');
  }

  const confidence = take(a, 'confidence', num, issues);
  if (confidence === undefined) issues.push('confidence_missing');
  else if (Number.isFinite(confidence)) read.confidence = Math.min(1, Math.max(0, confidence));
  if (read.confidence !== undefined && issues.length > 0) read.confidence = Math.min(read.confidence, MAX_CONFIDENCE_WITH_ISSUES);

  return { read, extra, issues };
}
