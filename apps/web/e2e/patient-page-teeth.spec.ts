import { test, expect } from '@playwright/test';
import { renderPatientPage } from '../src/features/patientPage/template';
import type { PageContent, PageLine, PageTooth } from '../src/features/patientPage/content';

/**
 * The patient page's teeth chart, in the way a patient meets it: the page document inside an iframe whose sandbox has no `allow-scripts` and whose
 * address is the app's own (a `srcdoc` frame). Proves in each engine that
 *  - tapping a tooth shows its panel INSIDE the frame (the page's `<base href="about:srcdoc">` keeps "#t16" from loading the app into the frame),
 *  - the hint goes away and "Back to the teeth" hides the panel again,
 *  - the same picture, written once, shows in the step and in the panel (`<symbol>` + `<use>`),
 *  - it works from the keyboard alone.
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
const content: PageContent = {
  v: 1,
  lang: 'en',
  clinic: { name: '', doctor: '', logo: null },
  firstName: null,
  photos: [],
  found: [],
  plan: [],
  teeth: {
    system: 'FDI',
    dentition: 'permanent',
    items: [tooth('16', { state: 'done', plan: [line('k', 'Root canal treatment to save the tooth')], steps: [{ text: 'Root canal', status: 'done' }], photos: [{ id: 'p1', role: 'before' }, { id: 'p2', role: 'after' }] }), tooth('26', { state: 'now', name: 'Upper left first molar' })],
  },
  stages: [{ id: 'p:0', title: line('t', 'Treatment'), owner: null, state: 'current', steps: [{ ...line('s', 'Root canal'), status: 'done', photos: [{ id: 'p1', role: 'before' }, { id: 'p2', role: 'after' }] }] }],
  progress: { done: 1, total: 1, percent: 100 },
  milestone: 'complete',
  nextVisit: null,
  whatsapp: null,
  madeWith: false,
};
const html = renderPatientPage(content, { p1: png(220), p2: png(30) });

test('the patient page teeth chart works in a sandboxed srcdoc frame, without a script', async ({ page }) => {
  await page.route('http://page.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page</title><style>html,body{margin:0;height:100%}</style><iframe id="f" title="page" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" style="width:100%;height:100vh;border:0"></iframe>`,
    }),
  );
  await page.goto('http://page.test/p/abc#key');
  const frame = page.frameLocator('#f');
  const panel = frame.locator('#t16');
  const hint = frame.locator('.thint');
  await expect(frame.locator('#teeth')).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(hint).toBeVisible();

  // tap the tooth: the panel opens inside the frame, the frame is still the page (not the app), the hint is gone
  await frame.locator('svg a[href="#t16"]').click();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Tooth 16 · upper right first molar');
  await expect(frame.locator('#t26')).toBeHidden();
  await expect(hint).toBeHidden();
  const handle = await page.locator('#f').elementHandle();
  const inner = (await handle!.contentFrame())!;
  expect(inner.url()).toBe('about:srcdoc#t16');
  expect(await page.title()).toBe('Page');

  // the picture is written once and shows in the step AND in the panel, really painted
  expect(html.split('data:image/png;base64,').length - 1).toBe(2);
  const painted = await inner.evaluate(() => [...document.querySelectorAll<SVGSVGElement>('svg.ph')].map((s) => Math.round(s.getBoundingClientRect().width)));
  expect(painted.length).toBe(4);
  for (const width of painted) expect(width).toBeGreaterThan(40);
  const shot = await panel.locator('svg.ph').first().screenshot();
  expect(shot.length).toBeGreaterThan(100);

  // back to the teeth: the panel hides again, and another tooth can be opened
  await panel.getByRole('link', { name: 'Back to the teeth' }).click();
  await expect(panel).toBeHidden();
  await frame.locator('svg a[href="#t26"]').click();
  await expect(frame.locator('#t26')).toBeVisible();
  await expect(panel).toBeHidden();
});

test('a tooth chip under the chart opens the same panel', async ({ page }) => {
  await page.route('http://page.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><iframe id="f" title="page" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" style="width:100%;height:100vh;border:0"></iframe>`,
    }),
  );
  await page.goto('http://page.test/p/abc#key');
  const frame = page.frameLocator('#f');
  const chip = frame.locator('a.tchip[href="#t26"]');
  await expect(chip).toHaveAccessibleName('Tooth 26, upper left first molar: In progress');
  const box = await chip.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(frame.locator('#t26')).toBeVisible();
  await expect(frame.locator('#t16')).toBeHidden();
  await expect(frame.locator('.thint')).toBeHidden();
  const inner = (await (await page.locator('#f').elementHandle())!.contentFrame())!;
  expect(inner.url()).toBe('about:srcdoc#t26');
});

test('the teeth links work from the keyboard alone', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari only tabs to links with the Option key unless the user changed a setting');
  await page.route('http://page.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><iframe id="f" title="page" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" style="width:100%;height:100vh;border:0"></iframe>`,
    }),
  );
  await page.goto('http://page.test/p/abc#key');
  const frame = page.frameLocator('#f');
  await frame.locator('svg a[href="#t16"]').focus();
  await page.keyboard.press('Enter');
  await expect(frame.locator('#t16')).toBeVisible();
});
