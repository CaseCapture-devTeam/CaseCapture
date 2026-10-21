import { and, eq, sql } from 'drizzle-orm';
import {
  DEFAULT_CREDITS_SETTINGS,
  DEFAULT_ENGAGEMENT_SETTINGS,
  DEFAULT_GLOBAL_FEATURES,
  DEFAULT_PATIENT_PAGES_MAX,
  DEFAULT_PATIENT_PAGE_FREE,
  DEFAULT_PATIENT_ENGINE_FREE,
  DEFAULT_PULSE_EVERY_MS,
  DEFAULT_SHARE_LINKS_TRIAL,
  DEFAULT_SHARE_LINKS_WALLET,
  DEFAULT_SUPPORT_CHAT,
  DEFAULT_TEAM_CASE_FREE,
  DEFAULT_VIDEO_FREE,
  SETTINGS_GROUPS,
  SHARE_LINKS_TRIAL_KEY,
  SHARE_LINKS_WALLET_KEY,
  SHARE_LINKS_MAX,
  SHARE_LINKS_MIN,
  creditsSettingsSchema,
  engagementSettingsSchema,
  globalFeaturesSchema,
  maintenanceSettingsSchema,
  registrationSettingsSchema,
  rulesSettingsSchema,
  supportSettingsSchema,
  type AppConfigResponse,
  type CreditsSettings,
  type EngagementSettings,
  type EngagementSettingsPut,
  type GlobalFeatures,
  type GlobalFeaturesPut,
  type LegalInput,
  type LegalSettings,
  type MaintenanceSettings,
  type PaymentsSettings,
  type PaymentsSettingsPut,
  type RegistrationSettings,
  type RulesSettings,
  type RulesSettingsPut,
  type SettingsGroup,
  type SettingsResponse,
  type SupportSettings,
  type TrialSettings,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, type BatchItem } from '../db/atomic.js';
import { appSettings, files } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { getAppSettings, getPaymentInstructions, getSetting, qrUrlFor } from './settings.js';
import { parsePaymentsAuto } from './rechargeAuto.js';

/**
 * Owner-console settings (branch 6a): one reader/writer per group, plus the public config.
 * Every reader falls back to safe defaults when a stored value is missing or malformed.
 */

type Conn = Db;

export const DEFAULT_REGISTRATION: RegistrationSettings = { open: true, emailVerificationRequired: false };
export const DEFAULT_SUPPORT: SupportSettings = { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: DEFAULT_SUPPORT_CHAT };
export const DEFAULT_MAINTENANCE: MaintenanceSettings = { active: false, messageEn: '', messageAr: '' };
export const DEFAULT_LEGAL: LegalSettings = { termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 1 };

/** Stored value merged over the defaults and validated; anything malformed falls back to the defaults. */
async function readMerged<T extends object>(conn: Conn, key: string, defaults: T, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } }): Promise<T> {
  const raw = await getSetting(conn, key);
  const merged = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...defaults, ...(raw as object) } : defaults;
  const parsed = schema.safeParse(merged);
  return parsed.success ? (parsed.data as T) : defaults;
}

/**
 * How often an open app asks the pulse (ms). Its own app_settings row, read on its own on purpose: adding it to `getAppSettings` would add a
 * database call to every licence, charge and sync. A missing or out-of-range stored value means the default.
 */
export async function getPulseEveryMs(conn: Conn): Promise<number> {
  const raw = await getSetting(conn, 'pulse_every_ms');
  return rulesSettingsSchema.shape.pulseEveryMs.safeParse(raw).success ? (raw as number) : DEFAULT_PULSE_EVERY_MS;
}

/** The app_settings key of the owner's rules.patientPagesMax: how many live patient pages one dentist may have at once. */
export const PATIENT_PAGES_MAX_KEY = 'patient_pages_max';

/** The stored value (already read from app_settings, possibly undefined) as a usable cap: a missing or out-of-range value means the default. Pure, so a caller that read the row inside a batch can use it. */
export function parsePatientPagesMax(raw: unknown): number {
  return rulesSettingsSchema.shape.patientPagesMax.safeParse(raw).success ? (raw as number) : DEFAULT_PATIENT_PAGES_MAX;
}

/**
 * How many live patient pages one dentist may have. Its own app_settings row, like the pulse, so it adds no database call anywhere else.
 * (The patient-page routes do not call this: they read the row inside their own single batch, see services/patientPages.ts.)
 */
