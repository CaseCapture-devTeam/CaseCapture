import { and, eq } from 'drizzle-orm';
import {
  DEFAULT_GLOBAL_FEATURES,
  SETTINGS_GROUPS,
  globalFeaturesSchema,
  maintenanceSettingsSchema,
  registrationSettingsSchema,
  supportSettingsSchema,
  type AppConfigResponse,
  type GlobalFeatures,
  type LegalInput,
  type LegalSettings,
  type MaintenanceSettings,
  type PaymentsSettings,
  type RegistrationSettings,
  type RulesSettings,
  type SettingsGroup,
  type SettingsResponse,
  type SupportSettings,
  type TrialSettings,
} from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { exec } from '../db/tx.js';
import { appSettings, files } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { getAppSettings, getPaymentInstructions, getSetting, qrUrlFor } from './settings.js';

/**
 * Owner-console settings (branch 6a): one reader/writer per group, plus the public config.
 * Every reader falls back to safe defaults when a stored value is missing or malformed.
 */

type Conn = Db | DbExecutor;

export const DEFAULT_REGISTRATION: RegistrationSettings = { open: true, emailVerificationRequired: false };
export const DEFAULT_SUPPORT: SupportSettings = { whatsapp: '', email: '', helpEn: '', helpAr: '' };
export const DEFAULT_MAINTENANCE: MaintenanceSettings = { active: false, messageEn: '', messageAr: '' };
export const DEFAULT_LEGAL: LegalSettings = { termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 1 };

/** Stored value merged over the defaults and validated; anything malformed falls back to the defaults. */
async function readMerged<T extends object>(conn: Conn, key: string, defaults: T, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } }): Promise<T> {
  const raw = await getSetting(conn, key);
  const merged = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...defaults, ...(raw as object) } : defaults;
  const parsed = schema.safeParse(merged);
  return parsed.success ? (parsed.data as T) : defaults;
}

export const getGlobalFeatures = (conn: Conn) => readMerged<GlobalFeatures>(conn, 'global_features', DEFAULT_GLOBAL_FEATURES, globalFeaturesSchema);
export const getRegistrationSettings = (conn: Conn) => readMerged<RegistrationSettings>(conn, 'registration', DEFAULT_REGISTRATION, registrationSettingsSchema);
export const getSupportSettings = (conn: Conn) => readMerged<SupportSettings>(conn, 'support', DEFAULT_SUPPORT, supportSettingsSchema);
export const getMaintenanceSettings = (conn: Conn) => readMerged<MaintenanceSettings>(conn, 'maintenance', DEFAULT_MAINTENANCE, maintenanceSettingsSchema);

export async function getLegalSettings(conn: Conn): Promise<LegalSettings> {
  const raw = await getSetting(conn, 'legal');
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  return {
    termsEn: str(v.termsEn),
    termsAr: str(v.termsAr),
    privacyEn: str(v.privacyEn),
    privacyAr: str(v.privacyAr),
    version: typeof v.version === 'number' && Number.isInteger(v.version) && v.version >= 1 ? v.version : 1,
  };
}

async function readPayments(conn: Conn): Promise<PaymentsSettings> {
  const raw = await getSetting(conn, 'payment_instructions');
  const base = await getPaymentInstructions(conn);
  const instapay = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).instapay : undefined;
  const qr = typeof instapay === 'object' && instapay !== null ? (instapay as Record<string, unknown>).qrFileId : undefined;
  return {
    instapay: { ipa: base.instapay.ipa, link: base.instapay.link, holder: base.instapay.holder, qrFileId: typeof qr === 'string' ? qr : null },
    vodafone_cash: base.vodafone_cash,
    note_en: base.note_en,
    note_ar: base.note_ar,
  };
}

async function readGroup(conn: Conn, group: SettingsGroup): Promise<unknown> {
  switch (group) {
    case 'payments':
      return readPayments(conn);
    case 'trial': {
      const s = await getAppSettings(conn as Db);
      return { cases: s.trialCases, features: s.trialFeatures } satisfies TrialSettings;
    }
    case 'rules': {
      const s = await getAppSettings(conn as Db);
      return { countRule: s.countRule, offlineGraceDays: s.offlineGraceDays } satisfies RulesSettings;
    }
    case 'features':
      return getGlobalFeatures(conn);
    case 'registration':
      return getRegistrationSettings(conn);
    case 'support':
      return getSupportSettings(conn);
    case 'legal':
      return getLegalSettings(conn);
    case 'maintenance':
      return getMaintenanceSettings(conn);
  }
}

