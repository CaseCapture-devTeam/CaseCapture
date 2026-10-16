import { mkdirSync } from 'node:fs';
import { test, expect, signIn } from './support/test';

/**
 * Pictures of round 33 (docs/round-33-preview/): the "Choose a treatment" pop-up for a problem that is not on a tooth, which is now the tooth pop-up itself (a box, On this problem, You use most with the Growing | Adult switch, search, Browse all by specialty, Add your own), and Browse all by specialty opening on Orthodontics, in English and in Arabic. Not part of the normal run: switch it on with
 *   OTHER_PICTURES=1 npx playwright test -c e2e/other-problems-same-popup-preview.config.ts
 * The app is the development server; the server's answers are made up in the browser (support/mockApi.ts); the case is a drawn orthodontic one made on this device (no patient).
 */
const on = process.env.OTHER_PICTURES === '1';
const OUT = new URL('../../../docs/round-33-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const seed = (lang: string) => `(async () => {
  const { blankCase, saveCase } = await import('/src/features/cases/repo.ts');
  const { getSpecialty } = await import('/src/app/stores.ts');
  const { CEPH_SETS } = await import('/src/features/specialties/widgets/tools/ceph.tool.ts');
  const c = blankCase(getSpecialty('ortho'));
  c.output.lang = '${lang}';
  c.problem['2'] = [{ text: 'Posterior crossbite', hl: false }, { text: 'Upper crowding', hl: false }, { text: 'Gummy smile', hl: false }, { text: 'Class II molar relationship', hl: false }, { text: 'Increased overjet', hl: false }, { text: 'Deep curve of Spee', hl: false }];
  c.problem['0'] = [{ text: 'Mouth breather', hl: false }];
  c.findings = [{ text: 'Asymmetric smile', flag: true }, { text: 'Class II', flag: true }, { text: 'Increased OJ', flag: true }];
  c.pointKinds = { 'c:asymmetric smile': 'p' };
  c.widgets.ceph = { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) };
  c.widgets.orthoAnalysis = { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' };
  await saveCase(c);
  return c.id;
})()`;

const open = async (page: import('@playwright/test').Page, lang: string) => {
  const id = await page.evaluate<string>(seed(lang));
  await page.goto(`/cases/${id}/plan`);
  const fold = page.locator('[data-other-problems]');
  await expect(fold).toBeVisible({ timeout: 30_000 });
  await fold.scrollIntoViewIfNeeded();
  return fold;
};

const setup = async (page: import('@playwright/test').Page, context: import('@playwright/test').BrowserContext, lang: string, viewport: { width: number; height: number }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addInitScript(({ l }) => {
    localStorage.setItem('cc.lang', l);
    localStorage.setItem('cc.theme', 'light');
  }, { l: lang });
  await page.setViewportSize(viewport);
  await signIn(page);
};

test('the pop-up for one problem (PC 1280, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when OTHER_PICTURES=1');
  void api;
  await setup(page, context, 'en', { width: 1280, height: 1000 });
  await open(page, 'en');
  await page.locator('[data-problem-row]', { hasText: 'Posterior crossbite' }).locator('[data-plan-other]').click();
  await expect(page.locator('[data-other-dialog]')).toBeVisible();
  await page.locator('[data-growth-switch] [role="radio"]').first().click();
  await page.locator('[data-block="used"] [data-option]').first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}problem-popup-pc-1280-en.png` });
});

for (const [lang, name] of [['en', 'en'], ['ar', 'ar']] as const) {
  test(`Browse all by specialty, Orthodontics (phone 390, ${name})`, async ({ page, context, api }) => {
    test.skip(!on, 'only when OTHER_PICTURES=1');
    void api;
    await setup(page, context, lang, { width: 390, height: 844 });
    await open(page, lang);
    await page.locator('[data-problem-row]', { hasText: 'Posterior crossbite' }).locator('[data-plan-other]').click();
    await expect(page.locator('[data-other-dialog]')).toBeVisible();
    await page.locator('[data-browse]').click();
    await page.locator('[data-group-tile="ortho"]').click();
    await page.locator('[data-option="mAppliance"]').click();
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `${OUT}browse-orthodontics-phone-390-${name}.png` });
  });
}
