import type { Client } from '@libsql/client';
import type { createD1Db } from '../db/d1.js';

export type D1Arg = Parameters<typeof createD1Db>[0];

/**
 * A stand-in for a Cloudflare D1 binding, backed by an in-memory SQLite. It answers the way D1 does: `prepare().bind()`
 * statements, `all()` giving `{ results: [rows] }`, and `batch()` giving ONE result object per statement.
 * Wrap it with `createD1Db(fakeD1(client), meter)` to count D1 calls (a whole batch is one call).
 */
export function fakeD1(client: Client): D1Arg {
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
