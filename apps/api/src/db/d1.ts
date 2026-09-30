import { drizzle } from 'drizzle-orm/d1';
import type { Db } from './client.js';
import * as schema from './schema.js';

/** The part of a D1 database binding that we use (so no Workers types are needed). */
interface D1Like {
  prepare(sql: string): { bind(...params: unknown[]): unknown };
  batch(statements: unknown[]): Promise<unknown[]>;
}

export interface D1Meter {
  /** D1 calls since the last reset; a whole `batch` counts as ONE call (that is what Cloudflare's per-request limit counts). */
  calls: number;
}

/**
 * The `Db` for Cloudflare D1. drizzle's own D1 `batch` cannot take hand-written SQL (`db.run(sql...)`, which the
 * guards and the quota statement use), so `batch` is replaced by one that turns every item - builder or raw SQL - into
 * a prepared statement and sends them to D1's atomic `batch`. `meter` counts the calls (for the free-plan limit of
 * 50 D1 calls per request).
 */
export function createD1Db(d1: D1Like, meter: D1Meter = { calls: 0 }): Db {
  let batching = false;
  const counted: D1Like = {
    prepare(sql) {
      if (!batching) meter.calls += 1;
      return d1.prepare(sql);
    },
    batch: (statements) => d1.batch(statements),
  };
  const db = drizzle(counted as Parameters<typeof drizzle>[0], { schema });
  (db as unknown as { batch: unknown }).batch = async (items: { _prepare(): { getQuery(): { sql: string; params: unknown[] } } }[]) => {
    batching = true;
    let statements: unknown[];
    try {
      statements = items.map((item) => {
        const query = item._prepare().getQuery();
        return d1.prepare(query.sql).bind(...query.params);
      });
    } finally {
      batching = false;
    }
    meter.calls += 1;
    return d1.batch(statements);
  };
  return db as unknown as Db;
}
