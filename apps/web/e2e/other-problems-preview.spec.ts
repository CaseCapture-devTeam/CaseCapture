import { mkdirSync } from 'node:fs';
import { test, expect, signIn } from './support/test';

/**
 * Pictures of "Other problems" on the Plan tab (docs/round-31-preview/): the select mode with two problems ticked, and the pop-up opened for both. Not part of the normal run: switch it on with
 *   OTHER_PICTURES=1 npx playwright test -c e2e/other-problems-preview.config.ts
 * The app is the development server; the server's answers are made up in the browser (support/mockApi.ts); the case is a drawn orthodontic one made on this device (no patient).
 */
const on = process.env.OTHER_PICTURES === '1';
const OUT = new URL('../../../docs/round-31-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const shots = [
  { name: 'pc-1280-en', viewport: { width: 1280, height: 900 }, lang: 'en' },
  { name: 'phone-390-ar', viewport: { width: 390, height: 844 }, lang: 'ar' },
] as const;

const seed = (lang: string) => `(async () => {
  const { blankCase, saveCase } = await import('/src/features/cases/repo.ts');
  const { getSpecialty } = await import('/src/app/stores.ts');
  const { CEPH_SETS } = await import('/src/features/specialties/widgets/tools/ceph.tool.ts');
  const c = blankCase(getSpecialty('ortho'));
  c.output.lang = '${lang}';
  c.problem['2'] = [{ text: 'Posterior crossbite', hl: false }, { text: 'Upper crowding', hl: false }, { text: 'Increased overbite', hl: false }, { text: 'Gummy smile', hl: false }];
  c.problem['1'] = [{ text: 'Maxillary deficiency', hl: false }];
  c.problem['3'] = [{ text: 'Incompetent lips', hl: false }];
  c.findings = [{ text: 'Asymmetric smile', flag: true }];
  c.widgets.ceph = { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) };
  await saveCase(c);
  return c.id;
})()`;

for (const s of shots) {
  test(`pictures ${s.name}`, async ({ page, context, api }) => {
    test.skip(!on, 'only when OTHER_PICTURES=1');
    void api;
    mkdirSync(OUT, { recursive: true });
    await context.addInitScript(({ lang }) => {
      localStorage.setItem('cc.lang', lang);
      localStorage.setItem('cc.theme', 'light');
    }, { lang: s.lang });
    await page.setViewportSize(s.viewport);
    await signIn(page);
    const id = await page.evaluate<string>(seed(s.lang));
    await page.goto(`/cases/${id}/plan`);
    const fold = page.locator('[data-other-problems]');
    await expect(fold).toBeVisible({ timeout: 30_000 });
    await fold.scrollIntoViewIfNeeded();
    await page.locator('[data-other-select]').click();
    // two problems the same treatment answers: a crossbite and a narrow upper jaw
    for (const text of ['Posterior crossbite', 'Maxillary deficiency']) await page.locator('[data-problem-row]', { hasText: text }).locator('[data-other-pick]').check();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `${OUT}other-problems-select-${s.name}.png` });
    await page.locator('[data-other-bar-go]').click();
    await expect(page.locator('[data-other-dialog]')).toBeVisible();
    await page.locator('[data-other-suggested] [data-treat]').first().click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}other-problems-popup-${s.name}.png` });
  });
}
