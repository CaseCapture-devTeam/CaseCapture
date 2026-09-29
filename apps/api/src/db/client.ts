import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzleNodePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

/** The query surface shared by a database and a transaction (what services need inside `transaction`). */
export type DbExecutor = Pick<NodePgDatabase<typeof schema>, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export interface DbHandle {
  db: Db;
  kind: 'pglite' | 'pg';
  close: () => Promise<void>;
}

/**
 * Create a database connection. When `databaseUrl` is unset or starts with
 * "pglite:", a bundled PGlite (in-process Postgres) is used — a real
 * on-disk (or in-memory) database with no install step, for dev and tests.
 * Otherwise `databaseUrl` is used with the `pg` driver.
 */
export function createDb(databaseUrl: string | undefined): DbHandle {
  if (!databaseUrl || databaseUrl.startsWith('pglite:')) {
    const dataDir = databaseUrl ? databaseUrl.slice('pglite:'.length) : './.data/pglite';
    const inMemory = dataDir === ':memory:' || dataDir === '';
    if (!inMemory) mkdirSync(dataDir, { recursive: true });
    const client = new PGlite(inMemory ? undefined : dataDir);
    const db = drizzlePglite({ client, schema });
    return { db, kind: 'pglite', close: () => client.close() };
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzleNodePg({ client: pool, schema });
  return { db, kind: 'pg', close: () => pool.end() };
}
