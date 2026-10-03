import { test, expect } from '@playwright/test';
import { ENTRIES, skipUnlessCore, preparePack } from './support/htmlSpec';
import { brokenPictures, hiddenContent } from './support/htmlProbe';
import { fileUrl, packPath } from './support/htmlPack';

/**
 * The exported web page with JavaScript switched OFF (some mail and chat apps open files that way): all of it must be there and
 * readable, in the flow of the page, with the photos shown.
 */

preparePack(ENTRIES.map((e) => e.key));
test.use({ javaScriptEnabled: false });

for (const e of ENTRIES) {
  test(`${e.key}: everything is there and readable`, async ({ page }, testInfo) => {
    skipUnlessCore(testInfo, e.key);
    await page.goto(fileUrl(packPath(testInfo, e.key)));
    await expect(page.locator('.sec').first()).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/\bno-js\b/);
    expect(await hiddenContent(page, null), 'text or pictures that cannot be seen').toEqual([]);
    // every section is in the flow of the page (none is stacked away, hidden or off to the side)
    const secs = await page.locator('.sec').evaluateAll((all) =>
      all.map((s) => {
        const cs = getComputedStyle(s);
        const r = s.getBoundingClientRect();
        return { pos: cs.position, display: cs.display, h: Math.round(r.height), x: Math.round(r.left) };
      }),
    );
    expect(secs.length).toBeGreaterThanOrEqual(6);
    for (const [i, s] of secs.entries()) {
      expect(s.display, `section ${i} display`).not.toBe('none');
      expect(s.pos, `section ${i} position`).not.toBe('absolute');
      expect(s.h, `section ${i} has height`).toBeGreaterThan(30);
      expect(s.x, `section ${i} starts inside the screen`).toBeGreaterThanOrEqual(-1);
    }
    // the photos: those that carry their own picture decode
    expect(await brokenPictures(page), 'broken pictures').toEqual([]);
    const decoded = await page.locator('img').evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth > 300).length);
    expect(decoded, 'photos shown without JavaScript').toBeGreaterThanOrEqual(3);
    // the page can be read by scrolling the normal way
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight * 2)).toBe(true);
  });
}
