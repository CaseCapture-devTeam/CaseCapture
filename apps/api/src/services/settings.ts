import { eq } from 'drizzle-orm';
import type { LicenceClaims } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { appSettings } from '../db/schema.js';

export interface AppSettings {
  trialCases: number;
  countRule: 'export' | 'create';
  offlineGraceDays: number;
  trialFeatures: LicenceClaims['features'];
}

const DEFAULTS: AppSettings = {
  trialCases: 3,
  countRule: 'export',
  offlineGraceDays: 14,
  trialFeatures: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
};

const FORMATS = ['pptx', 'pdf', 'html'] as const;

/** Validate a stored features JSON value; anything malformed falls back to the defaults. */
export function parseFeatures(value: unknown, fallback: LicenceClaims['features']): LicenceClaims['features'] {
  if (typeof value !== 'object' || value === null) return fallback;
  const v = value as Record<string, unknown>;
  const formats = Array.isArray(v.formats) ? FORMATS.filter((f) => (v.formats as unknown[]).includes(f)) : fallback.formats;
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
  return {
    formats: [...formats],
    watermark: bool(v.watermark, fallback.watermark),
    branding: bool(v.branding, fallback.branding),
    driveBackup: bool(v.driveBackup, fallback.driveBackup),
    templates: bool(v.templates, fallback.templates),
  };
}

async function getSetting(db: Db, key: string): Promise<unknown> {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return rows[0]?.value;
}

/** Read the app_settings row values used to build a licence card, falling back to defaults. */
export async function getAppSettings(db: Db): Promise<AppSettings> {
  const [trialCases, countRule, offlineGraceDays, trialFeatures] = await Promise.all([
    getSetting(db, 'trial_cases'),
    getSetting(db, 'count_rule'),
    getSetting(db, 'offline_grace_days'),
    getSetting(db, 'trial_features'),
  ]);
  return {
    trialCases: typeof trialCases === 'number' ? trialCases : DEFAULTS.trialCases,
    countRule: countRule === 'export' || countRule === 'create' ? countRule : DEFAULTS.countRule,
    offlineGraceDays: typeof offlineGraceDays === 'number' ? offlineGraceDays : DEFAULTS.offlineGraceDays,
    trialFeatures: parseFeatures(trialFeatures, DEFAULTS.trialFeatures),
  };
}
