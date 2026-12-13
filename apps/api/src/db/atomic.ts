import { sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { Db } from './client.js';
import { ApiError } from '../lib/errors.js';

/**
 * ATOMIC WRITES WITHOUT TRANSACTIONS
 * ==================================
 * Cloudflare D1 has no interactive transactions (no BEGIN ... read ... decide ... COMMIT) and no row locks. What it
 * does have is `db.batch([...])`: a list of statements that is sent as ONE unit, runs one statement after another with
 * nothing else in between, and is rolled back completely if any statement fails. libsql (Node) behaves the same way.
 *
 * So every multi-step change follows the same three steps:
 *
 *   1. READ and VALIDATE outside the batch (plain selects). Domain errors (404, 409, 422) are thrown here.
 *   2. Build the writes: one batch that starts with GUARDS, then the writes, then the audit row.
 *        - A guard re-checks, inside the batch, the facts step 1 relied on ("the request is still pending",
 *          "the dentist's subscriptions have not changed", "another owner still exists").
 *        - If a guard is false, the whole batch is rolled back: nothing is written, not even the audit row.
 *   3. If a guard tripped, someone else changed the data in between: run the whole flow again from step 1
 *      (`optimistic`). The second pass sees the new state and either succeeds or throws the right 409.
 *
 * Because a batch cannot be interleaved with other requests, "guard, then write" inside one batch is race-free:
 * it gives what a row lock would give, without holding any lock.
 *
 * Other race-safe building blocks used together with guards:
 *   - Conditional updates:  UPDATE ... WHERE id = ? AND status = 'pending'  (a state change can only happen once).
 *   - Idempotent inserts:   unique index + ON CONFLICT DO NOTHING (case fingerprints, quota ledger).
 *   - A plain INSERT into a unique index as a guard: a duplicate aborts the batch (`isUniqueViolation`), then the
 *     flow runs again and sees the row that won (sync events, payment clientRequestId).
 *   - Counting inside SQL: a statement such as INSERT ... SELECT (count of earlier rows) sees every row written before
 *     it in the same batch, so running totals (monthly quota) cannot be over- or under-counted.
 */

export type { BatchItem };

/** Text of an error and everything it wraps (drizzle wraps the driver's error in `cause`). */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof Error) {
      parts.push(current.message);
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(' | ');
}

const GUARD_MESSAGE = 'atomic_guard_failed';

/** True when `err` came from a guard statement (see `guard`). */
export function isGuardFailure(err: unknown): boolean {
  return errorText(err).includes(GUARD_MESSAGE);
}

/** True for a UNIQUE constraint violation; `column` narrows it, e.g. `'usage_events.event_id'`. */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  const text = errorText(err);
  return text.includes('UNIQUE constraint failed') && (column === undefined || text.includes(column));
}

/**
 * A batch statement that aborts the whole batch unless `condition` is true.
 * It inserts a row into `atomic_guard` only when the condition is false, and that row breaks the table's CHECK.
 * When the condition is true it inserts nothing, so the table stays empty.
 */
export function guard(db: Db, condition: SQL): BatchItem<'sqlite'> {
  return db.run(sql`insert into atomic_guard (ok) select 0 where not (${condition})`);
}

/** Abort the batch unless the sub-select returns at least one row. */
export function guardExists(db: Db, subquery: SQL): BatchItem<'sqlite'> {
  return guard(db, sql`exists (${subquery})`);
}

/** Abort the batch if the sub-select returns any row. */
export function guardMissing(db: Db, subquery: SQL): BatchItem<'sqlite'> {
  return guard(db, sql`not exists (${subquery})`);
}

/**
 * Run the statements as one atomic unit. Returns `true` when everything was written, `false` when a guard tripped
 * (nothing was written). Any other failure is thrown. With `onUniqueViolation`, a duplicate on that index
 * (e.g. `'usage_events'`) also counts as "someone else got there first" and returns `false`.
 */
export async function runAtomic(db: Db, items: BatchItem<'sqlite'>[], opts: { onUniqueViolation?: string } = {}): Promise<boolean> {
  if (items.length === 0) return true;
  try {
    await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    return true;
  } catch (err) {
    if (isGuardFailure(err)) return false;
    if (opts.onUniqueViolation !== undefined && isUniqueViolation(err, opts.onUniqueViolation)) return false;
    throw err;
  }
}

