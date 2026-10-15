import type { BrowserContext, Route } from '@playwright/test';
import type { PlansResponse, SubscriptionResponse, WalletResponse } from '@casecapture/shared';
import { test, expect, signIn } from './support/test';
import { authPayload } from './fixtures/api';
import { PRICES_PLANS, PRICES_SETTINGS } from '../src/features/admin/marketing/pricesFixture';
import { marketingData } from '../src/features/admin/marketing/fixture';

/**
 * Pictures of the Plans page with the Egypt price list (docs/pricing-preview/). Not part of the normal run: switch it on with
 *   PRICING_PICTURES=1 npx playwright test pricing-preview --project=chromium
 * The server's answers are made up here (the wallet at 20 EGP a credit, Basic and Pro); nothing leaves the machine.
 */
const on = process.env.PRICING_PICTURES === '1';
const OUT = new URL('../../../docs/pricing-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const FEATURES = { formats: ['pptx', 'pdf', 'html'] as ('pptx' | 'pdf' | 'html')[], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false };
const BASIC = { code: 'basic', name: { en: 'Basic', ar: 'أساسي' }, description: { en: '', ar: '' }, priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, yearlyBonusCases: 0, features: FEATURES, badge: null };
const PRO = { ...BASIC, code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, badge: 'popular' as const };
const PLANS = {
  plans: [BASIC, PRO],
  packs: [],
  payment: { instapay: { ipa: 'dr@instapay', link: '', holder: 'CaseCapture' }, vodafone_cash: { number: '01000000000', holder: 'CaseCapture' }, note_en: '', note_ar: '' },
  currency: 'EGP',
  globalFeatures: {},
} as unknown as PlansResponse;
const WALLET = { balance: 0, negative: false, pricePerCase: 2000, casesLeft: 0, enabled: true, minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], tiers: [{ pay: 50_000, bonus: 5000 }], level: null, currency: 'EGP', ledger: [] } as unknown as WalletResponse;
const SUBSCRIPTION: SubscriptionResponse = { current: null, scheduled: [], history: [], trial: { limit: 3, used: 1, remaining: 2 }, usage: { monthlyLimit: null, usedThisPeriod: 0, periodStart: null, periodEnd: null, bonusRemaining: 0 } };

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
async function billingMock(context: BrowserContext) {
  await context.route('**/v1/**', async (route, request) => {
    const path = new URL(request.url()).pathname.replace(/^\/v1/, '');
    if (path === '/plans') return json(route, PLANS);
    if (path === '/wallet') return json(route, WALLET);
    if (path === '/subscription') return json(route, SUBSCRIPTION);
    if (path === '/payment-requests') return json(route, { requests: [] });
    return route.fallback();
  });
}

const shots = [
  { file: 'plans-pc-1280-en-light.png', viewport: { width: 1280, height: 900 }, lang: 'en', theme: 'light' },
  { file: 'plans-phone-390-en-light.png', viewport: { width: 390, height: 844 }, lang: 'en', theme: 'light' },
  { file: 'plans-phone-390-ar-dark.png', viewport: { width: 390, height: 844 }, lang: 'ar', theme: 'dark' },
] as const;

for (const s of shots) {
  test(`picture ${s.file}`, async ({ page, context, api }) => {
    test.skip(!on, 'only when PRICING_PICTURES=1');
    void api;
    await billingMock(context);
    await context.addInitScript(({ lang, theme }) => {
      localStorage.setItem('cc.lang', lang);
      localStorage.setItem('cc.theme', theme);
    }, { lang: s.lang, theme: s.theme });
    await page.setViewportSize(s.viewport);
    await signIn(page);
    await page.goto('/subscription');
    const section = page.locator('#plans');
    await expect(section.locator('article[data-track="pro"]')).toBeVisible({ timeout: 20_000 });
    // The floating help button and the phone's bottom bar would sit on top of the picture.
    await page.addStyleTag({ content: '.fixed { display: none !important; }' });
    await page.waitForTimeout(600);
    // The page must never scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await section.screenshot({ path: `${OUT}${s.file}` });
  });
}

/** The console's Marketing > Prices tab (owner), with the made-up settings, plans and marketing numbers. */
async function consoleMock(context: BrowserContext) {
  // the signed-in account is the owner
  await context.route('**/v1/auth/**', async (route, request) => {
    const path = new URL(request.url()).pathname.replace(/^\/v1/, '');
    if (path === '/auth/login' || path === '/auth/refresh' || path === '/auth/register') {
      const payload = await authPayload();
      return json(route, { ...payload, user: { ...payload.user, role: 'owner' } });
    }
    return route.fallback();
  });
  await context.route('**/v1/admin/**', async (route, request) => {
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/v1/, '');
    if (path === '/admin/me') return json(route, { user: { id: 'owner-1', name: 'Owner', email: 'owner@example.test', phone: '+201000000001', role: 'owner' }, role: 'owner', permissions: ['overview.view'], mfa: { enabled: true } });
    if (path === '/admin/settings') return json(route, PRICES_SETTINGS);
    if (path === '/admin/plans') return json(route, { plans: PRICES_PLANS });
    if (path.startsWith('/admin/marketing')) return json(route, marketingData());
    return route.fallback();
  });
}

const consoleShots = [
  { file: 'prices-tab-pc-1280-en-light.png', viewport: { width: 1280, height: 900 }, lang: 'en', theme: 'light' },
  { file: 'prices-tab-phone-390-ar-dark.png', viewport: { width: 390, height: 844 }, lang: 'ar', theme: 'dark' },
] as const;

for (const s of consoleShots) {
  test(`picture ${s.file}`, async ({ page, context, api }) => {
    test.skip(!on, 'only when PRICING_PICTURES=1');
    void api;
    await consoleMock(context);
    await context.addInitScript(({ lang, theme }) => {
      localStorage.setItem('cc.lang', lang);
      localStorage.setItem('cc.theme', theme);
    }, { lang: s.lang, theme: s.theme });
    await page.setViewportSize(s.viewport);
    await signIn(page);
    await page.goto('/admin/marketing?tab=prices');
    const part = page.locator('[data-marketing-part="prices"]');
    await expect(part.locator('[data-price-card="pro"]')).toBeVisible({ timeout: 20_000 });
    await page.addStyleTag({ content: '.fixed { display: none !important; }' });
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await part.screenshot({ path: `${OUT}${s.file}` });
  });
}
