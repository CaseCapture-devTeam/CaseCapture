import { mkdirSync } from 'node:fs';
import { test, expect, signIn } from './support/test';

/**
 * Pictures of round 35 (docs/round-35-preview/): the ONE treatment catalogue. (1) Browse all by specialty in the problem pop-up on a PC, showing every specialty tile; (2) the Orthodontics tile opened
 * in the TOOTH pop-up on a phone (tooth moves plus the whole-mouth groups); (3) the "Which teeth?" question for a Crown chosen on a problem, on a phone in Arabic. Not part of the normal run: switch it on with
 *   ONE_PICTURES=1 npx playwright test -c e2e/one-catalogue-preview.config.ts
 * The app is the development server; the server's answers are made up in the browser (support/mockApi.ts); the cases are drawn ones made on this device (no patient).
 */
const on = process.env.ONE_PICTURES === '1';
const OUT = new URL('../../../docs/round-35-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const seedOrtho = (lang: string) => `(async () => {
  const { blankCase, saveCase } = await import('/src/features/cases/repo.ts');
  const { getSpecialty } = await import('/src/app/stores.ts');
  const c = blankCase(getSpecialty('ortho'));
  c.output.lang = '${lang}';
  c.problem['2'] = [{ text: 'Posterior crossbite', hl: false }, { text: 'Upper crowding', hl: false }, { text: 'Gummy smile', hl: false }];
  await saveCase(c);
  return c.id;
})()`;

const seedTooth = (lang: string) => `(async () => {
  const { blankCase, saveCase } = await import('/src/features/cases/repo.ts');
  const { getSpecialty } = await import('/src/app/stores.ts');
  const c = blankCase(getSpecialty('prostho'));
  c.output.lang = '${lang}';
  c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '36': { status: ['missing'] }, '46': { status: ['missing'] } } };
  await saveCase(c);
  return c.id;
})()`;

const setup = async (page: import('@playwright/test').Page, context: import('@playwright/test').BrowserContext, lang: string, viewport: { width: number; height: number }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addInitScript(({ l }) => {
    localStorage.setItem('cc.lang', l);
    localStorage.setItem('cc.theme', 'light');
  }, { l: lang });
  await page.setViewportSize(viewport);
  await signIn(page);
};

const openProblems = async (page: import('@playwright/test').Page, lang: string) => {
  const id = await page.evaluate<string>(seedOrtho(lang));
  await page.goto(`/cases/${id}/plan`);
  const fold = page.locator('[data-other-problems]');
  await expect(fold).toBeVisible({ timeout: 30_000 });
  await fold.scrollIntoViewIfNeeded();
};

test('Browse all by specialty in the problem pop-up shows every tile (PC 1280, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ONE_PICTURES=1');
  void api;
  await setup(page, context, 'en', { width: 1280, height: 1000 });
  await openProblems(page, 'en');
  await page.locator('[data-problem-row]', { hasText: 'Upper crowding' }).locator('[data-plan-other]').click();
  await expect(page.locator('[data-other-dialog]')).toBeVisible();
  await page.locator('[data-browse]').click();
  await expect(page.locator('[data-group-tile]')).toHaveCount(9);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}browse-all-problem-pc-1280-en.png` });
  // the rest of the tiles, below the fold of the pop-up's top part
  await page.locator('[data-other-choices]').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}browse-all-problem-pc-1280-en-more.png` });
});

test('the Orthodontics tile in the TOOTH pop-up: tooth moves + whole-mouth groups (phone 390, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ONE_PICTURES=1');
  void api;
  await setup(page, context, 'en', { width: 390, height: 844 });
  const id = await page.evaluate<string>(seedTooth('en'));
  await page.goto(`/cases/${id}/plan`);
  await expect(page.locator('[data-problem-row]').first()).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-problem-row]', { hasText: 'Missing' }).locator('[data-plan-it]').click();
  await page.locator('[data-browse]').click();
  await page.locator('[data-group-tile="ortho"]').click();
  await page.waitForTimeout(800);
  await page.locator('[data-option="orthoMove"]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: `${OUT}orthodontics-tile-tooth-popup-phone-390-en.png` });
});

test('"Which teeth?" for a Crown chosen on a problem (phone 390, Arabic)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ONE_PICTURES=1');
  void api;
  await setup(page, context, 'ar', { width: 390, height: 844 });
  await openProblems(page, 'ar');
  await page.locator('[data-problem-row]', { hasText: 'Upper crowding' }).locator('[data-plan-other]').click();
  await expect(page.locator('[data-other-dialog]')).toBeVisible();
  await page.locator('[data-browse]').click();
  await page.locator('[data-group-tile="prostho"]').click();
  await page.locator('[data-option="crown"]').click();
  await page.locator('[data-option="crown.zirconia"]').click();
  await expect(page.locator('[data-teeth-ask]')).toBeVisible();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: `${OUT}which-teeth-crown-phone-390-ar.png` });
});
