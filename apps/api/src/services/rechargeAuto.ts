import { startOfLocalDay } from '@casecapture/shared';
import { REPORT_TIME_ZONE } from '../lib/localTime.js';
import { sql } from 'drizzle-orm';
import {
  AUTO_CHECKS,
  aiReadSchema,
  autoDecisionSchema,
  normalizePhone,
  paymentsAutoSettingsSchema,
  receiptReadSchema,
  type AutoCheckId,
  type AiReadInfo,
  type AutoDecision,
  type DentistNotice,
  type PaymentMethod,
  type PaymentsAutoSettings,
  type ReceiptRead,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { Db } from '../db/client.js';
import { guard, optimistic, RETRY, runAtomic, selectBatch, sqlValues, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { setSettingStmt } from './consoleSettings.js';

/**
 * RECHARGE WITHOUT TYPING, the server's side of the decision.
 *
 * What the AI reader on OUR server read off the screenshot (`read`; a device's own reading is never judged) is checked by eleven small rules (`decideAuto`). When
 * every rule passes AND the owner switched the method on AND the owner took it out of dry-run, the request is approved at once (see `createPaymentRequest`);
 * otherwise it waits for a person, with the reasons next to it. In dry-run the decision is only written down ("would approve" / "would hold").
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const PAYMENTS_AUTO_KEY = 'payments_auto';
const INSTRUCTIONS_KEY = 'payment_instructions';

export const DEFAULT_PAYMENTS_AUTO: PaymentsAutoSettings = paymentsAutoSettingsSchema.parse({});

/** The stored value (already read from app_settings, possibly undefined) over the defaults; anything malformed falls back to the defaults. Pure. */
export function parsePaymentsAuto(raw: unknown): PaymentsAutoSettings {
  const merged = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...DEFAULT_PAYMENTS_AUTO, ...(raw as object) } : DEFAULT_PAYMENTS_AUTO;
  const parsed = paymentsAutoSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_PAYMENTS_AUTO;
}

/** The raw `app_settings.value` text of a select made inside a batch (JSON text) as a value. */
export function jsonOf(text: unknown): unknown {
  if (typeof text !== 'string') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export async function getPaymentsAuto(db: Db): Promise<PaymentsAutoSettings> {
  const [rows] = await selectBatch(db, [sql`select value from app_settings where key = ${PAYMENTS_AUTO_KEY}`]);
  return parsePaymentsAuto(jsonOf(rows?.[0]?.value));
}

/**
 * Save the owner's switches and write before -> after to the audit log, in ONE batch. The row must be exactly as it was read, or the step starts again.
 * `provided` = the keys the console actually sent: every other key keeps the STORED value (an older console tab that does not know a newer switch must not reset it).
 * Without `provided` the whole group is taken as sent.
 */
export async function savePaymentsAuto(deps: Pick<AppDeps, 'db'>, ctx: AuditCtx, sent: PaymentsAutoSettings, provided?: readonly string[]): Promise<PaymentsAutoSettings> {
  const { db } = deps;
  return optimistic(async () => {
    const [rows] = await selectBatch(db, [sql`select value from app_settings where key = ${PAYMENTS_AUTO_KEY}`]);
    const text = typeof rows?.[0]?.value === 'string' ? rows[0].value : null;
    const before = parsePaymentsAuto(jsonOf(text));
    const input: PaymentsAutoSettings = provided ? { ...sent, ...Object.fromEntries(Object.entries(before).filter(([key]) => !provided.includes(key))) } : sent;
    const done = await runAtomic(db, [
      guard(db, sql`(select value from app_settings where key = ${PAYMENTS_AUTO_KEY}) is ${text}`),
      setSettingStmt(db, PAYMENTS_AUTO_KEY, input, ctx.now),
      auditStmt(db, ctx, 'settings.update', { type: 'settings', id: PAYMENTS_AUTO_KEY }, before, input),
    ]);
    return done ? input : RETRY;
  });
}

// ---------------------------------------------------------------- what the checks look at

/** Where the money should have gone: what the owner typed in Settings -> Payments for one method, as text to look for in the receiver line. */
export interface ReceivingInfo {
  /** Phone numbers (any spelling), matched on the last ten digits. */
  numbers: string[];
  /** Addresses and names, matched as text, ignoring case. */
  names: string[];
}

export function receivingFor(rawInstructions: unknown, method: PaymentMethod): ReceivingInfo {
  const info: ReceivingInfo = { numbers: [], names: [] };
  if (typeof rawInstructions !== 'object' || rawInstructions === null) return info;
  const obj = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {});
  const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
  const v = rawInstructions as Record<string, unknown>;
  const block = obj(method === 'instapay' ? v.instapay : v.vodafone_cash);
  const number = str(block.number);
  if (digitsTail(number)) info.numbers.push(number);
  for (const name of [str(block.ipa), str(block.holder)]) if (name.length >= 4) info.names.push(name);
  return info;
}

/** The last ten digits of a phone-like text (+20 101 234 5678, 0101 234 5678 and 1012345678 are the same number); '' when there are fewer than ten digits. */
function digitsTail(text: string): string {
  const digits = text.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/** What the batch of reads (see `loadAutoFacts`) found. */
export interface AutoFacts {
  /** The stored text of the `payments_auto` row (null = none) and of the payment instructions row: guards re-check that nobody changed them. */
  settingsText: string | null;
  instructionsText: string | null;
  /** Another request (any dentist, pending or approved) already carries one of these transaction ids. */
  refTaken: boolean;
  /** Another request (any dentist, any status) already carries one of these picture fingerprints. */
  hashTaken: boolean;
  /** Approved requests of this dentist so far. */
  approvedBefore: number;
  /** Piasters this dentist was approved automatically today (UTC day), undone ones not counted. */
  autoToday: number;
}

export interface AutoFactsQuery {
  userId: string;
  /** The transaction ids to look for (the typed one and the one read off the picture). */
  refs: string[];
  /** The picture fingerprints to look for (the device's and the server's). */
  hashes: string[];
  now: number;
  /** A request that is being read AGAIN is not a duplicate of itself: it is left out of the two duplicate lookups. */
  excludeId?: string;
}

const refTakenSql = (refs: string[], excludeId?: string) =>
  sql`select count(*) as n from payment_requests where transaction_ref in (${sqlValues(refs)}) and status in ('pending', 'approved') and id is not ${excludeId ?? null}`;
const hashTakenSql = (hashes: string[], excludeId?: string) => sql`select count(*) as n from payment_requests where image_hash in (${sqlValues(hashes)}) and id is not ${excludeId ?? null}`;
const approvedBeforeSql = (userId: string) => sql`select count(*) as n from payment_requests where user_id = ${userId} and status = 'approved'`;
const autoTodaySql = (userId: string, now: number) =>
  sql`select coalesce(sum(amount), 0) as n from payment_requests where user_id = ${userId} and status = 'approved' and auto_approved_at >= ${startOfLocalDay(now, REPORT_TIME_ZONE)}`;

/** Everything the checks need, in ONE database call (six small selects in one batch). */
export async function loadAutoFacts(db: Db, q: AutoFactsQuery): Promise<AutoFacts> {
  const refs = [...new Set(q.refs)];
  const hashes = [...new Set(q.hashes)];
  const [settings, instructions, ref, hash, approved, today] = await selectBatch(db, [
    sql`select value from app_settings where key = ${PAYMENTS_AUTO_KEY}`,
    sql`select value from app_settings where key = ${INSTRUCTIONS_KEY}`,
    refs.length > 0 ? refTakenSql(refs, q.excludeId) : sql`select 0 as n`,
    hashes.length > 0 ? hashTakenSql(hashes, q.excludeId) : sql`select 0 as n`,
    approvedBeforeSql(q.userId),
    autoTodaySql(q.userId, q.now),
  ]);
  const text = (rows: Record<string, unknown>[] | undefined) => (typeof rows?.[0]?.value === 'string' ? (rows[0].value as string) : null);
  return {
    settingsText: text(settings),
    instructionsText: text(instructions),
    refTaken: num(ref?.[0]?.n) > 0,
    hashTaken: num(hash?.[0]?.n) > 0,
    approvedBefore: num(approved?.[0]?.n),
    autoToday: num(today?.[0]?.n),
  };
}

/**
 * Guards for the batch that approves at once: every fact the decision rested on is still true when the batch runs. A guard that trips means
 * somebody changed something between our reads and the write; the caller reads again and decides again.
 */
export function autoGuards(db: Db, facts: AutoFacts, q: AutoFactsQuery): BatchItem<'sqlite'>[] {
  const refs = [...new Set(q.refs)];
  const hashes = [...new Set(q.hashes)];
  return [
    guard(db, sql`(select value from app_settings where key = ${PAYMENTS_AUTO_KEY}) is ${facts.settingsText}`),
    guard(db, sql`(select value from app_settings where key = ${INSTRUCTIONS_KEY}) is ${facts.instructionsText}`),
    // Nobody sent this transaction id or this picture since we looked (an approval must never rest on a duplicate that arrived a moment ago).
    ...(refs.length > 0 ? [guard(db, sql`(${refTakenSql(refs, q.excludeId)}) = 0`)] : []),
    ...(hashes.length > 0 ? [guard(db, sql`(${hashTakenSql(hashes, q.excludeId)}) = 0`)] : []),
    guard(db, sql`(${approvedBeforeSql(q.userId)}) = ${facts.approvedBefore}`),
    guard(db, sql`(${autoTodaySql(q.userId, q.now)}) = ${facts.autoToday}`),
  ];
}

// ---------------------------------------------------------------- the decision

export interface AutoInput {
  settings: PaymentsAutoSettings;
  method: PaymentMethod;
  /** Piasters the request is for (computed on the server). */
  amount: number;
  /** Our code for this request. */
  referenceCode: string;
  /** The phone the dentist said the money was sent from (normalised), and the phone of the account. */
  senderPhone: string;
  accountPhone: string;
  /** The transaction id the dentist typed (null = none; the picture's id is used). */
  typedRef: string | null;
  read: ReceiptRead;
  receiving: ReceivingInfo;
  facts: Pick<AutoFacts, 'refTaken' | 'hashTaken' | 'approvedBefore' | 'autoToday'>;
  now: number;
}

type Check = { ok: boolean; note?: string };
const MISSING: Check = { ok: false, note: 'missing' };
const APP_NAME = { instapay: 'InstaPay', vodafone_cash: 'Vodafone Cash' } as const;
/** A little clock difference between the phone and the server is not a reason to hold. */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const egp = (piasters: number) => `${(piasters / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} EGP`;

function receiverMatches(receiver: string, referenceCode: string, receiving: ReceivingInfo): Check {
  const flat = receiver.toLowerCase().replace(/\s+/g, '');
  if (flat.includes(referenceCode.toLowerCase().replace(/\s+/g, ''))) return { ok: true, note: 'our reference code' };
  if (receiving.numbers.length === 0 && receiving.names.length === 0) return { ok: false, note: 'no receiving number is set in Settings' };
  const tail = digitsTail(receiver);
  if (tail && receiving.numbers.some((n) => digitsTail(n) === tail)) return { ok: true, note: 'our number' };
  if (receiving.names.some((n) => receiver.toLowerCase().includes(n.toLowerCase()))) return { ok: true, note: 'our address or name' };
  return { ok: false, note: 'not our number or name' };
}

/** The eleven checks, always in the order of `AUTO_CHECKS`. A field the picture did not give makes its check fail with the note `missing`. */
export function runChecks(input: AutoInput): Record<AutoCheckId, Check> {
  const { settings, read, facts, now } = input;
  const accountPhone = normalizePhone(input.accountPhone) ?? input.accountPhone;

  // The app in the picture must be the app the dentist said they paid with. An app the reader could not tell is missing, not a mismatch.
  const method: Check =
    read.app === undefined || read.app === 'unknown'
      ? MISSING
      : read.app === input.method
        ? { ok: true }
        : { ok: false, note: `picture is ${APP_NAME[read.app]}, method chosen ${APP_NAME[input.method]}` };

  // The payment must have gone through.
  const status: Check = read.status === undefined ? MISSING : read.status === 'success' ? { ok: true } : { ok: false, note: `picture says ${read.status.replace(/_/g, ' ')}` };

  // A picture the reader thinks was edited can only be held, never approved by itself.
  const unedited: Check = read.edited === true ? { ok: false, note: 'the reader thinks the picture was edited' } : { ok: true };

  const amount: Check = read.amount === undefined ? MISSING : read.amount === input.amount ? { ok: true } : { ok: false, note: `picture ${egp(read.amount)}, request ${egp(input.amount)}` };

  const receiver: Check = read.receiver === undefined || read.receiver.trim() === '' ? MISSING : receiverMatches(read.receiver, input.referenceCode, input.receiving);

  let ref_unused: Check;
  if (read.ref === undefined && input.typedRef === null) ref_unused = MISSING;
  else if (read.ref !== undefined && input.typedRef !== null && !same(read.ref, input.typedRef)) ref_unused = { ok: false, note: 'typed id differs from the picture' };
  else ref_unused = facts.refTaken ? { ok: false, note: 'this transaction id was used before' } : { ok: true };

  // A picture the server has seen before fails whatever the phone said about it; a picture the phone gave no fingerprint for cannot be vouched for.
  const image_unique: Check = facts.hashTaken ? { ok: false, note: 'this picture was sent before' } : read.imageHash === undefined ? MISSING : { ok: true };

  let recent: Check;
  if (read.paidAt === undefined) recent = MISSING;
  else if (read.paidAt > now + CLOCK_SKEW_MS) recent = { ok: false, note: 'paid in the future' };
  else recent = now - read.paidAt <= settings.recentHours * 60 * 60 * 1000 ? { ok: true } : { ok: false, note: `older than ${settings.recentHours} hours` };

  const sender: Check = (normalizePhone(input.senderPhone) ?? input.senderPhone) === accountPhone ? { ok: true } : { ok: false, note: 'sender phone is not the account phone' };

  const history: Check = !settings.holdFirst ? { ok: true, note: 'first payment not held' } : facts.approvedBefore >= 1 ? { ok: true } : { ok: false, note: 'first payment of this dentist' };

  let cap: Check = { ok: true };
  if (settings.holdAbove !== null && input.amount > settings.holdAbove) cap = { ok: false, note: `above ${egp(settings.holdAbove)}` };
  else if (settings.dailyCap !== null && facts.autoToday + input.amount > settings.dailyCap) cap = { ok: false, note: `daily limit of ${egp(settings.dailyCap)} reached` };

  return { method, status, amount, receiver, ref_unused, image_unique, recent, sender, history, cap, unedited };
}

/**
 * Pure. `mode` says what the system is allowed to do with the decision: `dry_run` (the owner's dry-run switch is on: the request is labelled with what WOULD
 * happen, whether or not this method is switched on, and nobody is approved), `live` (dry run off and this method on: an `approve` really approves) or `off`
 * (dry run off and this method not on: nothing automatic, the request goes to a person, the checks are still shown). `outcome` is `approve` only when every
 * check passes and the mode is `dry_run` or `live`; in `dry_run` it is what would happen if the method were on. Only `live` + `approve` ever approves anything.
 */
export function decideAuto(input: AutoInput): AutoDecision {
  const results = runChecks(input);
  const checks = AUTO_CHECKS.map((id) => ({ id, ok: results[id].ok, ...(results[id].note ? { note: results[id].note!.slice(0, 120) } : {}) }));
  const methodOn = input.settings.auto[input.method];
  const mode: AutoDecision['mode'] = input.settings.dryRun ? 'dry_run' : methodOn ? 'live' : 'off';
  return { mode, outcome: mode !== 'off' && checks.every((c) => c.ok) ? 'approve' : 'hold', checks, at: input.now };
}

// ---------------------------------------------------------------- stored values -> DTO fields

/** The stored read, reduced to the contract fields (anything else that might have been stored is dropped). */
export function readOf(stored: unknown): ReceiptRead | undefined {
  const parsed = receiptReadSchema.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
}

export function autoOf(stored: unknown): AutoDecision | undefined {
  const parsed = autoDecisionSchema.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
}

/** The stored account of the AI read (console only). */
export function aiOf(stored: unknown): AiReadInfo | undefined {
  const parsed = aiReadSchema.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The ONE plain line a dentist may see about a request that was not approved, chosen from what the SERVER read. Every other reason to hold (a picture or an id
 * sent before, a doubtful picture, the first payment, the limits) is `being_checked`: it must not teach anyone what a forgery should change. Pure.
 */
export function noticeOf(q: { read: ReceiptRead | undefined; method: PaymentMethod; expectedAmount: number }): DentistNotice {
  const { read } = q;
  if (!read) return 'being_checked';
  if ((read.app === 'instapay' || read.app === 'vodafone_cash') && read.app !== q.method) return 'method_mismatch';
  if (read.status === 'not_a_receipt') return 'not_a_receipt';
  if (read.status === 'pending' || read.status === 'failed') return 'not_successful';
  if (read.amount !== undefined && read.amount !== q.expectedAmount) return 'amount_differs';
  return 'being_checked';
}
