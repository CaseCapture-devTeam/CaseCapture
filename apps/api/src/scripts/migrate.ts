import { loadConfig } from '../config.js';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';

const config = loadConfig();
const handle = createDb(config.DATABASE_URL);
await runMigrations(handle);
await handle.close();
console.log('Migrations applied.');
