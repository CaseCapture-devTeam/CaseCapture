import { z } from 'zod';
import { isEmail, normalizePhone } from './phone.js';

/**
 * Owner-editable app settings, grouped as they appear in the console. One strict schema per group; the API
 * validates every PUT /v1/admin/settings/:group with the matching schema.
 */

export const SETTINGS_GROUPS = ['payments', 'trial', 'rules', 'features', 'registration', 'support', 'legal', 'maintenance'] as const;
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

export const supportSettingsSchema = z.strictObject({
  whatsapp: phoneOrEmpty('phone_invalid'),
  email: emailOrEmpty('email_invalid'),
  helpEn: text('help_invalid', 5000),
  helpAr: text('help_invalid', 5000),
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
