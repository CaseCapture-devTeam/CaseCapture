import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { USAGE_ANONYMOUS, USAGE_METER_FEATURE, emptyUsageCounters, type UsageCounters } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import type { D1UsageHook } from '../db/d1.js';
import { featureOf } from '../lib/featureOf.js';
import type { FileStorage } from './files.js';

/**
 * THE USAGE METER (the Worker side). It answers one question for the owner: what does each dentist cost us, per kind of work (requests, database, file store, bytes)?
 *
 * HOW A REQUEST IS ATTRIBUTED. The first middleware of the app gives every request its own `RequestMeter` and runs the rest of the request inside an
 * `AsyncLocalStorage` (the same mechanism as the push outbox; the Workers runtime has it with `nodejs_compat`). So the database wrapper (`createD1Db`'s usage hook) and the
 * file-store wrapper (`MeteredFileStorage`) find THE REQUEST THEY BELONG TO with `currentRequestMeter()`, even when many requests share one isolate and interleave. When the
 * handler has answered, the middleware knows who was signed in (`userId` set by `requireAuth`, otherwise '-') and folds the request's numbers into the isolate's collector.
 * Work that runs after the answer (`waitUntil` tasks) still belongs to the request: its numbers go to the collector directly.
 *
 * WHAT IS KEPT. Only numbers, under (dentist, UTC day, feature group): never a path, never an id of a case or a page, never a query or any content.
 * A dying isolate loses its last window (at most one minute of counts): that is accepted on purpose, the meter is a cost gauge, not an accounting ledger.
 */

/** The counter fields and the database column of each (the order is the order of the insert). */
const COLUMNS: readonly [keyof UsageCounters, string][] = [
  ['requests', 'requests'],
  ['d1Reads', 'd1_reads'],
  ['d1Writes', 'd1_writes'],
  ['rowsRead', 'rows_read'],
  ['rowsWritten', 'rows_written'],
  ['kvReads', 'kv_reads'],
  ['kvWrites', 'kv_writes'],
  ['kvDeletes', 'kv_deletes'],
  ['kvBytes', 'kv_bytes'],
  ['bytesIn', 'bytes_in'],
  ['bytesOut', 'bytes_out'],
  ['cpuMs', 'cpu_ms'],
];

const SQL_COLUMN_LIST = sql.raw(COLUMNS.map(([, column]) => column).join(', '));
const SQL_ON_CONFLICT = sql.raw(COLUMNS.map(([, column]) => `${column} = ${column} + excluded.${column}`).join(', '));

/** Rows per batch sent to the database (D1 allows a batch of many statements; 100 keeps one call small). */
const FLUSH_BATCH_ROWS = 100;
/** At most this many (dentist, day, feature) keys wait in memory; beyond it new keys are dropped (only reachable if every flush keeps failing). */
const HARD_KEY_LIMIT = 5000;

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

interface Entry {
  userId: string;
  day: string;
  feature: string;
  counters: UsageCounters;
}

const keyOf = (userId: string, day: string, feature: string) => `${userId}|${day}|${feature}`;

export interface CollectorOptions {
  /** A database WITHOUT the usage hook (the flush must not meter itself). */
  db: Db;
  now: () => number;
  /** At most one flush per this long (default one minute). */
  flushEveryMs?: number;
  /** Flush at once when this many keys wait (default 500). */
  maxKeys?: number;
}

/** The isolate's tally: counters per (dentist, day, feature), written to `usage_daily` at most once a minute. */
export class UsageCollector {
  private entries = new Map<string, Entry>();
  private lastFlushAt: number;
  private inFlight: Promise<void> | null = null;
  /** How many counts were dropped because the memory limit was reached (visible in the log line). */
  dropped = 0;

  constructor(private readonly opts: CollectorOptions) {
    this.lastFlushAt = opts.now();
  }

  private get flushEveryMs() {
    return this.opts.flushEveryMs ?? 60_000;
  }
  private get maxKeys() {
    return this.opts.maxKeys ?? 500;
  }

  /** How many keys wait for the next flush. */
  get size(): number {
    return this.entries.size;
  }

