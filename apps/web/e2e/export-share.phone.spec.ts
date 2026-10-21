import { readFileSync } from 'node:fs';
import { test, expect, type Frame, type TestInfo } from '@playwright/test';
import { ensurePack, packPath } from './support/htmlPack';
import { ENTRIES, entry } from './support/htmlSpec';
import { overflowing } from './support/htmlProbe';
import { barProblems, openShare, sideways, triedToPan } from './support/sharePage';
import { FIT_CSS } from '../src/features/export/html/fitCss';

/**
 * The PUBLIC share page (/s/:id) on a phone, opened for real with a made-up case that is encrypted here the way the app does it: at 320, 360 and 390 px, in English and
 * Arabic, in the four layouts that move (flow, slides, cinematic, kinetic). The case must never be draggable sideways ("moving right and left, not centred"): not the page, not
 * the frame's document, not the inner scroller, not any section; the top bar stays on one line with its sign-up button whole; and the reading counter tells the truth.
 * Runs on the two phone emulations and on desktop Chromium (the other desktop engines share the same code).
 */

const MODES = ['flow', 'slides', 'cinematic', 'kinetic'] as const;
const LANGS = ['en', 'ar'] as const;
const WIDTHS = [320, 360, 390] as const;
const KEYS = LANGS.flatMap((l) => MODES.map((m) => `${l}-${m}`));
const RUNS_ON = ['chromium', 'Pixel 7', 'iPhone 14'];

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(900_000);
  if (RUNS_ON.includes(testInfo.project.name)) await ensurePack(browser, testInfo, ENTRIES.filter((e) => KEYS.includes(e.key)));
});
// eslint-disable-next-line no-empty-pattern -- Playwright wants a destructured first argument; this hook needs no fixture
test.beforeEach(({}, testInfo) => {
  test.skip(!RUNS_ON.includes(testInfo.project.name), 'the other desktop engines run the same page code; the phone emulations and Chromium cover it');
});

const pageOf = (testInfo: TestInfo, key: string): string => readFileSync(packPath(testInfo, key), 'utf8');

/** The same question as `overflowing` of the web-page specs (what sticks out past the sides), asked inside the share page's frame. */
function stickingOut(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.closest('.clin-scroll, .clin-pic, .lb, .nav, .glow, .cc-end') || el.classList.contains('sec') || el.classList.contains('ba-before')) continue;
      // (a section of the cinematic deck that is not on screen is invisible and scaled up a little: it does not count)
      const hiddenSec = el.closest('.sec');
      if (hiddenSec && getComputedStyle(hiddenSec).opacity === '0') continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left >= vw - 1 || r.right <= 1) continue;
      if (r.top >= innerHeight || r.bottom <= 0) continue;
      if (r.right > vw + 1.5 || r.left < -1.5) out.push(`${el.tagName.toLowerCase()}.${el.className} spans ${Math.round(r.left)}..${Math.round(r.right)} on a ${vw}px screen`);
    }
    return out;
  });
}

test.describe('the shared page on a phone', () => {
  for (const width of WIDTHS) {
    for (const key of KEYS) {
      test(`${key} at ${width} px: nothing can be dragged sideways and the bar fits`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 740 });
        const e = entry(key);
        const frame = await openShare(page, pageOf(testInfo, key), e.lang);
        expect(await barProblems(page), 'the share page and its top bar').toEqual([]);
        expect(await sideways(frame), 'boxes wider than the screen that can scroll sideways').toEqual([]);
        expect(await stickingOut(frame), 'things that stick out of the screen').toEqual([]);
        expect(await triedToPan(page, frame), 'a sideways push moved something').toEqual([]);
        // and the same after moving on in the case (a section that is not the first)
        await frame.evaluate(() => {
          const dots = document.querySelectorAll('.dot');
          const to = dots[Math.min(2, dots.length - 1)] as HTMLElement | undefined;
          if (to) to.click();
          else document.querySelectorAll('.sec')[2]?.scrollIntoView({ block: 'start' });
        });
        await page.waitForTimeout(1300);
        expect(await sideways(frame), 'after moving to another section').toEqual([]);
        expect(await stickingOut(frame), 'after moving on, things that stick out of the screen').toEqual([]);
        expect(await triedToPan(page, frame), 'a sideways push moved something, further in').toEqual([]);
      });
    }
  }

  test('the reading counter tells the truth: a long page just opened is not almost read, and a double tap cannot zoom it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.addInitScript(() => {
      const seen: number[] = [];
      (window as unknown as { __cc: number[] }).__cc = seen;
      window.addEventListener('message', (e) => {
        const d = e.data as { t?: string; pct?: number };
        if (d && d.t === 'cc-scroll' && typeof d.pct === 'number') seen.push(d.pct);
      });
    });
    const frame = await openShare(page, pageOf(testInfo, 'en-flow'), 'en');
    await page.waitForTimeout(2500);
    const seen = await page.evaluate(() => (window as unknown as { __cc: number[] }).__cc);
    expect(seen.length, 'the counter reported').toBeGreaterThan(0);
    expect(Math.max(...seen), `the counter said ${seen.join(', ')} % at the very top`).toBeLessThan(40);
    expect(await frame.evaluate(() => getComputedStyle(document.querySelector('.scroller')!).touchAction)).toBe('manipulation');
  });

  test('a link shared before the fix (its page was stored with the older style) is put right when it is opened', async ({ page, browser }, testInfo) => {
    for (const key of ['en-flow', 'en-cinematic', 'ar-slides']) {
      const old = pageOf(testInfo, key).replace(FIT_CSS, '');
      expect(old, 'the old copy really lacks the fit rules').not.toContain(FIT_CSS);
      // the check can say yes: the old page, opened on its own on a phone, is flagged
      const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
      const raw = await ctx.newPage();
      await raw.setContent(old, { waitUntil: 'load' });
      await raw.waitForTimeout(800);
      const flagged = [...(await sideways(raw.mainFrame())), ...(await overflowing(raw))];
      await ctx.close();
      expect(flagged, `${key} on its own should be flagged by the check`).not.toEqual([]);
      // and through the share page (which adds the rules) it is not
      await page.setViewportSize({ width: 360, height: 740 });
      const frame = await openShare(page, old, key.startsWith('ar') ? 'ar' : 'en');
      expect(await sideways(frame), `${key} through the share page`).toEqual([]);
      expect(await triedToPan(page, frame), `${key} through the share page, pushed sideways`).toEqual([]);
    }
  });
});
