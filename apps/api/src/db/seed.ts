import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import type { DbHandle } from './client.js';
import { appSettings, plans } from './schema.js';

/** Default settings and the development sample catalogue (no file access, so it also runs on Workers). */
const DEFAULT_SETTINGS: Record<string, unknown> = {
  trial_cases: 3,
  count_rule: 'export',
  offline_grace_days: 14,
  trial_features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true },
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

const EGYPT_FEATURES = { formats: ALL_FORMATS, watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false };

/**
 * The two plans of the Egypt price list (owner decision 2026-10-15), shared with the catalogue script and the SQL file for the test database:
 * Basic = 150 EGP a month for 10 cases (yearly 1,500 EGP: two months free), Pro = 300 EGP a month for 25 cases (yearly 3,000 EGP, "popular").
 * Money in piasters. Unused monthly cases start fresh every month; a yearly payment gives one pool of cases x 12 (+ the yearly bonus).
 */
export const BASIC_PLAN = {
  code: 'basic',
  nameEn: 'Basic',
  nameAr: 'أساسي',
  descEn: '10 cases every month. Unused cases do not carry over.',
  descAr: '10 حالات كل شهر. الحالات غير المستخدمة لا تُرحَّل.',
  priceMonthly: 15_000,
  priceYearly: 150_000,
  casesPerMonth: 10,
  yearlyBonusCases: 0,
  features: EGYPT_FEATURES,
  badge: null,
  sort: 1,
} as const;

export const PRO_PLAN = {
  code: 'pro',
  nameEn: 'Pro',
  nameAr: 'احترافي',
  descEn: '25 cases every month. Unused cases do not carry over.',
  descAr: '25 حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.',
  priceMonthly: 30_000,
  priceYearly: 300_000,
  casesPerMonth: 25,
  yearlyBonusCases: 0,
  features: EGYPT_FEATURES,
  badge: 'popular',
  sort: 2,
} as const;

export const EGYPT_PLANS = [BASIC_PLAN, PRO_PLAN] as const;

const DEV_PAYMENT_INSTRUCTIONS = {
  instapay: { ipa: 'casecapture@instapay', link: '', holder: 'CaseCapture' },
  vodafone_cash: { number: '+201000000000', holder: 'CaseCapture' },
  note_en: 'SAMPLE payment details for development only - replace them before launch.',
  note_ar: 'بيانات دفع تجريبية للتطوير فقط - استبدلها قبل الإطلاق.',
};

/** Idempotent development seed: the two Egypt plans (Basic and Pro), no packs, and sample payment instructions. */
export async function seedDevCatalog(handle: Pick<DbHandle, 'db'>): Promise<void> {
  await handle.db
    .insert(appSettings)
    .values({ key: 'payment_instructions', value: DEV_PAYMENT_INSTRUCTIONS })
    .onConflictDoNothing({ target: appSettings.key });

  await handle.db
    .insert(plans)
    .values([...EGYPT_PLANS])
    .onConflictDoNothing({ target: plans.code });
}
