import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator';
import type { DbHandle } from './client.js';
import { appSettings } from './schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../../drizzle');

/** Run pending SQL migrations, then idempotently seed default app_settings. */
export async function runMigrations(handle: DbHandle): Promise<void> {
  if (handle.kind === 'pglite') {
    await migratePglite(handle.db as Parameters<typeof migratePglite>[0], { migrationsFolder: MIGRATIONS_FOLDER });
  } else {
    await migrateNodePg(handle.db as Parameters<typeof migrateNodePg>[0], { migrationsFolder: MIGRATIONS_FOLDER });
  }
  await seedAppSettings(handle);
}

const DEFAULT_SETTINGS: Record<string, unknown> = {
  trial_cases: 3,
  count_rule: 'export',
  offline_grace_days: 14,
  trial_features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
};

async function seedAppSettings(handle: DbHandle): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await handle.db
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoNothing({ target: appSettings.key });
  }
}
