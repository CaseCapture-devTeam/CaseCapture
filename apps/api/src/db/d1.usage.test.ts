import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createD1Db, type D1UsageHook } from './d1.js';

type Op = Parameters<D1UsageHook>[0];

/** A D1 binding that answers like Cloudflare's: `meta.rows_read` / `meta.rows_written` on `all`, `run` and every batch entry; `raw` has no meta. */
function stubD1(meta = { rows_read: 7, rows_written: 3 }) {
  const statement = (sqlText: string, params: unknown[] = []) => ({
    sqlText,
    params,
    bind: (...p: unknown[]) => statement(sqlText, p),
    all: async () => ({ results: [{ n: 1 }], success: true, meta }),
    run: async () => ({ results: [], success: true, meta }),
    raw: async () => [[1], [2]],
  });
  return {
    prepare: (sqlText: string) => statement(sqlText),
    batch: async (statements: unknown[]) => statements.map(() => ({ results: [], success: true, meta })),
  };
}

describe('the usage hook of the D1 database', () => {
  it('is silent without a hook and changes nothing for the call counter', async () => {
    const calls = { calls: 0 };
    const db = createD1Db(stubD1() as never, calls);
    await db.all(sql`select 1`);
    await db.run(sql`update t set a = 1`);
    expect(calls.calls).toBe(2);
  });

  it('reports a read (rows from D1 meta) and a write (rows written) per statement', async () => {
    const seen: Op[] = [];
    const db = createD1Db(stubD1() as never, { calls: 0 }, (op) => seen.push(op));
    await db.all(sql`select a from t`);
    await db.run(sql`insert into t (a) values (${1})`);
    await db.run(sql`  UPDATE t set a = 2`);
    await db.run(sql`with x as (select 1) select * from x`);
    expect(seen).toEqual([
      { write: false, rowsRead: 7, rowsWritten: 3 },
      { write: true, rowsRead: 7, rowsWritten: 3 },
      { write: true, rowsRead: 7, rowsWritten: 3 },
      { write: false, rowsRead: 7, rowsWritten: 3 },
    ]);
  });

  it('counts the rows of a list read that has no meta as the rows returned (a minimum)', async () => {
    const seen: Op[] = [];
    const db = createD1Db(stubD1() as never, { calls: 0 }, (op) => seen.push(op));
    // drizzle reads selected columns with raw()
    await db.select({ n: sql<number>`1` }).from(sql`(select 1) as t`);
    expect(seen).toEqual([{ write: false, rowsRead: 2, rowsWritten: 0 }]);
  });

  it('reports every statement of a batch with its own kind, and a batch is still ONE call', async () => {
    const seen: Op[] = [];
    const calls = { calls: 0 };
    const db = createD1Db(stubD1({ rows_read: 4, rows_written: 1 }) as never, calls, (op) => seen.push(op));
    await db.batch([db.run(sql`select 1`), db.run(sql`insert into t (a) values (1)`), db.run(sql`delete from t`)] as never);
    expect(calls.calls).toBe(1);
    expect(seen.map((s) => s.write)).toEqual([false, true, true]);
    expect(seen.every((s) => s.rowsRead === 4 && s.rowsWritten === 1)).toBe(true);
  });

  it('never lets a failing hook break a query', async () => {
    const db = createD1Db(stubD1() as never, { calls: 0 }, () => {
      throw new Error('meter bug');
    });
    await expect(db.run(sql`select 1`)).resolves.toBeDefined();
    await expect(db.batch([db.run(sql`select 1`)] as never)).resolves.toBeDefined();
  });
});
