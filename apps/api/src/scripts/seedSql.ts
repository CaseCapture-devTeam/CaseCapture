import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';
import { ensureDevAccounts } from '../services/devAccounts.js';

/**
 * Writes a SQL file that seeds a Cloudflare D1 database: default settings, role permissions, the sample catalogue
 * (plans, pack, payment details) and the two test accounts (owner + demo dentist, passwords from apps/api/.env, stored
 * only as Argon2 hashes). For TEST environments (preview). Usage: tsx src/scripts/seedSql.ts <out.sql>
 * Existing settings/catalogue rows are kept; the test accounts get their password reset to the .env value.
 */
const out = process.argv[2];
if (!out) throw new Error('Usage: seedSql.ts <out.sql>');

const literal = (v: unknown): string => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

const handle = await createDb(':memory:');
await runMigrations(handle); // also seeds settings, role permissions and the sample catalogue
await ensureDevAccounts(handle.db);

const lines: string[] = [];
for (const table of ['app_settings', 'role_permissions', 'plans', 'packs', 'users']) {
  const rows = await handle.db.all<Record<string, unknown>>(sql.raw(`select * from ${table}`));
  for (const raw of rows) {
    const row = { ...raw };
    const cols = Object.keys(row);
    const values = cols.map((c) => literal(row[c])).join(', ');
    const names = cols.map((c) => `"${c}"`).join(', ');
    if (table === 'users') {
      lines.push(
        `INSERT INTO users (${names}) VALUES (${values}) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role, status = 'active', email_verified_at = coalesce(users.email_verified_at, excluded.email_verified_at);`,
      );
    } else {
      lines.push(`INSERT OR IGNORE INTO ${table} (${names}) VALUES (${values});`);
    }
  }
}
writeFileSync(out, lines.join('\n') + '\n', 'utf8');
console.log(`Wrote ${lines.length} statements.`);
await handle.close();
