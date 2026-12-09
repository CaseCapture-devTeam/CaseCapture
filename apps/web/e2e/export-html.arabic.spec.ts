import { test, expect } from '@playwright/test';
import { entry, next, open, preparePack, visit } from './support/htmlSpec';
import { hiddenContent, sectionCount, settle } from './support/htmlProbe';

/**
 * The exported web page in Arabic (right to left) and as print: text and bullets on the right, nothing clipped, slides and cinematic
 * moving the right way; and when printed, everything in one column with no fixed chrome.
 */

preparePack(['ar-flow', 'ar-slides', 'ar-cinematic', 'ar-flow-ivory', 'en-flow', 'en-slides', 'en-cinematic']);

test.describe('Arabic', () => {
  for (const key of ['ar-flow', 'ar-slides', 'ar-cinematic', 'ar-flow-ivory']) {
    test(`${key}: right to left, text on the right, nothing clipped`, async ({ page }, testInfo) => {
      const e = entry(key);
      const errors = await open(page, e, testInfo);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
      // reach the end so every section has been shown
      const n = await sectionCount(page);
      for (let i = 0; i < n; i++) await visit(page, e, i);
      await settle(page);
      const found = await page.evaluate(() => {
        const out: string[] = [];
        const isLtrIsland = (el: Element) => !!el.closest('[dir=ltr]');
        for (const el of Array.from(document.body.querySelectorAll('*'))) {
          if (el.closest('.lb, .nav, .glow')) continue;
          const hasText = Array.from(el.childNodes).some((x) => x.nodeType === 3 && (x.textContent ?? '').trim());
          if (!hasText) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none') continue;
          // physical "left" alignment is wrong in a right-to-left page (an explicitly left-to-right island, like the slider labels, may)
          if (!isLtrIsland(el) && (cs.textAlign === 'left' || cs.textAlign === '-webkit-left')) out.push(`${el.tagName.toLowerCase()}.${el.className} is aligned to the left`);
          if (!isLtrIsland(el) && cs.direction !== 'rtl' && /[\u0600-\u06FF]/.test(el.textContent ?? '')) out.push(`${el.tagName.toLowerCase()}.${el.className} has Arabic text in a ${cs.direction} box`);
          // clipped: a box that hides its overflow while its text is wider than it is
          if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && !el.closest('.scroller')) {
            out.push(`${el.tagName.toLowerCase()}.${el.className} clips its text (${el.scrollWidth} > ${el.clientWidth})`);
          }
        }
        // list items: the text of a list item starts at the right-hand side of its card
        for (const li of Array.from(document.querySelectorAll('.colcard li'))) {
          const card = li.closest('.colcard')!.getBoundingClientRect();
          const r = li.getBoundingClientRect();
          if (r.width === 0) continue;
          if (card.right - r.right > 40) out.push(`list item "${(li.textContent ?? '').slice(0, 20)}" does not reach the right side of its card (${Math.round(card.right - r.right)}px short)`);
        }
        return out;
      });
      expect(found, 'right-to-left problems').toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test('ar-slides: the next slide comes from the left, as in any right-to-left book', async ({ page }, testInfo) => {
    await open(page, entry('ar-slides'), testInfo);
    expect(await next(page, true)).toBe(1);
    // in slides mode the row runs from the right: the next slide is now in place (the poll allows a
    // beat for the press to commit)...
    await expect.poll(() => page.locator('.sec').nth(1).evaluate((s) => Math.round(s.getBoundingClientRect().left)), { timeout: 6_000 }).toBe(0);
    // ...but the poll exits the instant its count matches, while a transition might still be
    // mid-flight in a loaded firefox: settle until everything has truly ended, THEN ask geometry.
    await settle(page);
    expect(await page.locator('.sec').nth(0).evaluate((s) => s.getBoundingClientRect().left), 'the first slide waits off to the right').toBeGreaterThan(100);
  });
});

test.describe('print', () => {
  for (const key of ['en-flow', 'ar-flow', 'en-slides', 'en-cinematic', 'ar-cinematic']) {
    test(`${key}: content in the flow, no fixed chrome`, async ({ page }, testInfo) => {
      await open(page, entry(key), testInfo);
      await page.emulateMedia({ media: 'print' });
      await settle(page);
      const probe = await page.evaluate(() => {
        const fixedShown = Array.from(document.body.querySelectorAll('*'))
          .filter((el) => getComputedStyle(el).position === 'fixed' && el.getClientRects().length > 0)
          .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
        const secs = Array.from(document.querySelectorAll('.sec')).map((s) => {
          const cs = getComputedStyle(s);
          const r = s.getBoundingClientRect();
          return { pos: cs.position, opacity: cs.opacity, h: r.height, left: r.left, w: r.width };
        });
        return { fixedShown, secs, nav: getComputedStyle(document.getElementById('nav')!).display, prog: getComputedStyle(document.getElementById('prog')!).display };
      });
      expect(probe.fixedShown, 'fixed elements still shown in print').toEqual([]);
      expect(probe.nav).toBe('none');
      expect(probe.prog).toBe('none');
      for (const [i, s] of probe.secs.entries()) {
        expect(s.pos, `section ${i} position`).toBe('static');
        expect(s.opacity, `section ${i} opacity`).toBe('1');
        expect(s.h, `section ${i} height`).toBeGreaterThan(30);
      }
      expect(await hiddenContent(page, null), 'content hidden in print').toEqual([]);
      // one column of sections: each starts below the one before
      const tops = await page.locator('.sec').evaluateAll((all) => all.map((s) => s.getBoundingClientRect().top + scrollY));
      for (let i = 1; i < tops.length; i++) expect(tops[i]!, `section ${i} is below section ${i - 1}`).toBeGreaterThan(tops[i - 1]!);
    });
  }
});