export async function getPatientPagesMax(conn: Conn): Promise<number> {
  return parsePatientPagesMax(await getSetting(conn, PATIENT_PAGES_MAX_KEY));
}

/** The app_settings key of the owner's rules.patientPageFree: how many patient pages are free for every dentist (their first N). */
export const PATIENT_PAGE_FREE_KEY = 'patient_page_free';

/** The stored value (already read from app_settings, possibly undefined) as the number of free first pages: a missing or out-of-range value means the default. Pure. */
export function parsePatientPageFree(raw: unknown): number {
  return rulesSettingsSchema.shape.patientPageFree.safeParse(raw).success ? (raw as number) : DEFAULT_PATIENT_PAGE_FREE;
}

/** The same from the raw `app_settings.value` text of a select made inside a batch (JSON text such as `2`). */
export function patientPageFreeFromRow(raw: unknown): number {
  if (typeof raw !== 'string') return parsePatientPageFree(raw);
  try {
    return parsePatientPageFree(JSON.parse(raw));
  } catch {
    return DEFAULT_PATIENT_PAGE_FREE;
  }
}

/** How many patient pages are free for every dentist. Its own app_settings row, like the cap above, so it adds no database call to any other route. */
export async function getPatientPageFree(conn: Conn): Promise<number> {
  return parsePatientPageFree(await getSetting(conn, PATIENT_PAGE_FREE_KEY));
}

/** The app_settings key of the owner's rules.patientEngineFree: how many cases a dentist without Pro may use the patient engine on. */
export const PATIENT_ENGINE_FREE_KEY = 'patient_engine_free';

/** The stored value as the number of free engine cases: a missing or out-of-range value means the default. Pure. */
export function parsePatientEngineFree(raw: unknown): number {
  return rulesSettingsSchema.shape.patientEngineFree.safeParse(raw).success ? (raw as number) : DEFAULT_PATIENT_ENGINE_FREE;
}

/** How many cases a dentist without Pro may use the patient engine on. Its own app_settings row, so it adds no database call to any other route. */
export async function getPatientEngineFree(conn: Conn): Promise<number> {
  return parsePatientEngineFree(await getSetting(conn, PATIENT_ENGINE_FREE_KEY));
}

/** The app_settings key of the owner's rules.teamCaseFree: how many team cases are free for every dentist (their first N). */
export const TEAM_CASE_FREE_KEY = 'team_case_free';

/** The stored value (already read from app_settings, possibly undefined) as the number of free first team cases: a missing or out-of-range value means the default. Pure. */
export function parseTeamCaseFree(raw: unknown): number {
  return rulesSettingsSchema.shape.teamCaseFree.safeParse(raw).success ? (raw as number) : DEFAULT_TEAM_CASE_FREE;
}

/** The same from the raw `app_settings.value` text of a select made inside a batch (JSON text such as `2`). */
export function teamCaseFreeFromRow(raw: unknown): number {
  if (typeof raw !== 'string') return parseTeamCaseFree(raw);
  try {
    return parseTeamCaseFree(JSON.parse(raw));
  } catch {
    return DEFAULT_TEAM_CASE_FREE;
  }
}

/** How many team cases are free for every dentist. Its own app_settings row, like the patient page one, so it adds no database call to any other route. */
export async function getTeamCaseFree(conn: Conn): Promise<number> {
  return parseTeamCaseFree(await getSetting(conn, TEAM_CASE_FREE_KEY));
}

/** The app_settings key of the owner's rules.videoFree: how many case videos are free for every dentist (their first N). */
export const VIDEO_FREE_KEY = 'video_free';

/** The stored value (already read from app_settings, possibly undefined) as the number of free first case videos: a missing or out-of-range value means the default. Pure. */
export function parseVideoFree(raw: unknown): number {
  return rulesSettingsSchema.shape.videoFree.safeParse(raw).success ? (raw as number) : DEFAULT_VIDEO_FREE;
}

/** The same from the raw `app_settings.value` text of a select made inside a batch (JSON text such as `1`). */
export function videoFreeFromRow(raw: unknown): number {
  if (typeof raw !== 'string') return parseVideoFree(raw);
  try {
    return parseVideoFree(JSON.parse(raw));
  } catch {
    return DEFAULT_VIDEO_FREE;
  }
}

/** How many case videos are free for every dentist. Its own app_settings row, like the patient page and team case ones, so it adds no database call to any other route. */
export async function getVideoFree(conn: Conn): Promise<number> {
  return parseVideoFree(await getSetting(conn, VIDEO_FREE_KEY));
}