  private entry(userId: string, day: string, feature: string): Entry | null {
    const key = keyOf(userId, day, feature);
    let found = this.entries.get(key);
    if (!found) {
      if (this.entries.size >= HARD_KEY_LIMIT) {
        this.dropped += 1;
        return null;
      }
      found = { userId, day, feature, counters: emptyUsageCounters() };
      this.entries.set(key, found);
    }
    return found;
  }

  /** Add numbers to a key. */
  add(userId: string, day: string, feature: string, delta: Partial<UsageCounters>): void {
    const found = this.entry(userId, day, feature);
    if (!found) return;
    for (const [field] of COLUMNS) found.counters[field] += delta[field] ?? 0;
  }

  /** Is it time to write? (Something waits, and a minute passed since the last flush or too many keys wait.) */
  due(): boolean {
    if (this.entries.size === 0) return false;
    return this.entries.size > this.maxKeys || this.opts.now() - this.lastFlushAt >= this.flushEveryMs;
  }

  /** Write everything that waits. Never rejects; two calls at once share one run. Returns when the write is done. */
  flush(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const run = this.run().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async run(): Promise<void> {
    this.lastFlushAt = this.opts.now();
    if (this.entries.size === 0) return;
    const taken = [...this.entries.values()];
    this.entries = new Map();
    let done = 0;
    try {
      for (let i = 0; i < taken.length; i += FLUSH_BATCH_ROWS) {
        const chunk = taken.slice(i, i + FLUSH_BATCH_ROWS);
        const results = (await this.opts.db.batch(
          chunk.map((e) => this.opts.db.run(upsert(e))) as unknown as [ReturnType<Db['run']>, ...ReturnType<Db['run']>[]],
        )) as unknown as unknown[];
        done = i + chunk.length;
        // The meter's own work, kept like a feature so its cost can be read back (it is written by the NEXT flush).
        const rows = results.reduce<number>((sum, r) => sum + writtenRows(r), 0);
        this.add(USAGE_ANONYMOUS, utcDay(this.opts.now()), USAGE_METER_FEATURE, { requests: 1, d1Writes: chunk.length, rowsWritten: rows > 0 ? rows : chunk.length });
      }
    } catch (error) {
      // Put what was not written back (merged with what arrived meanwhile) so the next flush tries again.
      for (const e of taken.slice(done)) this.add(e.userId, e.day, e.feature, e.counters);
      console.error('[meter] the flush failed:', error instanceof Error ? error.name : 'unknown error');
    }
  }
}

/** The `insert ... on conflict do update` that adds one key's counters to its row. */
function upsert(e: Entry) {
  const values = sql.join(
    COLUMNS.map(([field]) => sql`${e.counters[field]}`),
    sql`, `,
  );
  return sql`insert into usage_daily (user_id, day, feature, ${SQL_COLUMN_LIST}) values (${e.userId}, ${e.day}, ${e.feature}, ${values})
    on conflict (user_id, day, feature) do update set ${SQL_ON_CONFLICT}`;
}

/** Rows a batch entry says it wrote: D1 `meta.rows_written`, or libsql's `rowsAffected`. */
function writtenRows(result: unknown): number {
  const r = result as { meta?: { rows_written?: unknown }; rowsAffected?: unknown } | null;
  if (typeof r?.meta?.rows_written === 'number') return r.meta.rows_written;
  if (typeof r?.rowsAffected === 'number') return r.rowsAffected;
  return 0;
}

/** The numbers of ONE request while it runs. */
export class RequestMeter {
  private readonly local = emptyUsageCounters();
  private final: { collector: UsageCollector; userId: string } | null = null;

  constructor(
    readonly feature: string,
    readonly day: string,
  ) {}

  /** Add to a counter. Before the request is folded in it lands here; after (work in `waitUntil`, the response body being sent) it goes straight to the collector. */
  bump(field: keyof UsageCounters, n: number): void {
    if (!(n > 0)) return;
    if (this.final) this.final.collector.add(this.final.userId, this.day, this.feature, { [field]: n });
    else this.local[field] += n;
  }

