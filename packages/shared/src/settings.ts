import { z } from 'zod';
import { isEmail, normalizePhone } from './phone.js';

/**
 * Owner-editable app settings, grouped as they appear in the console. One strict schema per group; the API
 * validates every PUT /v1/admin/settings/:group with the matching schema.
 */

export const SETTINGS_GROUPS = ['payments', 'trial', 'rules', 'features', 'registration', 'support', 'legal', 'maintenance', 'credits'] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

const text = (code: string, max: number) => z.string(code).trim().max(max, code);

const phoneOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .transform((value, ctx) => {
      if (value === '') return '';
      const normalized = normalizePhone(value);
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: code });
        return z.NEVER;
      }
      return normalized;
    });

const httpsUrlOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .max(300, code)
    .refine((value) => {
      if (value === '') return true;
      try {
        return new URL(value).protocol === 'https:';
      } catch {
        return false;
      }
    }, code);

const emailOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .max(200, code)
    .refine((value) => value === '' || isEmail(value), code);

export const paymentsSettingsSchema = z.strictObject({
  instapay: z.strictObject({
    ipa: text('ipa_invalid', 100),
    link: httpsUrlOrEmpty('link_invalid'),
    holder: text('holder_invalid', 100),
    /** An id returned by POST /v1/admin/settings/payments/qr (or null = no QR image). */
    qrFileId: z.uuid('qr_invalid').nullable(),
  }),
  vodafone_cash: z.strictObject({
    number: phoneOrEmpty('phone_invalid'),
    holder: text('holder_invalid', 100),
  }),
  note_en: text('note_invalid', 1000),
  note_ar: text('note_invalid', 1000),
});
export type PaymentsSettings = z.infer<typeof paymentsSettingsSchema>;

export const trialSettingsSchema = z.strictObject({
  cases: z.number('cases_invalid').int('cases_invalid').min(0, 'cases_invalid').max(1000, 'cases_invalid'),
  features: z.strictObject({
    formats: z.array(z.enum(['pptx', 'pdf', 'html'], 'format_invalid')).min(1, 'formats_invalid'),
    watermark: z.boolean('flag_invalid'),
    branding: z.boolean('flag_invalid'),
    driveBackup: z.boolean('flag_invalid'),
    templates: z.boolean('flag_invalid'),
  }),
});
export type TrialSettings = z.infer<typeof trialSettingsSchema>;

export const rulesSettingsSchema = z.strictObject({
  countRule: z.enum(['export', 'create'], 'count_rule_invalid'),
  offlineGraceDays: z.number('grace_invalid').int('grace_invalid').min(1, 'grace_invalid').max(60, 'grace_invalid'),
});
export type RulesSettings = z.infer<typeof rulesSettingsSchema>;

/** Global kill switches: turning one off disables the feature for every dentist, whatever their plan. */
export const globalFeaturesSchema = z.strictObject({
  ocr: z.boolean('flag_invalid'),
  htmlExport: z.boolean('flag_invalid'),
  templates: z.boolean('flag_invalid'),
  backup: z.boolean('flag_invalid'),
  driveBackup: z.boolean('flag_invalid'),
});
export type GlobalFeatures = z.infer<typeof globalFeaturesSchema>;
export const DEFAULT_GLOBAL_FEATURES: GlobalFeatures = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true };

export const registrationSettingsSchema = z.strictObject({
  open: z.boolean('flag_invalid'),
  emailVerificationRequired: z.boolean('flag_invalid'),
});
export type RegistrationSettings = z.infer<typeof registrationSettingsSchema>;

const hhmm = z.string('hours_invalid').regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hours_invalid');
const validTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** The in-app support chat: on/off, when staff are around (shown to dentists as the expected reply time) and how fast they usually answer. */
export const supportChatSchema = z.strictObject({
  enabled: z.boolean('flag_invalid'),
  hours: z
    .strictObject({
      /** 0 = Sunday ... 6 = Saturday. */
      days: z
        .array(z.number('workdays_invalid').int('workdays_invalid').min(0, 'workdays_invalid').max(6, 'workdays_invalid'), 'workdays_invalid')
        .max(7, 'workdays_invalid')
        .refine((d) => new Set(d).size === d.length, 'workdays_invalid'),
      from: hhmm,
      to: hhmm,
    })
    .refine((h) => h.from < h.to, { message: 'hours_invalid', path: ['to'] }),
  tz: z.string('tz_invalid').max(64, 'tz_invalid').refine(validTimeZone, 'tz_invalid'),
  replyMinutes: z.number('minutes_invalid').int('minutes_invalid').min(1, 'minutes_invalid').max(1440, 'minutes_invalid'),
});
export type SupportChatSettings = z.infer<typeof supportChatSchema>;

export const DEFAULT_SUPPORT_CHAT: SupportChatSettings = {
  enabled: true,
  // Sunday to Thursday is the Egyptian working week; 10:00 to 20:00 Cairo time.
  hours: { days: [0, 1, 2, 3, 4], from: '10:00', to: '20:00' },
  tz: 'Africa/Cairo',
  replyMinutes: 15,
};