/** The trial's and the wallet-only dentist's number of live share links: their own app_settings rows (the SQL that enforces the number reads the same rows, see shareLimits.ts). A missing or out-of-range value means the default. */
export function parseShareLinks(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= SHARE_LINKS_MIN && raw <= SHARE_LINKS_MAX ? raw : fallback;
}
export async function getShareLinksTrial(conn: Conn): Promise<number> {
  return parseShareLinks(await getSetting(conn, SHARE_LINKS_TRIAL_KEY), DEFAULT_SHARE_LINKS_TRIAL);
}
export async function getShareLinksWallet(conn: Conn): Promise<number> {
  return parseShareLinks(await getSetting(conn, SHARE_LINKS_WALLET_KEY), DEFAULT_SHARE_LINKS_WALLET);
}

export const getGlobalFeatures = (conn: Conn) => readMerged<GlobalFeatures>(conn, 'global_features', DEFAULT_GLOBAL_FEATURES, globalFeaturesSchema);
export const getRegistrationSettings = (conn: Conn) => readMerged<RegistrationSettings>(conn, 'registration', DEFAULT_REGISTRATION, registrationSettingsSchema);
/** The stored support settings value (already read from app_settings) merged over the defaults; anything malformed falls back to the defaults. Pure, so a caller that read the row in a batch can use it. */
export function parseSupportSettings(raw: unknown): SupportSettings {
  const merged = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...DEFAULT_SUPPORT, ...(raw as object) } : DEFAULT_SUPPORT;
  const parsed = supportSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SUPPORT;
}
export const getSupportSettings = async (conn: Conn): Promise<SupportSettings> => parseSupportSettings(await getSetting(conn, 'support'));
/** Pay-as-you-go wallet settings (price per case, bonus tiers, free window...). Falls back to the defaults. */
export const getCreditsSettings = (conn: Conn) => readMerged<CreditsSettings>(conn, 'credits', DEFAULT_CREDITS_SETTINGS, creditsSettingsSchema);
/** Celebrations switch and loyalty levels. Falls back to the defaults. */
export const getEngagementSettings = (conn: Conn) => readMerged<EngagementSettings>(conn, 'engagement', DEFAULT_ENGAGEMENT_SETTINGS, engagementSettingsSchema);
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
    instapay: { ipa: base.instapay.ipa, link: base.instapay.link, holder: base.instapay.holder, number: base.instapay.number, qrFileId: typeof qr === 'string' ? qr : null },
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
      const [s, pulseEveryMs, patientPagesMax, patientPageFree, patientEngineFree, teamCaseFree, videoFree, shareLinksTrial, shareLinksWallet] = await Promise.all([getAppSettings(conn as Db), getPulseEveryMs(conn), getPatientPagesMax(conn), getPatientPageFree(conn), getPatientEngineFree(conn), getTeamCaseFree(conn), getVideoFree(conn), getShareLinksTrial(conn), getShareLinksWallet(conn)]);
      return { countRule: s.countRule, offlineGraceDays: s.offlineGraceDays, pulseEveryMs, patientPagesMax, patientPageFree, patientEngineFree, teamCaseFree, videoFree, shareLinksTrial, shareLinksWallet } satisfies RulesSettings;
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
    case 'credits':
      return getCreditsSettings(conn);
    case 'engagement':
      return getEngagementSettings(conn);
  }
}

/** One group's current value. */
export function getSettingsGroup(conn: Conn, group: SettingsGroup): Promise<unknown> {
  return readGroup(conn, group);
}

/** Every editable setting, grouped as the console shows them. */
export async function getSettingsResponse(conn: Conn): Promise<SettingsResponse> {
  const [payments, trial, rules, features, registration, support, legal, maintenance, credits, engagement] = await Promise.all(SETTINGS_GROUPS.map((g) => readGroup(conn, g)));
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
    credits: credits as CreditsSettings,
    engagement: engagement as EngagementSettings,
  };
}

/** The app_settings keys each group is stored under (used to guard a save against a concurrent save of the same group). */
const GROUP_KEYS: Record<SettingsGroup, string[]> = {
  payments: ['payment_instructions'],
  trial: ['trial_cases', 'trial_features'],
  rules: ['count_rule', 'offline_grace_days', 'pulse_every_ms', PATIENT_PAGES_MAX_KEY, PATIENT_PAGE_FREE_KEY, TEAM_CASE_FREE_KEY, VIDEO_FREE_KEY],
  features: ['global_features'],
  registration: ['registration'],
  support: ['support'],
  maintenance: ['maintenance'],
  legal: ['legal'],
  credits: ['credits'],
  engagement: ['engagement'],
};