  /** One database statement (see `D1UsageHook`). */
  addD1(op: { write: boolean; rowsRead: number; rowsWritten: number }): void {
    this.bump(op.write ? 'd1Writes' : 'd1Reads', 1);
    this.bump('rowsRead', op.rowsRead);
    this.bump('rowsWritten', op.rowsWritten);
  }

  /** One file-store operation and the bytes it moved. */
  addKv(kind: 'read' | 'write' | 'delete', bytes: number): void {
    this.bump(kind === 'read' ? 'kvReads' : kind === 'write' ? 'kvWrites' : 'kvDeletes', 1);
    this.bump('kvBytes', bytes);
  }

  /** The handler has answered: whose request was it? Folds what was counted into the collector. */
  finish(collector: UsageCollector, userId: string): void {
    if (this.final) return;
    collector.add(userId, this.day, this.feature, this.local);
    this.final = { collector, userId };
  }
}

const requestStore = new AsyncLocalStorage<RequestMeter>();

/** The meter of the request this code runs for (undefined outside a metered request: the cron, a plain service test, a Node script). */
export const currentRequestMeter = (): RequestMeter | undefined => requestStore.getStore();

/** The hook to give `createD1Db`: every statement is counted for the request it belongs to. */
export const d1UsageHook: D1UsageHook = (op) => currentRequestMeter()?.addD1(op);

/** The file store with every put, get and delete counted for the request it belongs to. Wraps KV on a Worker and the memory store in tests. */
export class MeteredFileStorage implements FileStorage {
  constructor(private readonly inner: FileStorage) {}

  async put(key: string, bytes: Uint8Array, mime: string, opts?: { ttlSeconds?: number }): Promise<void> {
    try {
      await this.inner.put(key, bytes, mime, opts);
    } finally {
      currentRequestMeter()?.addKv('write', bytes.length);
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    let size = 0;
    try {
      const bytes = await this.inner.get(key);
      size = bytes?.length ?? 0;
      return bytes;
    } finally {
      currentRequestMeter()?.addKv('read', size);
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.inner.delete(key);
    } finally {
      currentRequestMeter()?.addKv('delete', 0);
    }
  }
}

export interface MeterMiddlewareOptions {
  now: () => number;
  /** Where to run the flush after the answer (tests wait on it). Default: the request's `waitUntil` on a Worker, a plain background promise elsewhere. */
  defer?: (task: Promise<unknown>) => void;
}

/** Counts the bytes that pass through a response body, as they are sent (the length is often not known beforehand). */
function countingBody(body: ReadableStream<Uint8Array>, onBytes: (n: number) => void): ReadableStream<Uint8Array> {
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        onBytes(chunk.byteLength);
        controller.enqueue(chunk);
      },
    }),
  );
}

/**
 * The first middleware of the app (only mounted when the meter is switched on). It never changes an answer and never throws: a failure in the meter is swallowed.
 */
export function meterMiddleware(collector: UsageCollector, options: MeterMiddlewareOptions): MiddlewareHandler {
  return async (c, next) => {
    const meter = new RequestMeter(featureOf(c.req.method, c.req.path), utcDay(options.now()));
    const inLength = Number(c.req.header('content-length'));
    if (Number.isFinite(inLength)) meter.bump('bytesIn', inLength);
    try {
      await requestStore.run(meter, next);
    } finally {
      try {
        meter.bump('requests', 1);
        const res = c.res;
        const outLength = res.headers.get('content-length');
        if (outLength !== null && Number.isFinite(Number(outLength))) meter.bump('bytesOut', Number(outLength));
        else if (res.body && !res.bodyUsed) c.res = new Response(countingBody(res.body, (n) => meter.bump('bytesOut', n)), res);
        const userId = c.get('userId') as unknown;
        meter.finish(collector, typeof userId === 'string' && userId !== '' ? userId : USAGE_ANONYMOUS);
        if (collector.due()) hand(c, collector.flush(), options.defer);
      } catch {
        // the meter must never break an answer
      }
    }
  };
}

function hand(c: Parameters<MiddlewareHandler>[0], task: Promise<unknown>, defer: MeterMiddlewareOptions['defer']): void {
  if (defer) {
    defer(task);
    return;
  }
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    // No ExecutionContext (Node, tests): the promise simply runs on. `flush` never rejects.
  }
}
