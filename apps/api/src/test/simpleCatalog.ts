import { eq, inArray } from 'drizzle-orm';
import type { DbHandle } from '../db/client.js';
import { appSettings, plans } from '../db/schema.js';

/**
 * The SMALL sample catalogue most tests use (`simpleCatalogue: true`): one Monthly plan (100 EGP, 15 cases, no yearly price), a 10 EGP credit,
 * no bonus tiers and 2 free cases. These are round numbers the old tests were written around; they are NOT the real prices.
 * The real Egypt price list (Basic, Pro, 20 EGP a credit, 3 free cases) is what the plain development seed gives: use `egyptCatalogue: true` to test it.
 */
const ALL_FORMATS = ['pptx', 'pdf', 'html'];

export const SIMPLE_TEST_CREDITS = {
  enabled: true,
  pricePerCase: 1_000,
  tiers: [],
  minTopup: 5_000,
  topupAmounts: [5_000, 10_000, 20_000],
  freeWindowDays: 30,
  photoChangeThresholdPct: 50,
};

export async function seedSimpleTestCatalog(handle: Pick<DbHandle, 'db'>): Promise<void> {
  await handle.db.delete(plans).where(inArray(plans.code, ['basic', 'pro', 'monthly']));
  await handle.db.update(appSettings).set({ value: 2 }).where(eq(appSettings.key, 'trial_cases'));
  // The older share tests make up to five links for one dentist who has no plan: the free trial and the wallet hold five here (the real defaults are 2 and 3, pinned in shareRevenue.test.ts with the Egypt catalogue).
  for (const key of ['share_links_trial', 'share_links_wallet']) await handle.db.insert(appSettings).values({ key, value: 5 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 5 } });
  await handle.db.insert(appSettings).values({ key: 'credits', value: SIMPLE_TEST_CREDITS }).onConflictDoUpdate({ target: appSettings.key, set: { value: SIMPLE_TEST_CREDITS } });
  await handle.db.insert(plans).values({
    code: 'monthly',
    nameEn: 'Monthly',
    nameAr: 'شهري',
    descEn: '15 cases every month. Unused cases do not carry over.',
    descAr: '١٥ حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.',
    priceMonthly: 10_000,
    priceYearly: 0,
    casesPerMonth: 15,
    features: { formats: ALL_FORMATS, watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false },
    badge: null,
    sort: 1,
  });
}
