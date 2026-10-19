import { ISSUE_HIST_BUCKETS, ISSUE_SLOW_MS, ISSUE_SLOW_SERVER_MS, histBucket, type IssueRequestKind, type IssueTallyKind } from '@casecapture/shared';
import { isOurServer, reasonOf, type RequestNote } from '@/features/drive/netLog';
import { emptyTally, readTally, writeTally, type TallyStore } from './store';

/**
 * The day's request totals of this device: for each kind of request (a Google Drive list, an upload, our server, the sign-in renewal ...) how many were made, how many failed, how many
 * were slow, a response-time histogram, and the failures by status or reason. A report only exists when something went wrong, so these totals are what makes a failure RATE possible.
 * Numbers and short words only, kept in memory and written to the device a few seconds after they change.
 */

const KEEP_DAYS = 3;
const SAVE_AFTER_MS = 15_000;
/** Three failures of one kind of request within this long are told as a report of their own. */
export const FAILING_WINDOW_MS = 10 * 60 * 1000;
export const FAILING_COUNT = 3;

let mem: TallyStore | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let enabled: () => boolean = () => true;
let onFailing: ((kind: string, failures: { reason: string; status: number | null; ms: number }[], windowMs: number) => void) | null = null;
const recent = new Map<string, { at: number; reason: string; status: number | null; ms: number }[]>();

/** A request that did not do what it was asked: no answer (timed out, no connection), a rate limit, a refusal, or a server problem. A missing file (404) and a renewal of the sign-in (401) are normal. */
export function isFailure(n: RequestNote): boolean {
  if (n.failure === 'timeout' || n.failure === 'offline') return true;
  if (n.failure === 'cancelled' || n.status === null) return false;
  const s = n.status;
  if (s >= 500 || s === 429 || s === 408 || s === 403) return true;
  return s >= 400 && s !== 401 && s !== 404 && s !== 409 && s !== 412;
}

/** What a failure is called in the totals: the short reason word for no answer, the status number for an answer. */
export function failureCode(n: RequestNote): string {
  if (n.failure === 'timeout') return 'timed_out';
  if (n.failure === 'offline') return 'no_connection';
  return String(n.status ?? 'none');
}

export function isSlow(n: RequestNote): boolean {
  return n.ms > (isOurServer(n.kind) ? ISSUE_SLOW_SERVER_MS : ISSUE_SLOW_MS);
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const emptyKind = (): IssueTallyKind => ({ n: 0, failed: 0, slow: 0, hist: new Array<number>(ISSUE_HIST_BUCKETS).fill(0), codes: {} });

/** Wire the tally to the switch and to the report for "three failures in ten minutes" (the reporting module does this once). */
export function configureTally(opts: { enabled: () => boolean; onFailing: NonNullable<typeof onFailing> }): void {
  enabled = opts.enabled;
  onFailing = opts.onFailing;
}

/** Forget everything in memory (a different dentist signed in, or a test). The saved copy is not touched. */
export function resetTally(): void {
  mem = null;
  recent.clear();
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
}

/** Starts counting for the signed-in dentist: reads the saved totals first, so a day that was started before the app was closed carries on. */
export async function startTally(): Promise<void> {
  resetTally();
  mem = await readTally().catch(() => emptyTally());
}

/** Counts one request. Never throws, never waits. Does nothing while the switch is off. */
export function recordRequest(n: RequestNote, now: number = Date.now()): void {
  try {
    if (n.kind === 'lock' || !enabled()) return;
    if (!mem) return; // (not started: nobody is signed in)
    const kind = n.kind as IssueRequestKind;
    const day = (mem.days[dayOf(now)] ??= {});
    const k = (day[kind] ??= emptyKind());
    k.n++;
    k.hist[histBucket(n.ms)]!++;
    if (isSlow(n)) k.slow++;
    if (isFailure(n)) {
      k.failed++;
      const code = failureCode(n);
      if (code in k.codes || Object.keys(k.codes).length < 16) k.codes[code] = (k.codes[code] ?? 0) + 1;
      noteFailure(kind, n, now);
    }
    schedule(now);
  } catch {
    /* counting never breaks a request */
  }
}

function noteFailure(kind: string, n: RequestNote, now: number): void {
  const list = (recent.get(kind) ?? []).filter((f) => now - f.at <= FAILING_WINDOW_MS);
  list.push({ at: now, reason: n.reason ?? reasonOf(n.status, n.failure, !isOurServer(n.kind)), status: n.status, ms: n.ms });
  if (list.length >= FAILING_COUNT) {
    recent.set(kind, []);
    onFailing?.(kind, list.map(({ reason, status, ms }) => ({ reason, status, ms })), FAILING_WINDOW_MS);
    return;
  }
  recent.set(kind, list);
}

function schedule(now: number): void {
  if (saveTimer !== null) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void persistTally(now);
  }, SAVE_AFTER_MS);
}

function prune(t: TallyStore, now: number): void {
  const keep = new Set<string>();
  for (let i = 0; i < KEEP_DAYS; i++) keep.add(dayOf(now - i * 86_400_000));
  for (const d of Object.keys(t.days)) if (!keep.has(d)) delete t.days[d];
  for (const d of Object.keys(t.sent)) if (!keep.has(d)) delete t.sent[d];
}

/** Writes the totals to the device now (also when the tab is hidden or the dentist signs out). */
export async function persistTally(now: number = Date.now()): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    const t = await currentTally();
    prune(t, now);
    await writeTally(t);
  } catch {
    /* the totals are only numbers: a write that fails costs nothing but the numbers of a few minutes */
  }
}

/** The totals as they stand. */
export async function currentTally(): Promise<TallyStore> {
  mem ??= await readTally().catch(() => emptyTally());
  return mem;
}

/** The marks "this day was sent as it stood". */
export async function markSent(fingerprints: Record<string, string>, days: string[]): Promise<void> {
  const t = await currentTally();
  for (const d of days) if (fingerprints[d] !== undefined) t.sent[d] = fingerprints[d]!;
  await writeTally(t);
}

/** Tests only: the totals in memory. */
export const tallyForTest = (): TallyStore | null => mem;
