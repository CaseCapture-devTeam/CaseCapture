import 'dotenv/config';
import { loadConfig } from '../config.js';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';

const config = loadConfig();
const handle = await createDb(config.DATABASE_URL);
await runMigrations(handle);
await handle.close();
console.log('Migrations applied.');
