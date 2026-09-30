import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import type { DbHandle } from './client.js';
import { seedAppSettings, seedDevCatalog } from './seed.js';
import { seedRolePermissions } from '../services/permissions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../../drizzle');

interface JournalEntry {
  idx: number;
  tag: string;
}

/**
 * Apply the SQL files in `drizzle/` that have not run yet (each file is one atomic batch, recorded in
 * `_migrations`). This is for Node (local file, tests, a VPS). On Cloudflare the same files are applied by
 * `wrangler d1 migrations apply`.
 */
async function applyMigrationFiles(handle: DbHandle): Promise<void> {
  const { db } = handle;
  await db.run(sql`create table if not exists _migrations (tag text primary key, applied_at integer not null)`);
  const journal = JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] };
  const applied = new Set((await db.all<{ tag: string }>(sql`select tag from _migrations`)).map((r) => r.tag));
  for (const entry of [...journal.entries].sort((a, b) => a.idx - b.idx)) {
    if (applied.has(entry.tag)) continue;
    const statements = readFileSync(path.join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = [...statements.map((statement) => db.run(sql.raw(statement))), db.run(sql`insert into _migrations (tag, applied_at) values (${entry.tag}, ${Date.now()})`)];
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

/** Run pending SQL migrations, then idempotently seed default app_settings. */
export async function runMigrations(handle: DbHandle): Promise<void> {
  await applyMigrationFiles(handle);
  await seedAppSettings(handle);
  await seedRolePermissions(handle.db);
  // Sample catalogue and payment details are for development/tests only; production data is entered by the owner.
  if (process.env.NODE_ENV !== 'production') await seedDevCatalog(handle);
}

