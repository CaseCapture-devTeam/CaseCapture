import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import type { DbHandle } from './client.js';
import { appSettings, packs, plans } from './schema.js';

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

const DEV_PAYMENT_INSTRUCTIONS = {
  instapay: { ipa: 'casecapture@instapay', link: '', holder: 'CaseCapture' },
  vodafone_cash: { number: '+201000000000', holder: 'CaseCapture' },
  note_en: 'SAMPLE payment details for development only - replace them before launch.',
  note_ar: 'بيانات دفع تجريبية للتطوير فقط - استبدلها قبل الإطلاق.',
};

/** Idempotent development seed: two sample plans, one extra-case pack and sample payment instructions. */
export async function seedDevCatalog(handle: Pick<DbHandle, 'db'>): Promise<void> {
  await handle.db
    .insert(appSettings)
    .values({ key: 'payment_instructions', value: DEV_PAYMENT_INSTRUCTIONS })
    .onConflictDoNothing({ target: appSettings.key });

  await handle.db
    .insert(plans)
    .values([
      {
        code: 'basic',
        nameEn: 'Basic',
        nameAr: 'الأساسية',
        descEn: 'For a growing practice: 20 cases every month.',
        descAr: 'لعيادة في نمو: ٢٠ حالة كل شهر.',
        priceMonthly: 30_000,
        priceYearly: 300_000,
        casesPerMonth: 20,
        features: { formats: ALL_FORMATS, watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
        badge: null,
        sort: 1,
      },
      {
        code: 'pro',
        nameEn: 'Pro',
        nameAr: 'الاحترافية',
        descEn: 'Unlimited cases, Drive backup and priority support.',
        descAr: 'حالات غير محدودة، نسخ احتياطي على درايف ودعم ذو أولوية.',
        priceMonthly: 60_000,
        priceYearly: 600_000,
        casesPerMonth: null,
        features: { formats: ALL_FORMATS, watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 5, prioritySupport: true },
        badge: 'popular',
        sort: 2,
      },
    ])
    .onConflictDoNothing({ target: plans.code });

  await handle.db
    .insert(packs)
    .values({ code: 'plus5', nameEn: '+5 cases', nameAr: '+٥ حالات', cases: 5, price: 10_000, sort: 1 })
    .onConflictDoNothing({ target: packs.code });
}
