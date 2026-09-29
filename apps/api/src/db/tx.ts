import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Db, DbExecutor } from './client.js';
import type * as schema from './schema.js';

/** Run `fn` inside one database transaction (everything commits together or not at all). */
export function runTx<T>(db: Db, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return (db as NodePgDatabase<typeof schema>).transaction((tx) => fn(tx));
}

/** Serialise everything that changes one dentist's entitlement (sync ingest uses the same lock). */
export async function lockUser(tx: DbExecutor, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
}

/** Db and DbExecutor share the same query surface; a union of the two is not directly callable in TypeScript. */
export function exec(conn: Db | DbExecutor): DbExecutor {
  return conn as DbExecutor;
}

/** Rows of a raw `execute()` on either driver (node-postgres and PGlite both return `{ rows }`). */
export async function queryRows<T>(conn: Db | DbExecutor, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await exec(conn).execute(query)) as unknown as { rows: T[] };
  return result.rows;
}
