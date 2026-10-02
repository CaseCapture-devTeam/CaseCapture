import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from './schema.js';

/**
 * The one database type every service uses. Both drivers satisfy it:
 * - Node (development, tests, a VPS): `drizzle-orm/libsql` over a SQLite file or memory (see `node.ts`)
 * - Cloudflare Workers: `drizzle-orm/d1`
 *
 * There are NO interactive transactions (D1 has none). Multi-step writes go through `db.batch([...])`, which is
 * atomic on both drivers; see `atomic.ts` for the pattern.
 */
export type Db = BaseSQLiteDatabase<'async', any, typeof schema> & Pick<LibSQLDatabase<typeof schema>, 'batch'>;

export interface DbHandle {
  db: Db;
  kind: 'libsql' | 'd1';
  /** The raw libsql client (Node only; tests wrap it as a fake Cloudflare D1). */
  client?: unknown;
  close: () => Promise<void>;
}
