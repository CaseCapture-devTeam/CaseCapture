import { test, expect, type Frame, type FrameLocator, type Page } from '@playwright/test';
import { renderPatientPage } from '../src/features/patientPage/template';
import type { PageContent, PageLine, PageTooth } from '../src/features/patientPage/content';

/**
 * The patient page's mouth map, in the way a patient meets it: the page document inside an iframe whose sandbox has no `allow-scripts` and whose
 * address is the app's own (a `srcdoc` frame). Proves in each engine that
 *  - the three views (At the start / Today / The plan) switch by click and by the arrow keys, with no script,
 *  - tapping a tooth opens its sheet INSIDE the frame (the page's `<base href="about:srcdoc">` keeps "#t16" from loading the app into the frame),
 *    and Close, the backdrop and the sheet itself never move the page,
 *  - a chip, a badge under a step and a tooth on the map open the same sheet,
 *  - a finished stage is closed and opens by its summary,
 *  - nothing sticks out sideways at 360 px, it works from the keyboard alone, and it stands still when the patient asked for less motion.
 */

const png = (r: number): string => {
  // a 4 x 3 PNG, solid colour, made by hand so the test needs no image library
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const w = 4;
  const h = 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from([r, 40, 200]))])));
  // zlib "stored" block: no compression needed
  const z = Buffer.concat([Buffer.from([0x78, 0x01, 0x01]), Buffer.from([raw.length & 255, raw.length >> 8, ~raw.length & 255, (~raw.length >> 8) & 255]), raw]);
  let a = 1;
  let b = 0;
  for (const v of raw) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((b << 16) | a) >>> 0);
  const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.concat([z, adler])), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${file.toString('base64')}`;
};

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const tooth = (fdi: string, over: Partial<PageTooth> = {}): PageTooth => ({ fdi, label: fdi, name: 'Upper right first molar', state: 'planned', found: [], plan: [], steps: [], photos: [], ...over });

const ROOT = 's:p:1|root canal';
const CROWN = 's:p:1|crown';
const content: PageContent = {
  v: 1,
  lang: 'en',
  clinic: { name: 'Noor Dental', doctor: '', logo: null },
  firstName: null,
  photos: [],
  found: [line('f', 'A cavity'), line('f2', 'Gums that bleed when you brush')],
  teeth: {
    system: 'FDI',
    dentition: 'permanent',
    items: [
      tooth('16', { state: 'done', plan: [line('k', 'Root canal treatment to save the tooth')], steps: [{ key: ROOT, text: 'Root canal', status: 'done' }, { key: CROWN, text: 'Crown', status: 'now' }], photos: [{ id: 'p1', role: 'before' }, { id: 'p2', role: 'after' }] }),
      tooth('26', { state: 'now', name: 'Upper left first molar', steps: [{ key: CROWN, text: 'Crown', status: 'now' }] }),
    ],
  },
  stages: [
    { id: 'p:0', title: line('t0', 'Check-up'), owner: null, state: 'done', steps: [{ ...line('s:p:0|a', 'Full check-up'), status: 'done' }] },
    {
      id: 'p:1',
      title: line('t1', 'Treatment'),
      owner: null,
      state: 'current',
      steps: [{ ...line(ROOT, 'Root canal'), status: 'done', photos: [{ id: 'p1', role: 'before' }, { id: 'p2', role: 'after' }] }, { ...line(CROWN, 'Crown'), status: 'now' }],
    },
  ],
  progress: { done: 2, total: 3, percent: 67 },
  milestone: 'half',
  nextVisit: 'Tuesday 14 October 2026',
  whatsapp: '201000000000',
  madeWith: false,
};
const html = renderPatientPage(content, { p1: png(220), p2: png(30) });

/** The page where a patient meets it: inside a frame that cannot run code, whose address is the app's own (`srcdoc`). */
async function openPage(page: Page, size?: { width: number; height: number }): Promise<{ frame: FrameLocator; inner: Frame }> {
  if (size) await page.setViewportSize(size);
  await page.route('http://page.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page</title><style>html,body{margin:0;height:100%}</style><iframe id="f" title="page" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" style="width:100%;height:100vh;border:0"></iframe>`,
    }),
  );
  await page.goto('http://page.test/p/abc#key');
  const frame = page.frameLocator('#f');
  await expect(frame.locator('main.page')).toBeVisible();
  const inner = (await (await page.locator('#f').elementHandle())!.contentFrame())!;
  return { frame, inner };
}
/** A sheet is open and has finished sliding in (its opacity is the last thing the slide-in changes), so a tap on Close lands on a still target. */
const opened = async (frame: FrameLocator, id: string) => {
  await expect(frame.locator(`#t${id}`)).toBeVisible();
  await expect(frame.locator(`#t${id} .sheet`)).toHaveCSS('opacity', '1');
};
const scrollY = (inner: Frame) => inner.evaluate(() => Math.round(window.scrollY));