/** The batch statement that saves one setting (insert or replace). */
export function setSettingStmt(db: Db, key: string, value: unknown, now: number) {
  return db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date(now) })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date(now) } });
}

/** Batch guards: every stored value of the group is exactly as it is now (nobody saved the group in between). */
export async function groupGuards(db: Db, group: SettingsGroup): Promise<BatchItem<'sqlite'>[]> {
  const guards: BatchItem<'sqlite'>[] = [];
  for (const key of GROUP_KEYS[group]) {
    const rows = await db.all<{ value: string }>(sql`select ${appSettings.value} as value from ${appSettings} where ${appSettings.key} = ${key}`);
    const text = rows[0]?.value ?? null;
    guards.push(guard(db, sql`(select ${appSettings.value} from ${appSettings} where ${appSettings.key} = ${key}) is ${text}`));
  }
  return guards;
}

export interface PreparedSettingsWrite {
  /** What will be stored (already validated by the caller against the group schema). */
  value: unknown;
  /** Batch items: first the guards ("the group is still as we read it"), then the writes. Put them in the caller's batch. */
  statements: BatchItem<'sqlite'>[];
}

/**
 * Work out the writes that save one settings group (already validated against its schema), without running them: the
 * caller adds them to its own atomic batch together with the audit row. The legal version goes up by one whenever any of
 * the four texts changes. Payments: `qrFileId` must be a QR file we stored.
 */
