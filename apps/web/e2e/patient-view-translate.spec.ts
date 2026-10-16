import { webcrypto } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { encryptHtml, generateKey, type ShareCrypto } from '../src/features/share/crypto';

/**
 * Pictures of the patient's page viewer with "Read in your language" (docs/round-30-preview/). Not part of the normal run: switch it on with
 *   PATIENT_VIEW_PICTURES=1 npx playwright test patient-view-translate --project=chromium
 * The page itself is written first by `npx vitest run src/features/patientPage/viewPictures.fixture` (with the same switch on) into e2e/.generated/ (the browser-test
 * loader cannot read the page template, which uses Vite-only imports). The server's answer is made up here (an encrypted page built from made-up data); nothing leaves the machine. The phone's own translator is made
 * up too (a page script puts a small `Translator` on the window), because a desktop Chromium has no language pack.
 */
const on = process.env.PATIENT_VIEW_PICTURES === '1';
const OUT = new URL('../../../docs/round-30-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ID = 'AbCdEfGhIjKlMnOp';
const c = webcrypto as unknown as ShareCrypto;
const PAGE_FILE = new URL('./.generated/patient-view-page.html', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

async function serve(page: Page, translator: boolean) {
  expect(existsSync(PAGE_FILE), 'run the fixture test first (see the note at the top)').toBe(true);
  const html = readFileSync(PAGE_FILE, 'utf8');
  const { key, keyB64 } = await generateKey(c);
  const bytes = await encryptHtml(html, key, c);
  await page.route('**/v1/public/patient-page/*', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(bytes) }));
  if (translator) {
    await page.addInitScript(() => {
      (window as unknown as { Translator: unknown }).Translator = {
        availability: async () => 'downloadable',
        create: async () => ({ translate: async (s: string) => s, destroy: () => undefined }),
      };
    });
  }
  return keyB64;
}

const shots = [
  { file: 'viewer-phone-390-ar-globe.png', locale: 'ar-EG', lang: 'ar', theme: 'light', sheet: false, translator: false },
  { file: 'viewer-phone-390-en-sheet-translate.png', locale: 'es-ES', lang: 'en', theme: 'light', sheet: true, translator: true },
  { file: 'viewer-phone-390-en-sheet-steps.png', locale: 'en-US', lang: 'en', theme: 'dark', sheet: true, translator: false },
] as const;

for (const s of shots) {
  test(`picture ${s.file}`, async ({ browser }) => {
    test.skip(!on, 'only when PATIENT_VIEW_PICTURES=1');
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: s.locale, colorScheme: s.theme, deviceScaleFactor: 2, serviceWorkers: 'block' });
    const page = await context.newPage();
    const key = await serve(page, s.translator);
    await page.goto(`/p/${ID}#${key}&l=${s.lang}`);
    const frame = page.frameLocator('iframe[data-testid="pv-frame"]');
    await expect(frame.locator(`.L-${s.lang} h1`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('pv-translate')).toBeVisible();
    // the page must never scroll sideways
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    if (s.sheet) {
      await page.getByTestId('pv-translate').click();
      await expect(page.getByTestId('pv-translate-sheet')).toBeVisible();
      await expect(page.getByTestId('pv-translate-sheet')).not.toHaveAttribute('data-state', 'checking');
    }
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}${s.file}` });
    await context.close();
  });
}