export const supportSettingsSchema = z.strictObject({
  whatsapp: phoneOrEmpty('phone_invalid'),
  email: emailOrEmpty('email_invalid'),
  helpEn: text('help_invalid', 5000),
  helpAr: text('help_invalid', 5000),
  /** Older saved settings have no chat block: the defaults apply. */
  chat: supportChatSchema.default(DEFAULT_SUPPORT_CHAT),
});
export type SupportSettings = z.infer<typeof supportSettingsSchema>;

/** What the owner edits: the four texts (Markdown). The version is bumped by the server whenever a text changes. */
export const legalInputSchema = z.strictObject({
  termsEn: text('legal_invalid', 50_000),
  termsAr: text('legal_invalid', 50_000),
  privacyEn: text('legal_invalid', 50_000),
  privacyAr: text('legal_invalid', 50_000),
});
export type LegalInput = z.infer<typeof legalInputSchema>;
export interface LegalSettings extends LegalInput {
  version: number;
}

export const maintenanceSettingsSchema = z.strictObject({
  active: z.boolean('flag_invalid'),
  messageEn: text('message_invalid', 500),
  messageAr: text('message_invalid', 500),
});
export type MaintenanceSettings = z.infer<typeof maintenanceSettingsSchema>;

/** One bonus tier of the wallet: paying at least `pay` piasters in one top-up earns `bonus` piasters on top. */
export const creditsTierSchema = z.strictObject({
  pay: z.number('tier_invalid').int('tier_invalid').min(1, 'tier_invalid').max(100_000_000, 'tier_invalid'),
  bonus: z.number('tier_invalid').int('tier_invalid').min(0, 'tier_invalid').max(100_000_000, 'tier_invalid'),
});
export type CreditsTier = z.infer<typeof creditsTierSchema>;

/**
 * Pay-as-you-go wallet settings (all money in piasters). Tiers must be listed from the smallest to the largest `pay`,
 * with no two equal, so "the highest tier whose pay is at most the amount" is unambiguous.
 */
export const creditsSettingsSchema = z.strictObject({
  enabled: z.boolean('flag_invalid'),
  pricePerCase: z.number('price_invalid').int('price_invalid').min(1, 'price_invalid').max(10_000_000, 'price_invalid'),
  tiers: z
    .array(creditsTierSchema, 'tiers_invalid')
    .max(10, 'tiers_invalid')
    .refine((tiers) => tiers.every((t, i) => i === 0 || t.pay > tiers[i - 1]!.pay), 'tiers_invalid'),
  minTopup: z.number('min_topup_invalid').int('min_topup_invalid').min(100, 'min_topup_invalid').max(100_000_000, 'min_topup_invalid'),
  freeWindowDays: z.number('window_invalid').int('window_invalid').min(1, 'window_invalid').max(365, 'window_invalid'),
  photoChangeThresholdPct: z.number('threshold_invalid').int('threshold_invalid').min(1, 'threshold_invalid').max(100, 'threshold_invalid'),
});
export type CreditsSettings = z.infer<typeof creditsSettingsSchema>;

export const DEFAULT_CREDITS_SETTINGS: CreditsSettings = {
  enabled: true,
  pricePerCase: 500,
  tiers: [
    { pay: 10_000, bonus: 1_000 },
    { pay: 25_000, bonus: 4_000 },
    { pay: 50_000, bonus: 10_000 },
  ],
  minTopup: 5_000,
  freeWindowDays: 30,
  photoChangeThresholdPct: 50,
};

/** Body validators for PUT /v1/admin/settings/:group. */
export const settingsGroupSchemas = {
  payments: paymentsSettingsSchema,
  trial: trialSettingsSchema,
  rules: rulesSettingsSchema,
  features: globalFeaturesSchema,
  registration: registrationSettingsSchema,
  support: supportSettingsSchema,
  legal: legalInputSchema,
  maintenance: maintenanceSettingsSchema,
  credits: creditsSettingsSchema,
} as const;

/** Response of GET /v1/admin/settings. */
export interface SettingsResponse {
  payments: PaymentsSettings & { instapay: { qrUrl: string | null } };
  trial: TrialSettings;
  rules: RulesSettings;
  features: GlobalFeatures;
  registration: RegistrationSettings;
  support: SupportSettings;
  legal: LegalSettings;
  maintenance: MaintenanceSettings;
  credits: CreditsSettings;
}

/** Response of GET /v1/app-config (public, no login). */
export interface AppConfigResponse {
  registrationOpen: boolean;
  /** When true, /v1/sync answers 403 'email_unverified' until the dentist verifies their email. */
  emailVerificationRequired: boolean;
  maintenance: MaintenanceSettings;
  support: SupportSettings;
  legalVersion: number;
  globalFeatures: GlobalFeatures;
}

/** Response of GET /v1/legal/:doc (public). */
export interface LegalDocResponse {
  en: string;
  ar: string;
  version: number;
}
