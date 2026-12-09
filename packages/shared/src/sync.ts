/**
 * Platform-agnostic sync engine (no DOM, no storage): drains a local outbox to the
 * server in batches. The web app plugs Dexie in as the store and fetch as `send`;
 * a mobile app can plug in its own.
 */

export const SYNC_BATCH_SIZE = 50;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 5 * 60 * 1_000;

export interface OutboxItem {
  id: string;
}

export interface SyncStore<E extends OutboxItem> {
  /** Oldest-first items waiting to be sent (at most `limit`). */
  peek(limit: number): Promise<E[]>;
  /** Delete these ids from the outbox (must be idempotent: unknown ids are ignored). */
  remove(ids: string[]): Promise<void>;
  /** Record a failed attempt for these ids (attempt counter / last error). */
  markAttempt(ids: string[], error: string): Promise<void>;
  /** Number of items waiting in the outbox. */
  count(): Promise<number>;
}

export interface SyncSendResult {
  /** Ids the server has stored (including ones it already had). Only these are removed. */
  accepted: string[];
  /** Ids the server permanently refused (poison events); removed too, so they never block the queue. */
  rejected?: string[];
  licence?: string;
  notifications?: unknown[];
  contentVersion?: number;
  /** The owner's in-app messages (AnnouncementDto[]); the web app hands them to its announcements store. */
  announcements?: unknown[];
}

export interface SyncRunResult extends SyncSendResult {
  /** Total events removed from the outbox during this run. */
  removed: number;
}

export interface SyncStatus {
  pending: number;
  syncing: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  /** ms epoch of the next automatic retry (after a failure), else null. */
  nextRetryAt: number | null;
}

export interface SyncEngineOptions<E extends OutboxItem> {
  store: SyncStore<E>;
  /** Send one batch. Throw (reject) on any network/server failure. */
  send(batch: E[]): Promise<SyncSendResult>;
  /** Called after every successfully sent batch (e.g. to store the fresh licence). */
  onResult?(result: SyncSendResult): void | Promise<void>;
  /** Called whenever the status changes. */
  onStatus?(status: SyncStatus): void;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  batchSize?: number;
}

export interface SyncEngine {
  /** Drain the outbox now. Concurrent calls share one run. Never rejects. */
  flush(): Promise<SyncRunResult>;
  /** Debounced flush: (re)starts a timer; the flush runs `delayMs` after the last call. */
  schedule(delayMs: number): void;
  status(): Promise<SyncStatus>;
  /** Cancel timers. */
  dispose(): void;
}

/** Exponential backoff with "equal jitter": between half and the full delay, 1s doubling up to 5 min. */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(exp / 2 + (exp / 2) * random());
}

export function createSyncEngine<E extends OutboxItem>(options: SyncEngineOptions<E>): SyncEngine {
  const { store, send, onResult, onStatus } = options;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const batchSize = Math.min(options.batchSize ?? SYNC_BATCH_SIZE, SYNC_BATCH_SIZE);

  let inFlight: Promise<SyncRunResult> | null = null;
  let failures = 0;
  let lastSyncAt: number | null = null;
  let lastError: string | null = null;
  let nextRetryAt: number | null = null;
  let debounceTimer: unknown = null;
  let retryTimer: unknown = null;

  async function status(): Promise<SyncStatus> {
    return { pending: await store.count(), syncing: inFlight !== null, lastSyncAt, lastError, nextRetryAt };
  }

  async function emit(): Promise<void> {
    if (!onStatus) return;
    try {
      onStatus(await status());
    } catch {
      // status listeners must never break syncing
    }
  }

  function clearTimers(): void {
    if (debounceTimer !== null) clearTimer(debounceTimer);
    if (retryTimer !== null) clearTimer(retryTimer);
    debounceTimer = null;
    retryTimer = null;
  }

  async function run(): Promise<SyncRunResult> {
    const total: SyncRunResult = { accepted: [], rejected: [], notifications: [], removed: 0 };
    void emit();
    try {
      for (;;) {
        const batch = await store.peek(batchSize);
        if (batch.length === 0) break;
        const ids = batch.map((e) => e.id);
        let result: SyncSendResult;
        try {
          result = await send(batch);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await store.markAttempt(ids, message).catch(() => undefined);
          failures += 1;
          lastError = message;
          const delay = backoffDelay(failures, random);
          nextRetryAt = now() + delay;
          if (retryTimer !== null) clearTimer(retryTimer);
          retryTimer = setTimer(() => {
            retryTimer = null;
            void flush();
          }, delay);
          break;
        }

        const sent = new Set(ids);
        const accepted = result.accepted.filter((id) => sent.has(id));
        const rejected = (result.rejected ?? []).filter((id) => sent.has(id) && !accepted.includes(id));
        const toRemove = [...accepted, ...rejected];
        if (toRemove.length > 0) await store.remove(toRemove);

        failures = 0;
        lastError = null;
        nextRetryAt = null;
        lastSyncAt = now();
        total.accepted.push(...accepted);
        total.rejected!.push(...rejected);
        total.removed += toRemove.length;
        if (result.licence !== undefined) total.licence = result.licence;
        if (result.notifications?.length) total.notifications!.push(...result.notifications);
        if (result.announcements?.length) (total.announcements ??= []).push(...result.announcements);
        try {
          await onResult?.({ ...result, accepted, rejected });
        } catch {
          // a failing listener must not stall the outbox
        }

        // The server acknowledged nothing from this batch: stop instead of spinning on it.
        if (toRemove.length === 0) {
          await store.markAttempt(ids, 'not_acknowledged').catch(() => undefined);
          lastError = 'not_acknowledged';
          break;
        }
        if (batch.length < batchSize) break;
      }
    } catch (err) {
      // Store failure (e.g. IndexedDB unavailable): report, do not throw.
      lastError = err instanceof Error ? err.message : String(err);
    }
    return total;
  }

  function flush(): Promise<SyncRunResult> {
    if (inFlight) return inFlight;
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
      debounceTimer = null;
    }
    inFlight = run().finally(() => {
      inFlight = null;
      void emit();
    });
    return inFlight;
  }

  function schedule(delayMs: number): void {
    if (debounceTimer !== null) clearTimer(debounceTimer);
    debounceTimer = setTimer(() => {
      debounceTimer = null;
      void flush();
    }, delayMs);
  }

  return {
    flush,
    schedule,
    status,
    dispose: clearTimers,
  };
}