test('the patient page mouth map works in a sandboxed srcdoc frame, without a script', async ({ page }) => {
  const { frame, inner } = await openPage(page);
  await expect(frame.locator('#teeth')).toBeVisible();
  await expect(frame.locator('#t16')).toBeHidden();

  // tap the tooth on the map: its sheet opens INSIDE the frame, which is still the page (not the app)
  await frame.locator('svg a[href="#t16"]').click();
  const sheet = frame.locator('#t16');
  await opened(frame, '16');
  await expect(sheet).toContainText('Tooth 16 · upper right first molar');
  await expect(sheet).toContainText('The plan for this tooth');
  await expect(sheet).toContainText('Done so far');
  await expect(frame.locator('#t26')).toBeHidden();
  expect(inner.url()).toBe('about:srcdoc#t16');
  expect(await page.title()).toBe('Page');

  // the picture is written once and shows in the step AND in the sheet, really painted
  expect(html.split('data:image/png;base64,').length - 1).toBe(2);
  const painted = await inner.evaluate(() => [...document.querySelectorAll<SVGSVGElement>('svg.ph')].map((s) => Math.round(s.getBoundingClientRect().width)));
  expect(painted.length).toBe(4);
  for (const width of painted) expect(width).toBeGreaterThan(40);

  // Close hides it again, and another tooth can be opened
  await sheet.getByRole('link', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await frame.locator('svg a[href="#t26"]').click();
  await opened(frame, '26');
  await expect(sheet).toBeHidden();
});

test('the three views switch by click and by the arrow keys, and Today is the one that shows first', async ({ page }) => {
  const { frame } = await openPage(page);
  const shown = async () => ({ start: await frame.locator('.mcap.v-start').isVisible(), today: await frame.locator('.mcap.v-today').isVisible(), plan: await frame.locator('.mcap.v-plan').isVisible() });
  await expect(frame.locator('#mv-today')).toBeChecked();
  expect(await shown()).toEqual({ start: false, today: true, plan: false });
  await expect(frame.locator('.mleg.v-today')).toBeVisible();

  await frame.locator('label[for="mv-start"]').click();
  await expect(frame.locator('#mv-start')).toBeChecked();
  expect(await shown()).toEqual({ start: true, today: false, plan: false });
  await expect(frame.locator('.mleg.v-start')).toBeVisible();
  await expect(frame.locator('.mleg.v-today')).toBeHidden();
  // the amber diamond of "At the start" is really drawn on a listed tooth, and the tick of "Today" is not
  await expect(frame.locator('#teeth .th.a1 .m-dia').first()).toBeVisible();

  await frame.locator('label[for="mv-plan"]').click();
  expect(await shown()).toEqual({ start: false, today: false, plan: true });
  await expect(frame.locator('#teeth .th.c1 .m-tick').first()).toBeVisible();

  // the arrow keys: the hidden radio group is reached by Tab and moves with the arrows (the page is left to right)
  await frame.locator('#mv-today').focus();
  await page.keyboard.press('ArrowRight');
  await expect(frame.locator('#mv-plan')).toBeChecked();
  expect(await shown()).toEqual({ start: false, today: false, plan: true });
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(frame.locator('#mv-start')).toBeChecked();
  expect(await shown()).toEqual({ start: true, today: false, plan: false });
});

test('a sheet opens and closes without moving the page: the scroll position stays where it was', async ({ page }) => {
  const { frame, inner } = await openPage(page, { width: 360, height: 740 });
  const link = frame.locator('svg a[href="#t16"]');
  await link.scrollIntoViewIfNeeded();
  await inner.evaluate(() => window.scrollBy(0, 60));
  const y = await scrollY(inner);
  expect(y).toBeGreaterThan(100);

  await link.click();
  await opened(frame, '16');
  expect(await scrollY(inner)).toBe(y);

  // Close
  await frame.locator('#t16 a.close').click();
  await expect(frame.locator('#t16')).toBeHidden();
  expect(await scrollY(inner)).toBe(y);

  // the dimmed backdrop
  await link.click();
  await opened(frame, '16');
  await frame.locator('#t16 a.scrim').click({ position: { x: 30, y: 30 } });
  await expect(frame.locator('#t16')).toBeHidden();
  expect(await scrollY(inner)).toBe(y);
});

test('a tooth chip and a badge under a step open the same sheet', async ({ page }) => {
  const { frame, inner } = await openPage(page);
  const chip = frame.locator('a.tchip[href="#t26"]');
  await expect(chip).toHaveAccessibleName('Tooth 26, upper left first molar: In progress');
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await opened(frame, '26');
  expect(inner.url()).toBe('about:srcdoc#t26');
  await frame.locator('#t26 a.close').click();
  await expect(frame.locator('#t26')).toBeHidden();

  // the stage "Treatment" is open (it is the current one) and its step carries a badge for each tooth it is about
  const badge = frame.locator('li.stage.is-current a.tb[href="#t16"]').first();
  await expect(badge).toHaveAccessibleName('Tooth 16');
  expect((await badge.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const y = await (async () => {
    await badge.scrollIntoViewIfNeeded();
    return scrollY(inner);
  })();
  await badge.click();
  await expect(frame.locator('#t16')).toBeVisible();
  expect(await scrollY(inner)).toBe(y);
});

test('the finished stage is closed and opens by its summary', async ({ page }) => {
  const { frame } = await openPage(page);
  const done = frame.locator('li.stage.is-done details');
  await expect(done).not.toHaveAttribute('open', '');
  await expect(frame.getByText('Full check-up')).toBeHidden();
  await frame.locator('li.stage.is-done summary').click();
  await expect(frame.getByText('Full check-up')).toBeVisible();
  expect((await frame.locator('li.stage.is-done summary').boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('nothing sticks out sideways at 360 px, with or without a sheet open', async ({ page }) => {
  const { frame, inner } = await openPage(page, { width: 360, height: 740 });
  const wide = () => inner.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  let w = await wide();
  expect(w.scroll).toBeLessThanOrEqual(w.client);
  const map = await frame.locator('#teeth svg.mouth').boundingBox();
  expect(map!.width).toBeGreaterThan(300);
  await frame.locator('svg a[href="#t16"]').click();
  await expect(frame.locator('#t16')).toBeVisible();
  w = await wide();
  expect(w.scroll).toBeLessThanOrEqual(w.client);
});

test('the teeth links work from the keyboard alone', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari only tabs to links with the Option key unless the user changed a setting');
  const { frame } = await openPage(page);
  await frame.locator('svg a[href="#t16"]').focus();
  await page.keyboard.press('Enter');
  await expect(frame.locator('#t16')).toBeVisible();
  // the sheet's Close is the next stop of the Tab key
  await page.keyboard.press('Tab');
  await expect(frame.locator('#t16 a.close')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(frame.locator('#t16')).toBeHidden();
});

test('the page moves on its own when it may, and stands still when the patient asked for less motion', async ({ browser }) => {
  const running = (inner: Frame) => inner.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  const open = async (reducedMotion: 'reduce' | 'no-preference') => {
    const context = await browser.newContext({ reducedMotion, viewport: { width: 360, height: 740 } });
    const page = await context.newPage();
    const { inner } = await openPage(page);
    return { context, inner };
  };
  const calm = await open('reduce');
  expect(await running(calm.inner)).toBe(0);
  await calm.context.close();
  const lively = await open('no-preference');
  expect(await running(lively.inner)).toBeGreaterThan(0);
  await lively.context.close();
});