export async function prepareSettingsWrite(db: Db, group: SettingsGroup, input: unknown, now: number): Promise<PreparedSettingsWrite> {
  const statements: BatchItem<'sqlite'>[] = await groupGuards(db, group);
  const set = (key: string, value: unknown) => statements.push(setSettingStmt(db, key, value, now));

  switch (group) {
    case 'payments': {
      // A body without `instapay.number` (an older console tab that does not know it) keeps the stored number.
      const put = input as PaymentsSettingsPut;
      const number = put.instapay.number ?? (await getPaymentInstructions(db)).instapay.number;
      const v: PaymentsSettings = { ...put, instapay: { ...put.instapay, number } };
      if (v.instapay.qrFileId) {
        const [f] = await db
          .select({ id: files.id })
          .from(files)
          .where(and(eq(files.id, v.instapay.qrFileId), eq(files.purpose, 'qr')))
          .limit(1);
        if (!f) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'instapay.qrFileId', code: 'qr_invalid' }]);
      }
      set('payment_instructions', v);
      return { value: v, statements };
    }
    case 'trial': {
      const v = input as TrialSettings;
      set('trial_cases', v.cases);
      set('trial_features', v.features);
      return { value: v, statements };
    }
    case 'rules': {
      // A body without `pulseEveryMs`, `patientPagesMax`, `patientPageFree`, `teamCaseFree` or `videoFree` (an older console tab that does not know them) keeps the stored values.
      const v = input as RulesSettingsPut;
      const pulseEveryMs = v.pulseEveryMs ?? (await getPulseEveryMs(db));
      const patientPagesMax = v.patientPagesMax ?? (await getPatientPagesMax(db));
      const patientPageFree = v.patientPageFree ?? (await getPatientPageFree(db));
      const patientEngineFree = v.patientEngineFree ?? (await getPatientEngineFree(db));
      const teamCaseFree = v.teamCaseFree ?? (await getTeamCaseFree(db));
      const videoFree = v.videoFree ?? (await getVideoFree(db));
      const shareLinksTrial = v.shareLinksTrial ?? (await getShareLinksTrial(db));
      const shareLinksWallet = v.shareLinksWallet ?? (await getShareLinksWallet(db));
      const next: RulesSettings = { countRule: v.countRule, offlineGraceDays: v.offlineGraceDays, pulseEveryMs, patientPagesMax, patientPageFree, patientEngineFree, teamCaseFree, videoFree, shareLinksTrial, shareLinksWallet };
      set('count_rule', next.countRule);
      set('offline_grace_days', next.offlineGraceDays);
      if (v.pulseEveryMs !== undefined) set('pulse_every_ms', next.pulseEveryMs);
      if (v.patientPagesMax !== undefined) set(PATIENT_PAGES_MAX_KEY, next.patientPagesMax);
      if (v.patientPageFree !== undefined) set(PATIENT_PAGE_FREE_KEY, next.patientPageFree);
      if (v.patientEngineFree !== undefined) set(PATIENT_ENGINE_FREE_KEY, next.patientEngineFree);
      if (v.teamCaseFree !== undefined) set(TEAM_CASE_FREE_KEY, next.teamCaseFree);
      if (v.videoFree !== undefined) set(VIDEO_FREE_KEY, next.videoFree);
      if (v.shareLinksTrial !== undefined) set(SHARE_LINKS_TRIAL_KEY, next.shareLinksTrial);
      if (v.shareLinksWallet !== undefined) set(SHARE_LINKS_WALLET_KEY, next.shareLinksWallet);
      return { value: next, statements };
    }
    case 'features': {
      // A body without the keys added later (an older console tab that does not know them) keeps the stored values: it must not switch a default-on
      // feature back on after the owner turned it off, nor wipe the owner's choice.
      const v = input as GlobalFeaturesPut;
      const stored = v.journey === undefined || v.patientPage === undefined || v.teams === undefined || v.cycle === undefined || v.portfolio === undefined || v.portfolioIndexable === undefined || v.syncNotes === undefined ? await getGlobalFeatures(db) : null;
      const next: GlobalFeatures = {
        ...v,
        journey: v.journey ?? stored!.journey,
        patientPage: v.patientPage ?? stored!.patientPage,
        teams: v.teams ?? stored!.teams,
        cycle: v.cycle ?? stored!.cycle,
        portfolio: v.portfolio ?? stored!.portfolio ?? true,
        portfolioIndexable: v.portfolioIndexable ?? stored!.portfolioIndexable ?? false,
        syncNotes: v.syncNotes ?? stored!.syncNotes ?? true,
      };
      set('global_features', next);
      return { value: next, statements };
    }
    case 'registration':
      set('registration', input);
      return { value: input, statements };
    case 'support':
      set('support', input);
      return { value: input, statements };
    case 'maintenance':
      set('maintenance', input);
      return { value: input, statements };
    case 'credits':
      set('credits', input);
      return { value: input, statements };
    case 'engagement': {
      // A body without `streak` / `weeklyGoal` (an older console tab that does not know them) must not wipe what the owner chose: keep the stored values.
      const v = input as EngagementSettingsPut;
      const stored = v.streak === undefined || v.weeklyGoal === undefined ? await getEngagementSettings(db) : null;
      const next: EngagementSettings = { ...v, streak: v.streak ?? stored!.streak, weeklyGoal: v.weeklyGoal ?? stored!.weeklyGoal };
      set('engagement', next);
      return { value: next, statements };
    }
    case 'legal': {
      const v = input as LegalInput;
      const current = await getLegalSettings(db);
      const changed = v.termsEn !== current.termsEn || v.termsAr !== current.termsAr || v.privacyEn !== current.privacyEn || v.privacyAr !== current.privacyAr;
      const next: LegalSettings = { ...v, version: changed ? current.version + 1 : current.version };
      set('legal', next);
      return { value: next, statements };
    }
  }
}

/** Public config for the app (no login): switches the owner controls plus support and legal info. */
export async function getPublicConfig(conn: Conn, extra: { driveClientId?: string | null; readerAvailable?: (choice: 'workers_ai' | 'anthropic' | 'off') => boolean } = {}): Promise<AppConfigResponse> {
  const [registration, maintenance, support, legal, globalFeatures, engagement, pulseEveryMs, paymentsAuto] = await Promise.all([
    getRegistrationSettings(conn),
    getMaintenanceSettings(conn),
    getSupportSettings(conn),
    getLegalSettings(conn),
    getGlobalFeatures(conn),
    getEngagementSettings(conn),
    getPulseEveryMs(conn),
    getSetting(conn as Db, 'payments_auto'),
  ]);
  // The payment screenshot is read by an AI service on the server: the owner's switch is on AND a reader is available. Otherwise the app asks for the typed transaction id.
  const auto = parsePaymentsAuto(paymentsAuto);
  return {
    registrationOpen: registration.open,
    emailVerificationRequired: registration.emailVerificationRequired,
    maintenance,
    support,
    legalVersion: legal.version,
    globalFeatures,
    engagement,
    pulseEveryMs,
    driveClientId: extra.driveClientId ?? null,
    paymentsRead: auto.read && (extra.readerAvailable?.(auto.reader) ?? false),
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
