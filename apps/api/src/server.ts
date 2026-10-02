import 'dotenv/config';
import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createDb } from './db/node.js';
import { runMigrations } from './db/migrate.js';
import { createApp } from './app.js';
import { ConsoleMailer, ResendMailer } from './services/mailer.js';
import { LocalFileStorage } from './services/filesNode.js';
import { MemoryCache } from './services/cache.js';
import { ensureDevAccounts } from './services/devAccounts.js';

const config = loadConfig();
const dbHandle = await createDb(config.DATABASE_URL);

if (config.NODE_ENV !== 'production') {
  await runMigrations(dbHandle);
  await ensureDevAccounts(dbHandle.db);
}

const mailer = config.RESEND_API_KEY ? new ResendMailer(config.RESEND_API_KEY, config.MAIL_FROM) : new ConsoleMailer();

const app = createApp({ db: dbHandle.db, mailer, config, storage: new LocalFileStorage(config.UPLOAD_DIR), cache: new MemoryCache(), now: () => Date.now() });

const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`CaseCapture API listening on http://localhost:${info.port}`);
});

async function shutdown() {
  server.close();
  await dbHandle.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
