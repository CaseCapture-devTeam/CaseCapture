import { eq } from 'drizzle-orm';
import type { LicenceClaims, PaymentInstructions } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { appSettings } from '../db/schema.js';

/** Public path of a stored QR image (served without a login by GET /v1/public/files/:id). */
export const QR_PUBLIC_PATH = '/v1/public/files';
export const qrUrlFor = (qrFileId: string | null): string | null => (qrFileId ? `${QR_PUBLIC_PATH}/${qrFileId}` : null);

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
  trialFeatures: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true },
};

/** The free-trial case limit used when the owner has not set one. */
export const DEFAULT_TRIAL_CASES = DEFAULTS.trialCases;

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

export async function getSetting(db: Db, key: string): Promise<unknown> {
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

const EMPTY_PAYMENT_INSTRUCTIONS: PaymentInstructions = {
  instapay: { ipa: '', link: '', holder: '', number: '', qrUrl: null },
  vodafone_cash: { number: '', holder: '' },
  note_en: '',
  note_ar: '',
};

/** How dentists pay (InstaPay address, Vodafone Cash number...). Malformed or missing values fall back to blanks. */
export async function getPaymentInstructions(db: Db): Promise<PaymentInstructions> {
  const raw = await getSetting(db, 'payment_instructions');
  if (typeof raw !== 'object' || raw === null) return EMPTY_PAYMENT_INSTRUCTIONS;
  const v = raw as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  const obj = (x: unknown) => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {});
  const ip = obj(v.instapay);
  const vc = obj(v.vodafone_cash);
  return {
    instapay: { ipa: str(ip.ipa), link: str(ip.link), holder: str(ip.holder), number: str(ip.number), qrUrl: qrUrlFor(typeof ip.qrFileId === 'string' ? ip.qrFileId : null) },
    vodafone_cash: { number: str(vc.number), holder: str(vc.holder) },
    note_en: str(v.note_en),
    note_ar: str(v.note_ar),
  };
}

/** The batch statement that saves one setting (insert or replace). */
export function setSettingStmt(db: Db, key: string, value: unknown, now: number) {
  return db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date(now) })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date(now) } });
}
