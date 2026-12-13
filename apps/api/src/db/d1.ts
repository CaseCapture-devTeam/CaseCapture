import { drizzle } from 'drizzle-orm/d1';
import type { Db } from './client.js';
import * as schema from './schema.js';
import { currentD1Budget, D1Budget, D1BudgetExceededError } from '../lib/d1Budget.js';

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
 * What the usage meter hears about every statement that ran: was it a write, how many rows did D1 say it read and wrote. D1 reports the rows in the `meta` of a result;
 * a plain list read (`raw()`) has no `meta`, so there `rowsRead` is the number of rows returned (a minimum). Never carries the SQL text or any value.
 */
export type D1UsageHook = (op: { write: boolean; rowsRead: number; rowsWritten: number }) => void;

const WRITE_RE = /^\s*(insert|update|delete|replace|create|drop|alter)\b/i;
const isWriteSql = (sqlText: string): boolean => WRITE_RE.test(sqlText);

const metaNumber = (result: unknown, key: 'rows_read' | 'rows_written'): number => {
  const value = (result as { meta?: Record<string, unknown> } | null | undefined)?.meta?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

/** A prepared statement that reports to the hook after it ran; everything else passes straight through. */
function observed(stmt: unknown, sqlText: string, hook: D1UsageHook): unknown {
  const write = isWriteSql(sqlText);
  const target = stmt as Record<string, (...args: unknown[]) => unknown>;
  const report = (rowsRead: number, rowsWritten: number) => {
    try {
      hook({ write, rowsRead, rowsWritten });
    } catch {
      // the meter must never break a query
    }
  };
  return new Proxy(target, {
    get(obj, prop) {
      const value = obj[prop as string];
      if (typeof value !== 'function') return value;
      if (prop === 'all' || prop === 'run') {
        return async (...args: unknown[]) => {
          const result = await value.apply(obj, args);
          report(metaNumber(result, 'rows_read'), metaNumber(result, 'rows_written'));
          return result;
        };
      }
      if (prop === 'raw') {
        return async (...args: unknown[]) => {
          const result = await value.apply(obj, args);
          report(Array.isArray(result) ? result.length : 0, 0);
          return result;
        };
      }
      if (prop === 'first') {
        return async (...args: unknown[]) => {
          const result = await value.apply(obj, args);
          report(result == null ? 0 : 1, 0);
          return result;
        };
      }
      // bind() returns the statement to run: keep watching it
      if (prop === 'bind') return (...args: unknown[]) => observed(value.apply(obj, args), sqlText, hook);
      return value.bind(obj);
    },
  });
}

/**
 * The `Db` for Cloudflare D1. drizzle's own D1 `batch` cannot take hand-written SQL (`db.run(sql...)`, which the
 * guards and the quota statement use), so `batch` is replaced by one that turns every item - builder or raw SQL - into
 * a prepared statement and sends them to D1's atomic `batch`. `meter` counts the calls (for the free-plan limit of
 * 50 D1 calls per request). `usage` (optional, the usage meter) hears about every statement and its row counts; without it nothing changes.
 */
export function createD1Db(d1: D1Like, meter: D1Meter = { calls: 0 }, usage?: D1UsageHook): Db {
  const budget = meter instanceof D1Budget ? meter : new D1Budget(meter.calls || 1000, 'off', 30);
  let batching = false;
  const counted: D1Like = {
    prepare(sqlText) {
      if (!batching) {
        meter.calls += 1;
        const activeBudget = currentD1Budget() ?? budget;
        if (activeBudget.mode === 'enforce' && meter.calls > activeBudget.limit) throw new D1BudgetExceededError(meter.calls, activeBudget.limit);
        activeBudget.calls = meter.calls;
        activeBudget.exceeded = activeBudget.exceeded || meter.calls > activeBudget.limit;
      }
      const stmt = d1.prepare(sqlText);
      return usage ? (observed(stmt, sqlText, usage) as typeof stmt) : stmt;
    },
    batch: (statements) => d1.batch(statements),
  };
  const db = drizzle(counted as Parameters<typeof drizzle>[0], { schema });
  (db as unknown as { batch: unknown }).batch = async (items: { _prepare(): { getQuery(): { sql: string; params: unknown[] } } }[]) => {
    batching = true;
    let statements: unknown[];
    const sqls: string[] = [];
    try {
      statements = items.map((item) => {
        const query = item._prepare().getQuery();
        sqls.push(query.sql);
        return d1.prepare(query.sql).bind(...query.params);
      });
    } finally {
      batching = false;
    }
    meter.calls += 1;
    const activeBudget = currentD1Budget() ?? budget;
    if (activeBudget.mode === 'enforce' && meter.calls > activeBudget.limit) throw new D1BudgetExceededError(meter.calls, activeBudget.limit);
    activeBudget.calls = meter.calls;
    activeBudget.exceeded = activeBudget.exceeded || meter.calls > activeBudget.limit;
    const results = await d1.batch(statements);
    if (usage) {
      results.forEach((result, i) => {
        try {
          usage({ write: isWriteSql(sqls[i] ?? ''), rowsRead: metaNumber(result, 'rows_read'), rowsWritten: metaNumber(result, 'rows_written') });
        } catch {
          // the meter must never break a query
        }
      });
    }
    return results;
  };
  return db as unknown as Db;
}
