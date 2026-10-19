import { ISSUE_OUTBOX_MAX_DAYS, type IssueKind, type IssueReportItem, type IssueTally, type IssueTallyKind } from '@casecapture/shared';
import { kvGet, kvSet } from '@/storage/db';

/**
 * What the problem reports keep on this device (in the dentist's own database, in the small key/value table, so it is gone with the account's data): the queue of reports that
 * are waiting for the internet, the request totals of the last days, how many reports were made today, and the last report that reached our server. Every change goes through
 * ONE queue of work (`serial`), so two things happening at once can never write over each other.
 */

const QUEUE_KEY = 'issues.queue';
const TALLY_KEY = 'issues.tally';
const LIMITS_KEY = 'issues.limits';
const LAST_KEY = 'issues.last';

/** The most reports waiting on the device (the oldest go first). */
export const QUEUE_MAX = 30;
const DAY_MS = 86_400_000;

export interface QueuedReport extends IssueReportItem {
  /** When it was put in the queue (ms); a report that is still here after {@link ISSUE_OUTBOX_MAX_DAYS} days is dropped. */
  queuedAt: number;
}

let chain: Promise<unknown> = Promise.resolve();
/** Runs `fn` after everything queued before it. Never rejects the chain for the next one. */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/* ------------------------------ the queue ------------------------------ */

async function readQueue(): Promise<QueuedReport[]> {
  const raw = await kvGet<unknown>(QUEUE_KEY, []).catch(() => []);
  return Array.isArray(raw) ? (raw as QueuedReport[]).filter((r) => r && typeof r.id === 'string' && typeof r.queuedAt === 'number') : [];
}

export const queueAdd = (report: QueuedReport): Promise<void> =>
  serial(async () => {
    const q = await readQueue();
    if (q.some((r) => r.id === report.id)) return;
    q.push(report);
    await kvSet(QUEUE_KEY, q.slice(-QUEUE_MAX));
  });

/** The reports still worth sending (older than a week are dropped here), oldest first. */
export const queueRead = (now: number): Promise<QueuedReport[]> =>
  serial(async () => {
    const q = await readQueue();
    const fresh = q.filter((r) => now - r.queuedAt <= ISSUE_OUTBOX_MAX_DAYS * DAY_MS);
    if (fresh.length !== q.length) await kvSet(QUEUE_KEY, fresh);
    return fresh;
  });

export const queueRemove = (ids: readonly string[]): Promise<void> =>
  serial(async () => {
    const drop = new Set(ids);
    const q = await readQueue();
    const left = q.filter((r) => !drop.has(r.id));
    if (left.length !== q.length) await kvSet(QUEUE_KEY, left);
  });

/** Removes every waiting report of one kind (the switch was turned off: nothing automatic is kept; a dentist's own report stays). */
export const queueDropAutomatic = (): Promise<void> =>
  serial(async () => {
    const q = await readQueue();
    const left = q.filter((r) => r.kind === 'user_report');
    if (left.length !== q.length) await kvSet(QUEUE_KEY, left);
  });

/* ------------------------------ the request totals ------------------------------ */

export interface TallyStore {
  /** Totals by UTC day, then by request kind (the last 3 days only). */
  days: Record<string, Record<string, IssueTallyKind>>;
  /** A fingerprint of what was last sent for each day, so an unchanged day is not sent again. */
  sent: Record<string, string>;
}

export const emptyTally = (): TallyStore => ({ days: {}, sent: {} });

export async function readTally(): Promise<TallyStore> {
  const raw = await kvGet<unknown>(TALLY_KEY, null).catch(() => null);
  const t = raw as Partial<TallyStore> | null;
  return t && typeof t === 'object' && t.days && typeof t.days === 'object' ? { days: t.days, sent: t.sent && typeof t.sent === 'object' ? t.sent : {} } : emptyTally();
}

export const writeTally = (t: TallyStore): Promise<void> => serial(async () => kvSet(TALLY_KEY, t));

/** The days a send would carry: the ones whose numbers changed since they were last sent. */
export function changedTallies(t: TallyStore): { tallies: IssueTally[]; fingerprints: Record<string, string> } {
  const tallies: IssueTally[] = [];
  const fingerprints: Record<string, string> = {};
  for (const day of Object.keys(t.days).sort().slice(-3)) {
    const kinds = t.days[day]!;
    const fp = JSON.stringify(kinds);
    fingerprints[day] = fp;
    if (t.sent[day] !== fp && Object.keys(kinds).length > 0) tallies.push({ day, kinds: kinds as IssueTally['kinds'] });
  }
  return { tallies, fingerprints };
}

/* ------------------------------ how many reports were made ------------------------------ */

export interface Limits {
  /** UTC day of `perDay`. */
  day: string;
  /** Reports made today, by group: 'sync' (a slow or failed pass) and 'other'. */
  perDay: { sync: number; other: number };
  /** When a report of each signature was last made (ms). */
  last: Record<string, number>;
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** At most this many sync reports a day, and other automatic reports a day, from one device; and the same signature at most once an hour. */
export const SYNC_REPORTS_PER_DAY = 3;
export const OTHER_REPORTS_PER_DAY = 8;
export const SAME_SIGNATURE_MS = 60 * 60 * 1000;

/**
 * Asks for room for one automatic report and takes it when there is. False means "not now": too many today, or the same group was reported within the hour.
 * (A dentist's own report never goes through here.)
 */
export const takeRoom = (kind: IssueKind, signature: string, now: number): Promise<boolean> =>
  serial(async () => {
    const today = dayOf(now);
    const saved = await kvGet<Limits | null>(LIMITS_KEY, null).catch(() => null);
    const limits: Limits = saved && saved.day === today ? saved : { day: today, perDay: { sync: 0, other: 0 }, last: saved?.last ?? {} };
    const group = kind === 'sync_slow' || kind === 'sync_failed' ? 'sync' : 'other';
    const cap = group === 'sync' ? SYNC_REPORTS_PER_DAY : OTHER_REPORTS_PER_DAY;
    if (limits.perDay[group] >= cap) return false;
    const last = limits.last[signature];
    if (last !== undefined && now - last < SAME_SIGNATURE_MS) return false;
    limits.perDay[group]++;
    limits.last[signature] = now;
    // (Old signatures are forgotten after a day so the list cannot grow.)
    for (const [k, at] of Object.entries(limits.last)) if (now - at > DAY_MS) delete limits.last[k];
    await kvSet(LIMITS_KEY, limits);
    return true;
  });

/* ------------------------------ the last report that arrived ------------------------------ */

export interface LastSent {
  at: number;
  /** The kind of the newest report that reached our server, and how many were in that send. */
  kind: IssueKind | null;
  count: number;
}

export const readLastSent = (): Promise<LastSent | null> => kvGet<LastSent | null>(LAST_KEY, null).catch(() => null);
export const writeLastSent = (v: LastSent): Promise<void> => serial(async () => kvSet(LAST_KEY, v));
