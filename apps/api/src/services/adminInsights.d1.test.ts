import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { describe, expect, it } from 'vitest';
import { createD1Db, type D1Meter } from '../db/d1.js';
import type { DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';
import { NOW, seedInsightsFixture } from '../test/insightsFixture.js';
import { getInsights } from './adminInsights.js';

type D1Arg = Parameters<typeof createD1Db>[0];

/**
 * A stand-in for a Cloudflare D1 binding, backed by an in-memory SQLite. It answers the way D1 does: `prepare().bind()`
 * statements, `all()` giving `{ results: [rows] }`, and `batch()` giving ONE result object per statement.
 */
function fakeD1(client: Client): D1Arg {
  const rowsOf = (rs: { columns: string[]; rows: ArrayLike<unknown>[] }) => rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
  const statement = (sql: string, params: unknown[] = []) => ({
    sql,
    params,
    bind: (...p: unknown[]) => statement(sql, p),
    all: async () => ({ results: rowsOf(await client.execute({ sql, args: params as never[] })), success: true, meta: {} }),
    raw: async () => (await client.execute({ sql, args: params as never[] })).rows.map((r) => Array.from(r)),
    run: async () => {
      await client.execute({ sql, args: params as never[] });
      return { results: [], success: true, meta: {} };
    },
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: unknown[]) => {
      const list = statements as ReturnType<typeof statement>[];
      const results = await client.batch(list.map((s) => ({ sql: s.sql, args: s.params as never[] })));
      return results.map((rs) => ({ results: rowsOf(rs), success: true, meta: {} }));
    },
  } as unknown as D1Arg;
}

describe('Insights on the Cloudflare D1 path', () => {
  it('gives the same answer as on libsql, in exactly two D1 calls (settings, then one batch of every aggregate)', async () => {
    const client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    const db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    await seedInsightsFixture(db);

    const meter: D1Meter = { calls: 0 };
    const d1 = createD1Db(fakeD1(client), meter);

    const viaLibsql = await getInsights(db, NOW, 90);
    meter.calls = 0;
    const viaD1 = await getInsights(d1, NOW, 90);

    expect(viaD1).toEqual(viaLibsql);
    expect(viaD1.totals.dentists).toBe(20);
    expect(viaD1.opportunities.map((o) => o.count)).toEqual([2, 1, 1, 2, 2, 2]);
    // Cloudflare's free plan allows about 50 D1 calls per request (a whole batch is one call)
    expect(meter.calls).toBe(2);
    client.close();
  });
});
