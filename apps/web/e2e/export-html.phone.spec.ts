import { test, expect } from '@playwright/test';
import { entry, open, skipUnlessCore, step, preparePack, visit } from './support/htmlSpec';
import { currentDot, hiddenContent, overflowing, sectionCount, settle } from './support/htmlProbe';

/**
 * The exported web page on a phone screen (375 x 812, whatever the project): nothing sticks out sideways and the top bar (clinic,
 * presenter) stays off the hero photo; and with "reduce motion" switched on the page still fades in, gently (nothing blurs, zooms or glides).
 */

const PHONE = ['en-flow', 'ar-flow', 'en-slides', 'ar-slides', 'en-cinematic', 'ar-cinematic', 'en-kinetic', 'en-parallax', 'en-reveal', 'en-tilt'];
const CALM = ['en-flow', 'ar-flow', 'en-kinetic', 'en-reveal', 'en-tilt', 'en-slides', 'en-cinematic'];
preparePack([...new Set([...PHONE, ...CALM])]);

test.describe('phone screen', () => {
  for (const key of PHONE) {
    test(`${key}: nothing sticks out and the top bar stays off the hero photo`, async ({ page }, testInfo) => {
      skipUnlessCore(testInfo, key);
      await page.setViewportSize({ width: 375, height: 812 });
      const e = entry(key);
      const errors = await open(page, e, testInfo);
      await settle(page);
      const overlap = () =>
        page.evaluate(() => {
          const pics = Array.from(document.querySelectorAll('.hero-img img, .hero img')).filter((i) => i.getBoundingClientRect().height > 20);
          const bits = Array.from(document.querySelectorAll('.topbar > *'));
          const out: string[] = [];
          for (const p of pics) {
            const pr = p.getBoundingClientRect();
            if (pr.bottom < 0 || pr.top > innerHeight) continue;
            for (const b of bits) {
              const br = b.getBoundingClientRect();
              if (br.width === 0) continue;
              const w = Math.min(pr.right, br.right) - Math.max(pr.left, br.left);
              const h = Math.min(pr.bottom, br.bottom) - Math.max(pr.top, br.top);
              if (w > 2 && h > 2) out.push(`${b.className} (${Math.round(br.top)}..${Math.round(br.bottom)}) covers the photo (${Math.round(pr.top)}..${Math.round(pr.bottom)}) by ${Math.round(w)}x${Math.round(h)}px`);
            }
          }
          return out;
        });
      expect(await overlap(), 'the top bar covers the hero photo').toEqual([]);
      const n = await sectionCount(page);
      for (let i = 0; i < n; i++) {
        await visit(page, e, i);
        await settle(page);
        expect(await overflowing(page), `section ${i} sticks out of the screen`).toEqual([]);
      }
      expect(errors).toEqual([]);
    });
  }
});

test.describe('reduced motion (gentle: the page still moves, softly)', () => {
  test.use({ reducedMotion: 'reduce' });
  for (const key of CALM) {
    test(`${key}: everything fades in after a moment, nothing blurs, zooms or glides`, async ({ page }, testInfo) => {
      skipUnlessCore(testInfo, key);
      const e = entry(key);
      await open(page, e, testInfo);
      await settle(page);
      // it still moves: the pieces fade (and rise a few pixels) over about a second, they are not frozen
      const motion = await page.evaluate(() => {
        const dur = (v: string) => Math.max(...v.split(',').map((d) => parseFloat(d) || 0));
        const moving: string[] = [];
        const harsh: string[] = [];
        for (const el of Array.from(document.querySelectorAll('.reveal, .card, .colcard, .planrow, .tstep'))) {
          const cs = getComputedStyle(el);
          if (dur(cs.transitionDuration) > 0.5) moving.push(el.className);
          if (cs.filter !== 'none' && cs.filter.includes('blur') && !/blur\(0/.test(cs.filter)) harsh.push(`${el.className} is blurred`);
          if (cs.clipPath !== 'none') harsh.push(`${el.className} is clipped`);
          const m = cs.transform === 'none' ? [1, 0, 0, 1, 0, 0] : cs.transform.replace(/matrix\(|\)/g, '').split(',').map(Number);
          if (Math.abs((m[0] ?? 1) - 1) > 0.05 || Math.abs((m[5] ?? 0)) > 12 || Math.abs((m[4] ?? 0)) > 12) harsh.push(`${el.className} is zoomed or slid far`);
        }
        const scrollers = [document.documentElement, document.getElementById('scroller')!].map((el) => getComputedStyle(el).scrollBehavior);
        return { moving: moving.length, harsh, scrollers };
      });
      expect(motion.moving, 'nothing fades: the page is frozen').toBeGreaterThan(0);
      expect(motion.harsh, 'big movements').toEqual([]);
      expect(motion.scrollers.every((b) => b === 'auto'), 'no smooth scrolling').toBe(true);
      // a moment later the first screen is all there
      await page.waitForTimeout(2200);
      const sec = key.includes('cinematic') ? '.sec.active' : '.sec.hero';
      await expect(page.locator(sec).first()).toBeVisible();
      expect(await hiddenContent(page, sec), 'hidden content on the first screen').toEqual([]);
      // moving on: the next section comes
      if (!key.includes('cinematic')) {
        expect(await step(page, e.lang === 'ar' ? 'ArrowLeft' : key.includes('slides') ? 'ArrowRight' : 'ArrowDown', await currentDot(page))).toBe(1);
      }
    });
  }
});
