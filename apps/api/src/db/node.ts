import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import type { DbHandle } from './client.js';
import * as schema from './schema.js';

export const DEFAULT_DATABASE_URL = 'file:./.data/dev.db';

/** `file:x.db`, a bare path, `:memory:` and `libsql:`/`http(s):` URLs are all accepted. */
function toLibsqlUrl(databaseUrl: string): { url: string; file: string | null } {
  if (databaseUrl === ':memory:') return { url: ':memory:', file: null };
  if (/^(libsql|https?|wss?):/i.test(databaseUrl)) return { url: databaseUrl, file: null };
  const file = databaseUrl.replace(/^file:/i, '');
  return { url: `file:${file}`, file };
}

/**
 * Open a SQLite database for Node: a file (development and a VPS) or `:memory:` (tests).
 * Turns on foreign-key checks, which SQLite leaves off by default (D1 has them on).
 */
export async function createDb(databaseUrl: string | undefined): Promise<DbHandle> {
  const { url, file } = toLibsqlUrl(databaseUrl || DEFAULT_DATABASE_URL);
  if (file) mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const client = createClient({ url });
  await client.execute('PRAGMA foreign_keys = ON');
  if (file) {
    await client.execute('PRAGMA journal_mode = WAL');
    await client.execute('PRAGMA busy_timeout = 5000');
  }
  const db = drizzle(client, { schema });
  return { db, kind: 'libsql', client, close: async () => client.close() };
}
