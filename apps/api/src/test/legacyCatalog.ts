import { eq, inArray } from 'drizzle-orm';
import type { DbHandle } from '../db/client.js';
import { appSettings, packs, plans } from '../db/schema.js';

/**
 * The OLD sample catalogue (Basic 300 EGP, Pro 600 EGP, a +5 pack) and the OLD credits settings (5 EGP per case, three bonus tiers).
 * The development seed is now the Egypt price list (Basic 150 EGP, Pro 300 EGP), but most tests were written around this richer setup
 * (upgrades, yearly prices, packs, bonus tiers), so the test context re-creates it. Tests of the simple catalogue
 * delete the `credits` setting and the extra plans first (see `useSimpleCatalogue`).
 */
const ALL_FORMATS = ['pptx', 'pdf', 'html'];

export const LEGACY_CREDITS = {
  enabled: true,
  pricePerCase: 500,
  tiers: [
    { pay: 10_000, bonus: 1_000 },
    { pay: 25_000, bonus: 4_000 },
    { pay: 50_000, bonus: 10_000 },
  ],
  minTopup: 5_000,
  topupAmounts: [5_000, 10_000, 25_000, 50_000],
  freeWindowDays: 30,
  photoChangeThresholdPct: 50,
};

export async function seedLegacyTestCatalog(handle: Pick<DbHandle, 'db'>): Promise<void> {
  await handle.db.delete(plans).where(inArray(plans.code, ['basic', 'pro', 'monthly']));
  // The old tests were written for a 3-case trial; the real default is now 1 (tests with `simpleCatalogue: true` see the real default).
  await handle.db.update(appSettings).set({ value: 3 }).where(eq(appSettings.key, 'trial_cases'));
  // The older share tests make up to five links for one dentist who has no plan: the free trial and the wallet hold five here (the real defaults are 2 and 3, pinned in shareRevenue.test.ts with the Egypt catalogue).
  for (const key of ['share_links_trial', 'share_links_wallet']) await handle.db.insert(appSettings).values({ key, value: 5 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 5 } });
  await handle.db.insert(appSettings).values({ key: 'credits', value: LEGACY_CREDITS }).onConflictDoNothing({ target: appSettings.key });
  await handle.db
    .insert(plans)
    .values([
      {
        code: 'basic',
        nameEn: 'Basic',
        nameAr: 'الأساسية',
        descEn: 'For a growing practice: 20 cases every month.',
        descAr: 'لعيادة في نمو: 20 حالة كل شهر.',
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
    .values({ code: 'plus5', nameEn: '+5 cases', nameAr: '+5 حالات', cases: 5, price: 10_000, sort: 1 })
    .onConflictDoNothing({ target: packs.code });
}
