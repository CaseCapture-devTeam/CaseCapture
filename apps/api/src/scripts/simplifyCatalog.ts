import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { loadConfig } from '../config.js';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';
import { applySimplifyCatalog, simplifyCatalogStatements } from '../services/simplifyCatalog.js';

/**
 * One-off: bring the catalogue to the Egypt prices (Credits 20 EGP per case, Basic and Pro plans). Safe to run twice.
 *   Local database (DATABASE_URL):   npm run catalog:simplify -w @casecapture/api
 *   Cloudflare D1 (preview or prod): npm run catalog:simplify -w @casecapture/api -- --remote <out.sql>
 *     writes the SQL file only; apply it with `wrangler d1 execute <db> --remote [--env preview] --file <out.sql>`, then delete it.
 */
const args = process.argv.slice(2);
const remoteAt = args.indexOf('--remote');

if (remoteAt >= 0) {
  const out = args[remoteAt + 1];
  if (!out || out.startsWith('--')) throw new Error('Usage: simplifyCatalog.ts --remote <out.sql>');
  const lines = simplifyCatalogStatements(Date.now());
  writeFileSync(out, lines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${lines.length} statements to ${out}. Apply with wrangler d1 execute (see docs/DEPLOY-CLOUDFLARE.md).`);
} else {
  const config = loadConfig();
  const handle = await createDb(config.DATABASE_URL);
  await runMigrations(handle);
  await applySimplifyCatalog(handle.db, Date.now());
  await handle.close();
  console.log('Catalogue set to the Egypt prices: Basic 150 EGP / 10 cases, Pro 300 EGP / 25 cases, other plans archived, all packs removed, credits 20 EGP per case.');
}
