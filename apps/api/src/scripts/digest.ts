import 'dotenv/config';
import { loadConfig } from '../config.js';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';
import { buildDigest } from '../services/insightsDigest.js';

/**
 * Prints the weekly Insights e-mail for the LOCAL database, for a manual check (nothing is sent, nothing is written except the migrations).
 *   npm run digest:print -w @casecapture/api            the plain-text version
 *   npm run digest:print -w @casecapture/api -- --html  the HTML version
 */
const config = loadConfig();
const handle = await createDb(config.DATABASE_URL);
await runMigrations(handle);
const digest = await buildDigest(handle.db, Date.now(), config.APP_URL);
console.log(`Subject: ${digest.subject}${digest.empty ? '  (no sentence applies: the calm line is shown)' : ''}\n`);
console.log(process.argv.includes('--html') ? digest.html : digest.text);
await handle.close();
