import { test, expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { buildHarness } from './touchDrag/build';

/**
 * Holding a row and dragging it, in a REAL browser engine with the real touch pipeline (Chromium with touch emulation and the DevTools
 * Input.dispatchTouchEvent): the browser decides about panning, long-press menus and pointer cancels exactly as on a phone, which the jsdom
 * tests of the hook cannot show. The page is a bare list around the app's own gesture hook (e2e/touchDrag/harness.tsx), in the places the
 * app puts its lists: the page, a scrolling bottom sheet, left-to-right and right-to-left, rows and wrapped chips.
 *
 *   npx playwright test -c e2e/touch-drag.config.ts
 *
 * What a real phone adds and this cannot show: Android's own long-press menu on a picture, a slow main thread, and Safari on an iPhone.
 */
let bundle = '';
test.beforeAll(async () => {
  bundle = await buildHarness();
});

const LIST = ['A', 'B', 'C', 'D', 'E'];

async function open(page: Page, query = '') {
  await page.route('http://harness.test/**', (route) =>
    route.request().url().endsWith('/h.js')
      ? route.fulfill({ contentType: 'text/javascript', body: bundle })
      : route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div><script src="/h.js"></script>' }),
  );
  await page.goto(`http://harness.test/h.html${query}`);
  await expect(page.locator('[data-row=A]')).toBeVisible();
}

// The harness page (touchDrag/harness.tsx) puts these two on its window.
type HarnessWindow = Window & { __order: () => string[]; __log: string[] };
const order = (page: Page) => page.evaluate(() => (window as unknown as HarnessWindow).__order());
const scrolled = (page: Page) => page.evaluate(() => window.scrollY + (document.querySelector('[data-sheet]')?.scrollTop ?? 0));
const log = (page: Page) => page.evaluate(() => (window as unknown as HarnessWindow).__log);

/** The point on the row's inline-start side (the buttons sit on the inline-end side). */
async function grip(row: Locator) {
  const b = (await row.boundingBox())!;
  const rtl = await row.evaluate((el) => getComputedStyle(el).direction === 'rtl');
  return { x: rtl ? b.x + b.width - 20 : b.x + 20, y: b.y + b.height / 2 };
}

class Finger {
  constructor(private cdp: CDPSession, private page: Page) {}
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x = 0, y = 0) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 1 }] });
  }
  down(x: number, y: number) {
    return this.send('touchStart', x, y);
  }
  async glide(x: number, y: number, dx: number, dy: number, steps = 14) {
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', x + (dx * i) / steps, y + (dy * i) / steps);
      await this.page.waitForTimeout(16);
    }
  }
  up() {
    return this.send('touchEnd');
  }
  cancel() {
    return this.send('touchCancel');
  }
}

async function finger(page: Page) {
  return new Finger(await page.context().newCDPSession(page), page);
}

