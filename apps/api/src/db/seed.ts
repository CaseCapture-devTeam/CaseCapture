import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import type { DbHandle } from './client.js';
import { appSettings, plans } from './schema.js';

/** Default settings and the development sample catalogue (no file access, so it also runs on Workers). */
const DEFAULT_SETTINGS: Record<string, unknown> = {
  trial_cases: 3,
  count_rule: 'export',
  offline_grace_days: 14,
  trial_features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
  global_features: DEFAULT_GLOBAL_FEATURES,
  registration: { open: true, emailVerificationRequired: false },
  support: { whatsapp: '', email: '', helpEn: '', helpAr: '' },
  legal: { termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 1 },
  maintenance: { active: false, messageEn: '', messageAr: '' },
};

export async function seedAppSettings(handle: Pick<DbHandle, 'db'>): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await handle.db
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoNothing({ target: appSettings.key });
  }
}

const ALL_FORMATS = ['pptx', 'pdf', 'html'];

/** The one plan of the simple catalogue (owner decision): 100 EGP per month for 15 cases, no yearly price. Shared with the catalogue-simplify script. */
export const MONTHLY_PLAN = {
  code: 'monthly',
  nameEn: 'Monthly',
  nameAr: 'شهري',
  descEn: '15 cases every month. Unused cases do not carry over.',
  descAr: '١٥ حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.',
  priceMonthly: 10_000,
  priceYearly: 0,
  casesPerMonth: 15,
  features: { formats: ALL_FORMATS, watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
  badge: null,
  sort: 1,
} as const;

const DEV_PAYMENT_INSTRUCTIONS = {
  instapay: { ipa: 'casecapture@instapay', link: '', holder: 'CaseCapture' },
  vodafone_cash: { number: '+201000000000', holder: 'CaseCapture' },
  note_en: 'SAMPLE payment details for development only - replace them before launch.',
  note_ar: 'بيانات دفع تجريبية للتطوير فقط - استبدلها قبل الإطلاق.',
};

/** Idempotent development seed: ONE sample plan (Monthly: 100 EGP for 15 cases), no packs, and sample payment instructions. */
export async function seedDevCatalog(handle: Pick<DbHandle, 'db'>): Promise<void> {
  await handle.db
    .insert(appSettings)
    .values({ key: 'payment_instructions', value: DEV_PAYMENT_INSTRUCTIONS })
    .onConflictDoNothing({ target: appSettings.key });

  await handle.db
    .insert(plans)
    .values(MONTHLY_PLAN)
    .onConflictDoNothing({ target: plans.code });
}
