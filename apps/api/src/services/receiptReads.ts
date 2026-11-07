import { startOfLocalDay } from '@casecapture/shared';
import { REPORT_TIME_ZONE } from '../lib/localTime.js';
import { sql } from 'drizzle-orm';
import type { AiReadInfo, PaymentsAutoSettings, ReaderHealthResponse, ReceiptRead } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import type { Db } from '../db/client.js';
import { selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { receiptReads } from '../db/schema.js';
import { DAY_MS, jsonOf, parsePaymentsAuto, PAYMENTS_AUTO_KEY } from './rechargeAuto.js';
import { estimateCostUsd, readReceipt, type ReadReceiptOutcome, type ReceiptReader } from './receiptReader/index.js';

/**
 * The server's side of reading a payment screenshot with an AI service: which reader is available, the two limits (per dentist per hour, AI money per day), the
 * account kept of every attempt (`receipt_reads`: numbers and reason codes only, never a word from the picture) and what is stored with the request (`ai_json`).
 *
 * The reader can NEVER fail a payment: every problem here ends as a failed {@link ReadAttempt}, and the caller saves the request for a person.
 */

export type ReaderChoice = PaymentsAutoSettings['reader'];

/** A reason for which a read is not counted against the dentist's hourly limit (the AI was never really asked). */
const NOT_A_REAL_ASK = ['rate_limited', 'budget', 'disabled', 'no_key', 'unsupported_file', 'too_large'];

/** One US cent in millionths of a dollar. */
export const MICRO_PER_CENT = 10_000;

/** A rough price for the Anthropic reader (US dollars per million tokens), only for the budget line; Cloudflare's models have their own table. */
const ANTHROPIC_ESTIMATE = { input: 1, output: 5 };

type ReaderDeps = Pick<AppDeps, 'receiptReader' | 'receiptReaders'>;

/** Could this choice read right now (a binding or a key is present)? Cheap, no I/O. A reader injected by a test counts for every choice but `off`. */
export function readerAvailable(deps: ReaderDeps, choice: ReaderChoice): boolean {
  if (choice === 'off') return false;
  if (deps.receiptReader) return true;
  return deps.receiptReaders?.has(choice) === true;
}

/** The reader the owner chose, or null. Never throws. */
export async function resolveReader(deps: ReaderDeps, choice: ReaderChoice): Promise<ReceiptReader | null> {
  if (choice === 'off') return null;
  if (deps.receiptReader) return deps.receiptReader;
  try {
    return (await deps.receiptReaders?.get(choice)) ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the limits

export const spentTodaySql = (now: number) => sql`select coalesce(sum(cost_micro_usd), 0) as n from receipt_reads where created_at >= ${startOfLocalDay(now, REPORT_TIME_ZONE)}`;
export const readsLastHourSql = (userId: string, now: number) =>
  sql`select count(*) as n from receipt_reads where user_id = ${userId} and source = 'submit' and created_at >= ${now - 60 * 60 * 1000} and coalesce(reason, '') not in (${sql.join(
    NOT_A_REAL_ASK.map((r) => sql`${r}`),
    sql`, `,
  )})`;

export interface ReadGate {
  /** Millionths of a dollar the AI reader cost today (UTC day). */
  spentTodayMicro: number;
  /** Reads this dentist made in the last hour. */
  readsLastHour: number;
}

export const gateOf = (spentRows: Record<string, unknown>[] | undefined, hourRows: Record<string, unknown>[] | undefined): ReadGate => ({
  spentTodayMicro: num(spentRows?.[0]?.n),
  readsLastHour: num(hourRows?.[0]?.n),
});

/** Why the AI must not be asked now, or null. `aiDailyCapCents` 0 = no AI money at all. */
export function gateFailure(settings: Pick<PaymentsAutoSettings, 'readsPerHour' | 'aiDailyCapCents'>, gate: ReadGate | null): 'budget' | 'rate_limited' | null {
  if (!gate) return null;
  if (gate.spentTodayMicro >= settings.aiDailyCapCents * MICRO_PER_CENT) return 'budget';
  if (gate.readsLastHour >= settings.readsPerHour) return 'rate_limited';
  return null;
}

// ---------------------------------------------------------------- one attempt

export interface ReadAttempt {
  /** What the server judges: the reader's facts + the fingerprint of the exact bytes + `by: 'server'`. `{ imageHash, by }` only when the read failed. */
  read: ReceiptRead;
  /** True when the reader gave an answer we could use. */
  ok: boolean;
  ai: AiReadInfo;
  /** The numbers-only account of this attempt (the row for `receipt_reads`). */
  log: Omit<typeof receiptReads.$inferInsert, 'id' | 'userId' | 'requestId' | 'source'>;
}

function costMicro(provider: string, model: string | undefined, usage: { inputTokens?: number; outputTokens?: number } | undefined): number | null {
  if (usage?.inputTokens === undefined || usage.outputTokens === undefined) return null;
  if (provider === 'workers_ai' && model) {
    const usd = estimateCostUsd(model, usage);
    return usd === undefined ? null : Math.round(usd * 1_000_000);
  }
  if (provider === 'anthropic') return Math.round(usage.inputTokens * ANTHROPIC_ESTIMATE.input + usage.outputTokens * ANTHROPIC_ESTIMATE.output);
  return null;
}

const RAW_MAX = 2000;

/** The outcome of `readReceipt` as what we judge, what we store with the request and what we log. */
export function attemptFrom(outcome: ReadReceiptOutcome, sha256: string, at: number): ReadAttempt {
  const { result, extra } = outcome;
  const read: ReceiptRead = result.ok ? { ...outcome.read, ...(extra.status ? { status: extra.status } : {}), ...(extra.edited ? { edited: extra.edited.value } : {}) } : {};
  read.imageHash = sha256;
  read.by = 'server';
  const raw = result.ok ? safeJson(result.raw) : undefined;
  const ai: AiReadInfo = {
    v: 1,
    provider: result.provider,
    ...(result.model ? { model: result.model } : {}),
    ms: Math.max(0, Math.round(result.ms)),
    at,
    ok: result.ok,
    ...(result.ok ? {} : { reason: result.reason }),
    issues: outcome.issues.slice(0, 60).map((i) => i.slice(0, 100)),
    ...(result.ok && result.usage ? { usage: result.usage } : {}),
    extra: result.ok
      ? {
          ...(extra.status ? { status: extra.status } : {}),
          ...(extra.fee !== undefined ? { fee: extra.fee } : {}),
          ...(extra.total !== undefined ? { total: extra.total } : {}),
          ...(extra.sender ? { sender: extra.sender } : {}),
          ...(extra.receiverName ? { receiverName: extra.receiverName } : {}),
          ...(extra.currency ? { currency: extra.currency } : {}),
          ...(extra.digits ? { digits: extra.digits } : {}),
          ...(extra.edited ? { edited: extra.edited } : {}),
        }
      : {},
    ...(raw ? { raw } : {}),
  };
  const usage = result.ok ? result.usage : undefined;
  return {
    read,
    ok: result.ok,
    ai,
    log: {
      provider: result.provider,
      model: result.model ?? null,
      ok: result.ok,
      reason: result.ok ? null : result.reason,
      ms: ai.ms,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      costMicroUsd: costMicro(result.provider, result.model, usage),
      createdAt: new Date(at),
    },
  };
}

function safeJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value).slice(0, RAW_MAX);
  } catch {
    return undefined;
  }
}