test.describe('touch (phone and tablet)', () => {
  test.skip(({ hasTouch }) => !hasTouch, 'needs a touch screen');

  for (const where of ['page', 'sheet'] as const) {
    test(`hold, then drag a row down: it moves, and the ${where} does not scroll`, async ({ page }) => {
      await open(page, where === 'sheet' ? '?where=sheet' : '');
      const f = await finger(page);
      const { x, y } = await grip(page.locator('[data-row=A]'));
      await f.down(x, y);
      await page.waitForTimeout(500);
      await f.glide(x, y, 0, 190);
      await expect(page.locator('[data-float]')).toHaveCount(1);
      await f.up();
      await expect(page.locator('[data-float]')).toHaveCount(0);
      expect(await order(page)).toEqual(['B', 'C', 'D', 'A', 'E']);
      expect(await scrolled(page)).toBe(0);
    });
  }

  test('a long hold (the browser would open its menu) still drags, and no menu is raised', async ({ page }) => {
    await open(page, '?img=nodrag');
    const f = await finger(page);
    const { x, y } = await grip(page.locator('[data-row=C]'));
    await f.down(x, y);
    await page.waitForTimeout(1100);
    await f.glide(x, y, 0, -110);
    await f.up();
    expect(await order(page)).toEqual(['C', 'A', 'B', 'D', 'E']);
    expect((await log(page)).filter((e) => e.startsWith('pointercancel'))).toEqual([]);
  });

  test('a swipe before the hold has armed scrolls the page and moves nothing', async ({ page }) => {
    await open(page);
    const f = await finger(page);
    const { x, y } = await grip(page.locator('[data-row=A]'));
    await f.down(x, y);
    await f.glide(x, y, 0, -150, 10); // straight away: no hold
    await f.up();
    await page.waitForTimeout(200);
    expect(await order(page)).toEqual(LIST);
    await expect(page.locator('[data-float]')).toHaveCount(0);
    expect(await scrolled(page)).toBeGreaterThan(20);
  });

  test('the browser taking the touch over mid-drag drops the item where it was, and frees the page', async ({ page }) => {
    await open(page);
    const f = await finger(page);
    const { x, y } = await grip(page.locator('[data-row=A]'));
    await f.down(x, y);
    await page.waitForTimeout(500);
    await f.glide(x, y, 0, 190);
    await f.cancel();
    await expect(page.locator('[data-float]')).toHaveCount(0);
    expect(await order(page)).toEqual(['B', 'C', 'D', 'A', 'E']);
    // nothing stays locked: the next swipe scrolls, and the next hold drags
    const g = await finger(page);
    const second = await grip(page.locator('[data-row=E]'));
    await g.down(second.x, second.y);
    await g.glide(second.x, second.y, 0, -120, 8);
    await g.up();
    await page.waitForTimeout(200);
    expect(await scrolled(page)).toBeGreaterThan(20);
    expect(await page.evaluate(() => document.documentElement.dataset.reorder)).toBeUndefined();
    expect(await page.evaluate(() => document.body.style.userSelect)).toBe('');
  });

  test('right to left: wrapped chips, dragging left moves the chip later in the order', async ({ page }) => {
    await open(page, '?dir=rtl&layout=chips');
    const f = await finger(page);
    const a = await grip(page.locator('[data-row=A]'));
    await f.down(a.x, a.y);
    await page.waitForTimeout(500);
    await f.glide(a.x, a.y, -260, 0, 16); // A is the right-most chip; past the second chip to its left
    await f.up();
    expect((await order(page)).indexOf('A')).toBeGreaterThanOrEqual(2);
  });

  test('left to right: wrapped chips, dragging right moves the chip past the next ones', async ({ page }) => {
    await open(page, '?layout=chips');
    const f = await finger(page);
    const a = await grip(page.locator('[data-row=A]'));
    await f.down(a.x, a.y);
    await page.waitForTimeout(500);
    await f.glide(a.x, a.y, 260, 0, 16);
    await f.up();
    expect((await order(page)).indexOf('A')).toBeGreaterThanOrEqual(2);
  });

  test('a press on the button inside a row is a tap, never a drag', async ({ page }) => {
    await open(page);
    const f = await finger(page);
    const b = (await page.locator('[data-row=B] button').boundingBox())!;
    await f.down(b.x + 20, b.y + 20);
    await page.waitForTimeout(500);
    await f.up();
    await expect(page.locator('[data-float]')).toHaveCount(0);
    expect(await order(page)).toEqual(LIST);
  });
});

test.describe('mouse and keyboard (computer)', () => {
  test.skip(({ hasTouch }) => hasTouch, 'a computer with a mouse');

  test('drag a row with the mouse', async ({ page }) => {
    await open(page);
    const { x, y } = await grip(page.locator('[data-row=A]'));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 100, { steps: 10 });
    await page.mouse.move(x, y + 190, { steps: 10 });
    await expect(page.locator('[data-float]')).toHaveCount(1);
    await page.mouse.up();
    expect(await order(page)).toEqual(['B', 'C', 'D', 'A', 'E']);
  });

  for (const dir of ['ltr', 'rtl'] as const) {
    test(`Alt+arrow moves the focused row (${dir})`, async ({ page }) => {
      await open(page, `?dir=${dir}&layout=chips`);
      await page.locator('[data-row=B]').focus();
      // in right-to-left the Left arrow points to the later place
      await page.keyboard.press(dir === 'ltr' ? 'Alt+ArrowRight' : 'Alt+ArrowLeft');
      expect(await order(page)).toEqual(['A', 'C', 'B', 'D', 'E']);
    });
  }

  test('Escape puts the row back', async ({ page }) => {
    await open(page);
    const { x, y } = await grip(page.locator('[data-row=A]'));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 190, { steps: 12 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await order(page)).toEqual(LIST);
    await expect(page.locator('[data-float]')).toHaveCount(0);
  });
});