/**
 * `runAtomic`, plus the rows of ONE select placed in the same batch (still ONE database call). `probeIndex` is the position of that select in
 * `items` (a `db.all(sql...)` item), or null for none. The select sees the data exactly as the statements BEFORE it left it: put it before the writes
 * to learn what the batch found, or after them to learn what the batch left behind.
 * Returns `{ ok: false }` when a guard tripped (nothing was written; with `onUniqueViolation`, a duplicate on that index counts the same), otherwise
 * `{ ok: true, probe: rows, extra: rows }`. `extraProbeIndex` names a SECOND select of the batch (the phone-notification probe, see services/pushNotify.ts) whose rows
 * come back as `extra` (empty when none).
 */
export async function runAtomicProbe(
  db: Db,
  items: BatchItem<'sqlite'>[],
  probeIndex: number | null,
  opts: { onUniqueViolation?: string; extraProbeIndex?: number | null } = {},
): Promise<{ ok: false } | { ok: true; probe: Record<string, unknown>[]; extra: Record<string, unknown>[] }> {
  if (items.length === 0) return { ok: true, probe: [], extra: [] };
  try {
    const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    const probe = probeIndex === null ? [] : rowsOfBatchEntry(raw[probeIndex]);
    // The extra probe only serves a notification: a result that cannot be read must never fail a write that is already committed.
    let extra: Record<string, unknown>[] = [];
    if (opts.extraProbeIndex !== undefined && opts.extraProbeIndex !== null) {
      try {
        extra = rowsOfBatchEntry(raw[opts.extraProbeIndex]);
      } catch {
        extra = [];
      }
    }
    return { ok: true, probe, extra };
  } catch (err) {
    if (isGuardFailure(err)) return { ok: false };
    if (opts.onUniqueViolation !== undefined && isUniqueViolation(err, opts.onUniqueViolation)) return { ok: false };
    throw err;
  }
}

/** Return this from an `optimistic` step to say "the data changed under me, start again". */
export const RETRY = Symbol('retry');

/**
 * Run a read-validate-write flow, starting over whenever a guard trips. `step` throws for real errors (ApiError),
 * returns a value when done, or returns `RETRY`. Gives up with a 409 after `attempts` tries (only possible under
 * constant contention on the same rows).
 */
export async function optimistic<T>(step: (attempt: number) => Promise<T | typeof RETRY>, attempts = 10): Promise<T> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await step(attempt);
    if (result !== RETRY) return result;
  }
  throw new ApiError(409, 'concurrent_update', 'The data was changed by someone else at the same moment. Please try again.');
}

/** Rows of a raw select as plain objects. */
export async function queryRows<T>(db: Db, query: SQL): Promise<T[]> {
  const rows = await db.all<T>(query);
  return rows.map((row) => ({ ...(row as object) }) as T);
}

/**
 * Several read-only selects in ONE database call. On D1 a `batch` counts as a single call (the free plan allows ~50 per
 * request), so a report that needs a dozen aggregates asks for them together. Returns the rows of each query, in order.
 *
 * The two drivers answer a batch differently: libsql hands back the rows of every statement already (arrays of plain
 * objects), while our D1 `batch` returns D1's own result objects (`{ results: [...rows] }`). Both are turned into plain rows.
 * Optional `trailingWrites` run in the same call after the selects (their results are not returned).
 */
export async function selectBatch(db: Db, queries: readonly SQL[], trailingWrites: readonly SQL[] = []): Promise<Record<string, unknown>[][]> {
  if (queries.length === 0) return [];
  // `trailingWrites` (housekeeping such as a retention delete) ride in the SAME call, after every select; their results are dropped.
  const items = [...queries.map((q) => db.all(q)), ...trailingWrites.map((w) => db.run(w))];
  const raw = (await db.batch(items as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  return raw.slice(0, queries.length).map(rowsOfBatchEntry);
}

/** The rows of one entry of a `db.batch` result, on either driver (libsql: an array of rows; D1: `{ results: [...rows] }`). */
export function rowsOfBatchEntry(entry: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(entry) ? entry : (entry as { results?: unknown } | null)?.results;
  if (!Array.isArray(rows)) throw new Error('Unexpected batch result: no rows.');
  return rows.map((row) => ({ ...(row as object) }) as Record<string, unknown>);
}

/** A comma-separated list of bound values for a hand-written `in (...)`. */
export function sqlValues(values: readonly (string | number)[]): SQL {
  return sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );
}
