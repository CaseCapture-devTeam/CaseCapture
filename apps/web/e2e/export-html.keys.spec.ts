import { test, expect } from '@playwright/test';
import { entry, isFlowLike, next, back, open, skipUnlessCore, preparePack, visit } from './support/htmlSpec';
import { currentDot, hiddenContent, sectionCount } from './support/htmlProbe';

/**
 * The exported web page with JavaScript on: the keyboard moves through the sections (forwards and back, the other way round in
 * Arabic) and the before / after slider follows a drag and the arrow keys.
 */

const KEYBOARD = ['en-flow', 'en-slides', 'en-cinematic', 'en-reveal', 'ar-flow', 'ar-slides', 'ar-cinematic'];
const SLIDER = ['en-flow', 'ar-flow', 'en-slides', 'ar-slides', 'en-cinematic'];

preparePack([...new Set([...KEYBOARD, ...SLIDER])]);

for (const key of KEYBOARD) {
  test(`${key}: the keyboard moves through the sections and back`, async ({ page }, testInfo) => {
    skipUnlessCore(testInfo, key);
    const e = entry(key);
    const errors = await open(page, e, testInfo);
    const n = await sectionCount(page);
    const rtl = e.lang === 'ar';
    expect(await currentDot(page)).toBe(0);
    for (let i = 1; i < n; i++) {
      const dot = await next(page, rtl);
      // In a scrolling page the last section can be shorter than half a screen: it is then all in view while the lit dot stays on the one before.
      if (i === n - 1 && isFlowLike(e)) expect(dot, 'the last step').toBeGreaterThanOrEqual(n - 2);
      else expect(dot, `after ${i} steps`).toBe(i);
    }
    for (let i = n - 2; i >= 0; i--) expect(await back(page, rtl), `going back to ${i}`).toBe(i);
    expect(await page.evaluate(() => Math.round(parseFloat(document.getElementById('prog')!.style.width || '0'))), 'the progress bar is back at the start').toBeLessThan(5);
    expect(errors).toEqual([]);
  });
}

for (const key of SLIDER) {
  test(`${key}: the before / after slider follows a drag and the keyboard`, async ({ page }, testInfo) => {
    skipUnlessCore(testInfo, key);
    const e = entry(key);
    const errors = await open(page, e, testInfo);
    const idx = await page.locator('.sec').evaluateAll((all) => all.findIndex((s) => s.classList.contains('ba')));
    expect(idx, 'the page has a before / after section').toBeGreaterThan(0);
    await visit(page, e, idx);
    const slider = page.locator('.ba-slider').first();
    await expect(slider).toBeVisible();
    await expect(slider).toHaveAttribute('aria-valuenow', '50');
    await expect.poll(() => hiddenContent(page, '.sec.ba'), { timeout: 6_000 }).toEqual([]);
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, { steps: 4 });
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5, { steps: 4 });
    await page.mouse.up();
    // the slider always runs left to right, in Arabic too
    const now = Number(await slider.getAttribute('aria-valuenow'));
    expect(now, 'the handle followed the drag to 20%').toBeGreaterThan(14);
    expect(now).toBeLessThan(26);
    const share = await slider.evaluate((s) => s.querySelector('.ba-before-wrap')!.getBoundingClientRect().width / s.getBoundingClientRect().width);
    expect(share).toBeGreaterThan(0.14);
    expect(share).toBeLessThan(0.26);
    // keyboard
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', String(now + 5));
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuenow', String(now - 5));
    expect(await page.locator('.ba-slider img').evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0)), 'both pictures drawn').toBe(true);
    expect(errors).toEqual([]);
  });
}