export interface ReadWanted {
  reader: ReceiptReader | null;
  settings: Pick<PaymentsAutoSettings, 'readsPerHour' | 'aiDailyCapCents'>;
  /** null = the owner is reading again: the limits do not apply. */
  gate: ReadGate | null;
  /** The EXACT bytes that were uploaded (the fingerprint is made from them). */
  bytes: Uint8Array;
  mime: string;
  sha256: string;
  now: () => number;
}

/** Asks the reader, unless a limit says no. NEVER throws. */
export async function readScreenshot(w: ReadWanted): Promise<ReadAttempt> {
  const at = w.now();
  try {
    const blocked = w.reader ? gateFailure(w.settings, w.gate) : null;
    if (blocked) {
      const outcome: ReadReceiptOutcome = { result: { ok: false, provider: w.reader!.id, ms: 0, reason: blocked, detail: 'limit reached' }, read: {}, extra: {}, issues: [] };
      return attemptFrom(outcome, w.sha256, at);
    }
    return attemptFrom(await readReceipt({ reader: w.reader, now: w.now }, { bytes: w.bytes, mime: w.mime }), w.sha256, at);
  } catch {
    return attemptFrom({ result: { ok: false, provider: 'none', ms: 0, reason: 'provider_error' }, read: {}, extra: {}, issues: [] }, w.sha256, at);
  }
}

/** The statement that writes one row of the account of reads. */
export function logRowStmt(db: Db, attempt: ReadAttempt, ids: { userId: string; requestId: string | null; source: 'submit' | 'reread' }): BatchItem<'sqlite'> {
  return db.insert(receiptReads).values({ id: crypto.randomUUID(), userId: ids.userId, requestId: ids.requestId, source: ids.source, ...attempt.log });
}

// ---------------------------------------------------------------- reader health

const DAY = DAY_MS;

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

/** How the reader has been doing over the last `days` days: ONE database call. */
export async function readerHealth(deps: Pick<AppDeps, 'db' | 'now'> & ReaderDeps, days: number): Promise<ReaderHealthResponse> {
  const now = deps.now();
  const since = now - days * DAY;
  const [totals, speeds, failures, spent, settingsRow] = await selectBatch(deps.db, [
    sql`select count(*) as n, coalesce(sum(ok), 0) as ok from receipt_reads where created_at >= ${since}`,
    sql`select ms from receipt_reads where created_at >= ${since} and ok = 1 order by ms limit 5000`,
    sql`select coalesce(reason, 'unknown') as reason, count(*) as n from receipt_reads where created_at >= ${since} and ok = 0 group by reason order by n desc`,
    spentTodaySql(now),
    sql`select value from app_settings where key = ${PAYMENTS_AUTO_KEY}`,
  ]);
  const settings = parsePaymentsAuto(jsonOf(settingsRow?.[0]?.value));
  const reads = num(totals?.[0]?.n);
  const ok = num(totals?.[0]?.ok);
  const ms = (speeds ?? []).map((r) => num(r.ms));
  return {
    days,
    reads,
    ok,
    okRate: reads === 0 ? null : ok / reads,
    medianMs: percentile(ms, 0.5),
    p90Ms: percentile(ms, 0.9),
    failures: (failures ?? []).map((r) => ({ reason: String(r.reason), count: num(r.n) })),
    spendTodayMicroUsd: num(spent?.[0]?.n),
    capMicroUsd: settings.aiDailyCapCents * MICRO_PER_CENT,
    reader: settings.reader,
    available: readerAvailable(deps, settings.reader),
  };
}
