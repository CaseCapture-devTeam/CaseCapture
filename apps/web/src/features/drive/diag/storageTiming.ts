import type { DBCore, DBCoreTable, Dexie, Middleware } from 'dexie';

/**
 * How long this device's own storage (IndexedDB) takes, for the "Sync details" screen. Every request the app makes to its database goes through ONE doorway
 * (a Dexie middleware, `installStorageTiming`), so nothing has to be wrapped call by call. Only the KIND of work and the time are kept, never a table
 * row, a key, a case or a name: 'cases' (reading text), 'pictures' (reading a picture file), 'settings' (the small key/value rows), 'writing', and 'health'
 * (the picture health check, which wraps its whole run with `beginSpan`).
 *
 * A request is timed from the moment it is asked until the database answers, so a request that has to WAIT for another, long transaction shows as slow
 * and the long one shows as busy work of its own kind at the same time: together they name what the storage was busy with. The last 400 spans are kept
 * (a ring, in memory only); a span that has not ended yet counts up to now.
 */

export type StorageKind = 'cases' | 'pictures' | 'settings' | 'writing' | 'health';
export const STORAGE_KINDS: readonly StorageKind[] = ['health', 'cases', 'pictures', 'settings', 'writing'];

/** The tables a pass reads and writes that are told apart in the Sync details (every other table counts as 'other'). */
export type TableGroup = 'cases' | 'photos' | 'kv' | 'photoTiny' | 'photoSync' | 'other';
export const TABLE_GROUPS: readonly TableGroup[] = ['cases', 'photos', 'kv', 'photoTiny', 'photoSync', 'other'];
export const tableGroupOf = (table: string): TableGroup => (table === 'cases' || table === 'photos' || table === 'kv' || table === 'photoTiny' || table === 'photoSync' ? table : 'other');

export interface Span {
  kind: StorageKind;
  /** The table the request was for (a request that is not about one table, like the picture health check, has none). Only the name, never a row. */
  table?: string;
  start: number;
  /** null while the work is still running. */
  end: number | null;
}

const MAX_SPANS = 400;
const done: Span[] = [];
const active = new Set<Span>();
let clock: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Tests give their own clock. */
export function setStorageClock(fn: (() => number) | null): void {
  clock = fn ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
}
export function resetStorageSpans(): void {
  done.length = 0;
  active.clear();
}

/** A piece of work starts; the returned function ends it. */
export function beginSpan(kind: StorageKind, table?: string): () => void {
  const span: Span = { kind, start: clock(), end: null, ...(table ? { table } : {}) };
  active.add(span);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    span.end = clock();
    active.delete(span);
    done.push(span);
    if (done.length > MAX_SPANS) done.splice(0, done.length - MAX_SPANS);
  };
}

/** Runs `fn` as a piece of work of this kind. */
export async function inSpan<T>(kind: StorageKind, fn: () => Promise<T>): Promise<T> {
  const end = beginSpan(kind);
  try {
    return await fn();
  } finally {
    end();
  }
}

/** The spans that touch [from, to] (those still running are cut at `now`). */
export function spansBetween(from: number, to: number): Span[] {
  const out: Span[] = [];
  for (const s of done) if (s.end !== null && s.end >= from && s.start <= to) out.push(s);
  for (const s of active) if (s.start <= to) out.push(s);
  return out;
}

/** Which kinds of work were running at some moment of [from, to] (for "storage was busy with …"). */
export function kindsBetween(from: number, to: number): StorageKind[] {
  const seen = new Set(spansBetween(from, to).map((s) => s.kind));
  return STORAGE_KINDS.filter((k) => seen.has(k));
}

/** The kind of work a request to table `name` is. */
function kindOf(table: string, write: boolean): StorageKind {
  if (write) return 'writing';
  if (table === 'photos') return 'pictures';
  if (table === 'kv') return 'settings';
  return 'cases';
}

function timed<A extends unknown[], R>(kind: StorageKind, fn: (...a: A) => Promise<R>, table?: string): (...a: A) => Promise<R> {
  return (...a: A) => {
    const end = beginSpan(kind, table);
    let p: Promise<R>;
    try {
      p = fn(...a);
    } catch (e) {
      end();
      throw e;
    }
    return p.then(
      (v) => {
        end();
        return v;
      },
      (e: unknown) => {
        end();
        throw e;
      },
    );
  };
}

/** Registers the doorway on a Dexie database (before it is opened). Never throws: a database that cannot take it simply goes untimed. */
export function installStorageTiming(db: Pick<Dexie, 'use'>): void {
  try {
    const mw: Middleware<DBCore> = {
      stack: 'dbcore',
      name: 'cc-storage-timing',
      create(down: DBCore): DBCore {
        return {
          ...down,
          table(name: string): DBCoreTable {
            const t = down.table(name);
            const read = kindOf(name, false);
            return {
              ...t,
              get: timed(read, t.get.bind(t), name),
              getMany: timed(read, t.getMany.bind(t), name),
              query: timed(read, t.query.bind(t), name),
              count: timed(read, t.count.bind(t), name),
              openCursor: timed(read, t.openCursor.bind(t), name),
              mutate: timed('writing', t.mutate.bind(t), name),
            };
          },
        };
      },
    };
    db.use(mw);
  } catch {
    /* untimed */
  }
}
