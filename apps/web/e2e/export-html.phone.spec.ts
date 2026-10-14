import { test, expect } from '@playwright/test';
import { entry, open, skipUnlessCore, step, preparePack, visit } from './support/htmlSpec';
import { currentDot, hiddenContent, overflowing, sectionCount, settle } from './support/htmlProbe';

/**
 * The exported web page on a phone screen (375 x 812, whatever the project): nothing sticks out sideways and the top bar (clinic,
 * presenter) stays off the hero photo; and with "reduce motion" switched on nothing fades, slides or smooth-scrolls.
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

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  for (const key of CALM) {
    test(`${key}: everything is there at once and nothing animates`, async ({ page }, testInfo) => {
      skipUnlessCore(testInfo, key);
      const e = entry(key);
      await open(page, e, testInfo);
      await settle(page);
      // the first section is all there with no waiting for a fade
      const sec = key.includes('cinematic') ? '.sec.active' : '.sec.hero';
      await expect(page.locator(sec).first()).toBeVisible();
      expect(await hiddenContent(page, sec), 'hidden content on the first screen').toEqual([]);
      const motion = await page.evaluate(() => {
        const long = (v: string) => v.split(',').some((d) => parseFloat(d) > 0.05);
        const bad: string[] = [];
        for (const el of Array.from(document.querySelectorAll('.sec, .reveal, .card, .colcard, .planrow, .tstep'))) {
          const cs = getComputedStyle(el);
          if (long(cs.transitionDuration)) bad.push(`${el.className} transitions for ${cs.transitionDuration}`);
          if (cs.animationName !== 'none' && long(cs.animationDuration)) bad.push(`${el.className} animates for ${cs.animationDuration}`);
        }
        const scrollers = [document.documentElement, document.getElementById('scroller')!].map((el) => getComputedStyle(el).scrollBehavior);
        return { bad, scrollers };
      });
      expect(motion.bad, 'things that still move').toEqual([]);
      expect(motion.scrollers.every((b) => b === 'auto'), 'no smooth scrolling').toBe(true);
      // moving on: the next section is in place without waiting
      if (!key.includes('cinematic')) {
        expect(await step(page, e.lang === 'ar' ? 'ArrowLeft' : key.includes('slides') ? 'ArrowRight' : 'ArrowDown', await currentDot(page))).toBe(1);
      }
    });
  }
});