/** One group's current value. */
export function getSettingsGroup(conn: Conn, group: SettingsGroup): Promise<unknown> {
  return readGroup(conn, group);
}

/** Every editable setting, grouped as the console shows them. */
export async function getSettingsResponse(conn: Conn): Promise<SettingsResponse> {
  const [payments, trial, rules, features, registration, support, legal, maintenance] = await Promise.all(SETTINGS_GROUPS.map((g) => readGroup(conn, g)));
  const p = payments as PaymentsSettings;
  return {
    payments: { ...p, instapay: { ...p.instapay, qrUrl: qrUrlFor(p.instapay.qrFileId) } },
    trial: trial as TrialSettings,
    rules: rules as RulesSettings,
    features: features as GlobalFeatures,
    registration: registration as RegistrationSettings,
    support: support as SupportSettings,
    legal: legal as LegalSettings,
    maintenance: maintenance as MaintenanceSettings,
  };
}

async function setSetting(conn: Conn, key: string, value: unknown, now: number): Promise<void> {
  await exec(conn)
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date(now) })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date(now) } });
}

/**
 * Save one settings group (already validated against its schema) and return what was stored.
 * The legal version goes up by one whenever any of the four texts changes. Payments: `qrFileId` must be a QR file we stored.
 */
export async function writeSettingsGroup(conn: Conn, group: SettingsGroup, input: unknown, now: number): Promise<unknown> {
  switch (group) {
    case 'payments': {
      const v = input as PaymentsSettings;
      if (v.instapay.qrFileId) {
        const [f] = await exec(conn)
          .select({ id: files.id })
          .from(files)
          .where(and(eq(files.id, v.instapay.qrFileId), eq(files.purpose, 'qr')))
          .limit(1);
        if (!f) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'instapay.qrFileId', code: 'qr_invalid' }]);
      }
      await setSetting(conn, 'payment_instructions', v, now);
      return v;
    }
    case 'trial': {
      const v = input as TrialSettings;
      await setSetting(conn, 'trial_cases', v.cases, now);
      await setSetting(conn, 'trial_features', v.features, now);
      return v;
    }
    case 'rules': {
      const v = input as RulesSettings;
      await setSetting(conn, 'count_rule', v.countRule, now);
      await setSetting(conn, 'offline_grace_days', v.offlineGraceDays, now);
      return v;
    }
    case 'features':
      await setSetting(conn, 'global_features', input, now);
      return input;
    case 'registration':
      await setSetting(conn, 'registration', input, now);
      return input;
    case 'support':
      await setSetting(conn, 'support', input, now);
      return input;
    case 'maintenance':
      await setSetting(conn, 'maintenance', input, now);
      return input;
    case 'legal': {
      const v = input as LegalInput;
      const current = await getLegalSettings(conn);
      const changed = v.termsEn !== current.termsEn || v.termsAr !== current.termsAr || v.privacyEn !== current.privacyEn || v.privacyAr !== current.privacyAr;
      const next: LegalSettings = { ...v, version: changed ? current.version + 1 : current.version };
      await setSetting(conn, 'legal', next, now);
      return next;
    }
  }
}

/** Public config for the app (no login): switches the owner controls plus support and legal info. */
export async function getPublicConfig(conn: Conn): Promise<AppConfigResponse> {
  const [registration, maintenance, support, legal, globalFeatures] = await Promise.all([
    getRegistrationSettings(conn),
    getMaintenanceSettings(conn),
    getSupportSettings(conn),
    getLegalSettings(conn),
    getGlobalFeatures(conn),
  ]);
  return {
    registrationOpen: registration.open,
    emailVerificationRequired: registration.emailVerificationRequired,
    maintenance,
    support,
    legalVersion: legal.version,
    globalFeatures,
  };
}

/** A copy of a group's value that is safe and small to keep in the audit log (legal texts become lengths + hashes). */
export async function auditSnapshot(group: SettingsGroup, value: unknown): Promise<unknown> {
  if (group !== 'legal') return value;
  const { createHash } = await import('node:crypto');
  const v = value as LegalSettings;
  const one = (text: string) => ({ length: text.length, sha256: createHash('sha256').update(text).digest('hex') });
  return { version: v.version, termsEn: one(v.termsEn), termsAr: one(v.termsAr), privacyEn: one(v.privacyEn), privacyAr: one(v.privacyAr) };
}
