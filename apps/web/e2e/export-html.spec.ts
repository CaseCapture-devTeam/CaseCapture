import { test, expect } from '@playwright/test';
import { ENTRIES, open, skipUnlessCore, preparePack, visit } from './support/htmlSpec';
import { brokenPictures, hiddenContent, sectionCount } from './support/htmlProbe';

/**
 * The exported web page with JavaScript on, opened the way a dentist opens it from Files or WhatsApp: as a file (file://) in each engine,
 * made by the real export in that same engine (the export check page, with a look in the address). Every section must become visible
 * and nothing may report an error. (The keyboard and the before / after slider are in export-html.keys.spec.ts.)
 */

preparePack(ENTRIES.map((e) => e.key));


for (const e of ENTRIES) {
  test(`${e.key}: every section becomes visible, no errors`, async ({ page }, testInfo) => {
    skipUnlessCore(testInfo, e.key);
    const errors = await open(page, e, testInfo);
    const n = await sectionCount(page);
    expect(n).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < n; i++) {
      await visit(page, e, i);
      await expect(page.locator('.sec').nth(i), `section ${i} is revealed`).toHaveClass(/\bin\b/);
      // the section's own content is fully opaque once it has been reached (cinematic: only the active section shows)
      await expect.poll(() => hiddenContent(page, `.sec:nth-of-type(${i + 1})`), { message: `section ${i} has hidden content`, timeout: 6_000 }).toEqual([]);
    }
    expect(await brokenPictures(page), 'broken pictures').toEqual([]);
    expect(errors, 'console and page errors').toEqual([]);
  });
}
