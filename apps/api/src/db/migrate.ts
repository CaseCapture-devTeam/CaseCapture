import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator';
import type { DbHandle } from './client.js';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { appSettings, packs, plans } from './schema.js';
import { seedRolePermissions } from '../services/permissions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, '../../drizzle');

/** Run pending SQL migrations, then idempotently seed default app_settings. */
export async function runMigrations(handle: DbHandle): Promise<void> {
  if (handle.kind === 'pglite') {
    await migratePglite(handle.db as Parameters<typeof migratePglite>[0], { migrationsFolder: MIGRATIONS_FOLDER });
  } else {
    await migrateNodePg(handle.db as Parameters<typeof migrateNodePg>[0], { migrationsFolder: MIGRATIONS_FOLDER });
  }
  await seedAppSettings(handle);
  await seedRolePermissions(handle.db);
  // Sample catalogue and payment details are for development/tests only; production data is entered by the owner.
  if (process.env.NODE_ENV !== 'production') await seedDevCatalog(handle);
}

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

async function seedAppSettings(handle: DbHandle): Promise<void> {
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
async function seedDevCatalog(handle: DbHandle): Promise<void> {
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
