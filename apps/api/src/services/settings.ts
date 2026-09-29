import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { appSettings } from '../db/schema.js';

export interface AppSettings {
  trialCases: number;
  countRule: 'export' | 'create';
  offlineGraceDays: number;
}

const DEFAULTS: AppSettings = {
  trialCases: 3,
  countRule: 'export',
  offlineGraceDays: 14,
};

async function getSetting(db: Db, key: string): Promise<unknown> {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return rows[0]?.value;
}

/** Read the app_settings row values used to build a licence card, falling back to defaults. */
export async function getAppSettings(db: Db): Promise<AppSettings> {
  const [trialCases, countRule, offlineGraceDays] = await Promise.all([
    getSetting(db, 'trial_cases'),
    getSetting(db, 'count_rule'),
    getSetting(db, 'offline_grace_days'),
  ]);
  return {
    trialCases: typeof trialCases === 'number' ? trialCases : DEFAULTS.trialCases,
    countRule: countRule === 'export' || countRule === 'create' ? countRule : DEFAULTS.countRule,
    offlineGraceDays: typeof offlineGraceDays === 'number' ? offlineGraceDays : DEFAULTS.offlineGraceDays,
  };
}
