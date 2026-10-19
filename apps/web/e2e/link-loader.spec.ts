import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { sealPage } from './support/sharePage';

/**
 * The loading screen of the link pages (index.html + src/lib/bootLoader.ts), in the real build. The server's answers come from inside the browser; the download of
 * the locked page is HELD here so that the screen can be looked at while it waits.
 *
 * The first block runs with the normal suite. The second makes the pictures for docs/round-36-preview/ and is switched on with
 *   LOADER_PICTURES=1 npx playwright test link-loader --project=chromium
 */

const PICTURES = process.env.LOADER_PICTURES === '1';
const OUT = new URL('../../../docs/round-36-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const CASE_HTML = '<!doctype html><html><head><title>Case</title></head><body><h1 class="sec">A made-up case</h1></body></html>';
const SHARE_ID = 'AbCdEfGhIjKlMnOp';

interface Gate {
  release: () => void;
  requests: () => number;
}
/** Answers the locked page only when told to (until then the request just waits, like a slow network). */
async function holdDownload(context: BrowserContext, kind: 'share' | 'patient-page', bytes: Buffer): Promise<Gate> {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  let seen = 0;
  await context.route('**/v1/**', (r) => r.fulfill({ status: 204 }));
  await context.route(`**/v1/public/${kind}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'GET' || /\/(visit|beacon)$/.test(new URL(req.url()).pathname)) return route.fulfill({ status: 204 });
    seen += 1;
    await opened;
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: bytes });
  });
  return { release: open, requests: () => seen };
}

const pct = (page: Page) => page.locator('#cc-boot .ccb-pct span').innerText().then(Number);
/** Waits until the screen shows a percentage between `from` and `to` (both included). */
const waitForPct = (page: Page, from: number, to: number) =>
  expect
    .poll(async () => {
      const p = await pct(page).catch(() => -1);
      return p >= from && p <= to;
    }, { timeout: 40_000, intervals: [50] })
    .toBe(true);

async function open(page: Page, path: string, opts: { lang?: 'en' | 'ar'; theme?: 'light' | 'dark'; width?: number } = {}) {
  await page.addInitScript(({ lang, theme }) => {
    try {
      localStorage.setItem('cc.lang', lang);
      localStorage.setItem('cc.theme', theme);
    } catch {
      /* storage blocked */
    }
  }, { lang: opts.lang ?? 'en', theme: opts.theme ?? 'light' });
  await page.setViewportSize({ width: opts.width ?? 390, height: 844 });
  await page.goto(path, { waitUntil: 'commit' });
}

test.describe('the loading screen of a link, in the real build', () => {
  test('a shared case: the screen is up while the page waits, follows it, and goes away when the case is drawn', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    const gate = await holdDownload(context, 'share', bytes);
    await open(page, `/s/${SHARE_ID}#${keyB64}`);
    const boot = page.locator('#cc-boot');
    await expect(boot).toBeVisible();
    await expect(boot.locator('.ccb-title')).toHaveText('Opening the shared case');
    // the sign-up link and the benefit lines are there and the link is a normal link that never blocks the case
    await expect(boot.locator('.ccb-cta a')).toHaveAttribute('href', `/register?src=share&sh=${SHARE_ID}`);
    // the app takes over (45) and starts the download (the request is on its way and held)
    await waitForPct(page, 45, 85);
    await expect(boot.locator('.ccb-step')).toHaveText('Downloading the case (locked)…');
    expect(gate.requests()).toBe(1);
    // the screen covers the whole page, and the ring is a progressbar
    expect(await boot.evaluate((el) => { const r = el.getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight; })).toBe(true);
    await expect(boot.locator('.ccb-ring')).toHaveAttribute('role', 'progressbar');
    gate.release();
    await expect(page.locator('iframe')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#cc-boot')).toHaveCount(0, { timeout: 5000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });

  test('a shared case with a wrong key: the screen steps aside and the page shows its own message', async ({ page, context }) => {
    const { bytes } = await sealPage(CASE_HTML);
    const gate = await holdDownload(context, 'share', bytes);
    gate.release();
    await open(page, `/s/${SHARE_ID}#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`);
    await expect(page.locator('[data-share-view="badKey"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#cc-boot')).toHaveCount(0);
  });

  test('the patient page: ring, logo, percentage and step, with no sign-up link and no benefit lines', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    const gate = await holdDownload(context, 'patient-page', bytes);
    await open(page, `/p/${SHARE_ID}#${keyB64}`);
    const boot = page.locator('#cc-boot');
    await expect(boot).toBeVisible();
    await expect(boot.locator('.ccb-title')).toHaveText('Opening your treatment page');
    await expect(boot.locator('.ccb-cta')).toHaveCount(0);
    await expect(boot.locator('a')).toHaveCount(0);
    await waitForPct(page, 45, 85);
    gate.release();
    await expect(page.locator('[data-patient-view="ready"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#cc-boot')).toHaveCount(0, { timeout: 5000 });
  });

  test('the loading screen never shows on an ordinary page', async ({ page, api }) => {
    void api;
    await page.goto('/login');
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page.locator('#cc-boot')).toHaveCount(0);
  });
});

test.describe('pictures of the loading screen', () => {
  test.skip(!PICTURES, 'only when LOADER_PICTURES=1');

  test('share, phone 390, English, about 60 percent', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    await holdDownload(context, 'share', bytes);
    await open(page, `/s/${SHARE_ID}#${keyB64}`);
    await waitForPct(page, 58, 63);
    await page.screenshot({ path: `${OUT}share-phone-390-en-60.png` });
  });

  test('share, phone 390, English, dark, about 30 percent (the app files are still arriving)', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    await holdDownload(context, 'share', bytes);
    // a slow line, so the first part of the ring (the app files) is on screen for a while
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 200, downloadThroughput: (500 * 1024) / 8, uploadThroughput: (500 * 1024) / 8 });
    await open(page, `/s/${SHARE_ID}#${keyB64}`, { theme: 'dark' });
    await waitForPct(page, 24, 34);
    await page.screenshot({ path: `${OUT}share-phone-390-en-dark-30.png` });
  });

  test('share, phone 390, Arabic, the slow-network message', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    await holdDownload(context, 'share', bytes);
    await open(page, `/s/${SHARE_ID}#${keyB64}`, { lang: 'ar' });
    await expect(page.locator('#cc-boot .ccb-slow')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${OUT}share-phone-390-ar-slow.png` });
  });

  test('share, phone 390, English, nothing moved for 20 seconds: Try again and the tip', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    await holdDownload(context, 'share', bytes);
    await open(page, `/s/${SHARE_ID}#${keyB64}`);
    await expect(page.locator('#cc-boot .ccb-retry')).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: `${OUT}share-phone-390-en-retry.png` });
  });

  test('patient page, phone 390, English', async ({ page, context }) => {
    const { keyB64, bytes } = await sealPage(CASE_HTML);
    await holdDownload(context, 'patient-page', bytes);
    await open(page, `/p/${SHARE_ID}#${keyB64}`);
    await waitForPct(page, 55, 66);
    await page.screenshot({ path: `${OUT}patient-phone-390-en.png` });
  });
});
