import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '@playwright/test';
import { test as appTest, signIn } from './support/test';

/**
 * A shared case on wide screens (docs/round-34-preview/): the share viewer's top bar over the case page, whose hero is a centred composition. Not part of the normal run: switch it on with
 *   SHARE_WIDE=1 SHARE_WIDE_TAG=before npx playwright test -c e2e/share-wide-preview.config.ts      (pictures named ...-before.png)
 *   SHARE_WIDE=1 SHARE_WIDE_TAG=after  npx playwright test -c e2e/share-wide-preview.config.ts      (pictures named ...-after.png, and the measurements)
 * The case page is built in the browser from the test fixture (drawn photos, no patient), locked with the app's own share crypto, and handed to the viewer in place of the server's answer.
 */
const on = process.env.SHARE_WIDE === '1';
const TAG = process.env.SHARE_WIDE_TAG ?? 'after';
const OUT = new URL('../../../docs/round-34-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let seq = 0;
/** A fresh link id per page shown (the viewer keeps a page it opened for a day, per id). */
const nextId = () => `Wide${String(++seq).padStart(4, '0')}TestWide`;

interface Opts {
  lang: 'en' | 'ar';
  output?: Record<string, unknown>;
}
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const build = (o: Opts) => `(async () => {
  const o = ${JSON.stringify(o)};
  const { buildLivePreviewContext } = await import('/src/features/export/context.ts');
  const { fakeThumbs, fixtureCase } = await import('/src/features/export/preview/fixtures.ts');
  const { buildInteractiveHtml } = await import('/src/features/export/html/index.ts');
  const { generateKey, encryptHtml } = await import('/src/features/share/crypto.ts');
  const { doctorMeta } = await import('/src/features/share/visit.ts');
  const f = fixtureCase('ortho', { lang: o.lang });
  f.c.output = { ...f.c.output, ...(o.output || {}) };
  f.c.beforeIds = [f.photos[0].id];
  f.c.afterIds = [f.photos[3].id];
  f.c.heroId = f.photos[0].id;
  f.photos.slice(0, 5).forEach((p) => { p.cover = true; });
  f.c.patient.name = o.lang === 'ar' ? 'منى حسن' : 'Mona Hassan';
  const brand = { clinic: o.lang === 'ar' ? 'يوسف سامي عباس' : 'Yousef Samy Abbas', doctor: o.lang === 'ar' ? 'د. يوسف سامي عباس' : 'Dr. Yousef Samy Abbas', logoDataUrl: ${JSON.stringify(LOGO)} };
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand, watermark: null });
  let html = await buildInteractiveHtml(ctx);
  // drawn pictures instead of the fixture's blob addresses (a face-like oval on a soft ground, in a few colours)
  const hues = [200, 28, 150, 330, 260, 60];
  html = html.replace(/blob:thumb-[A-Za-z0-9_-]+/g, (m) => {
    const h = hues[[...m].reduce((a, ch) => a + ch.charCodeAt(0), 0) % hues.length];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="hsl(' + h + ',30%,28%)"/><ellipse cx="400" cy="300" rx="170" ry="220" fill="hsl(' + h + ',40%,70%)"/><rect x="330" y="380" width="140" height="40" rx="20" fill="#fff"/></svg>';
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  });
  const meta = doctorMeta(brand.doctor);
  if (meta) html = html.replace('<meta charset="utf-8">', (m) => m + meta);
  const { key, keyB64 } = await generateKey();
  const bytes = await encryptHtml(html, key);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return { b64: btoa(bin), keyB64 };
})()`;

async function openShared(page: Page, o: Opts, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.goto('/');
  await page.evaluate(() => sessionStorage.clear());
  const ID = nextId();
  const made = await page.evaluate<{ b64: string; keyB64: string }>(build(o));
  const bytes = Buffer.from(made.b64, 'base64');
  await page.route(`**/v1/public/share/${ID}`, (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: bytes }));
  await page.route(`**/v1/public/share/${ID}/**`, (route) => route.fulfill({ status: 204, body: '' }));
  await page.addInitScript((lang) => localStorage.setItem('cc.lang', lang), o.lang);
  await page.goto(`/s/${ID}#${made.keyB64}`);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.hero-grid')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500); // the section's reveal finishes
  return frame;
}

const shots = [
  { file: `share-wide-${TAG}.png`, viewport: { width: 1920, height: 1080 }, o: { lang: 'en' } as Opts },
  { file: `share-wide-ar-1440-${TAG}.png`, viewport: { width: 1440, height: 900 }, o: { lang: 'ar' } as Opts },
  { file: `share-follow-phone-390-en.png`, viewport: { width: 390, height: 844 }, o: { lang: 'en' } as Opts, only: 'after' },
  { file: `share-wide-left-look-${TAG}.png`, viewport: { width: 1920, height: 1080 }, o: { lang: 'en', output: { istyle: 'cobalt' } } as Opts },
];
for (const s of shots) {
  test(`picture ${s.file}`, async ({ page }) => {
    test.skip(!on, 'only when SHARE_WIDE=1');
    test.skip('only' in s && s.only !== TAG, 'a picture of the new button is taken once');
    mkdirSync(OUT, { recursive: true });
    await openShared(page, s.o, s.viewport);
    await page.screenshot({ path: OUT + s.file });
  });
}

/** The looks the share page offers: every colour style with its own composition, and every arrangement. */
const STYLES = ['aurora', 'onyx', 'cobalt', 'ivory', 'noir', 'blush', 'emerald', 'amber', 'clinical', 'slate', 'sunset', 'forest', 'royal', 'mono', 'coral', 'arctic'];
const ARRANGE = ['cards', 'editorial', 'panel', 'minimal', 'compact', 'spotlight', 'stack', 'wide'];
const MOTION = ['flow', 'slides', 'cinematic'];
const looks: { name: string; output: Record<string, unknown> }[] = [
  ...STYLES.map((s) => ({ name: `style ${s}`, output: { istyle: s } })),
  ...ARRANGE.map((a) => ({ name: `arrange ${a}`, output: { arrange: a } })),
  ...MOTION.map((m) => ({ name: `motion ${m}`, output: { motion: m } })),
  ...['dark', 'journal', 'patient'].map((s) => ({ name: `export style ${s}`, output: { style: s } })),
];

/** The hero is a centred composition: its content sits equally far from both sides, the header row and the dots follow the same content width. */
const measure = `(() => {
  const r = (el) => { const b = el && el.getBoundingClientRect(); return b ? { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height } : null; };
  const d = document;
  const q = (s) => d.querySelector(s);
  const rtl = d.documentElement.dir === 'rtl';
  return { vw: innerWidth, rtl, grid: r(q('.hero-grid')), img: r(q('.hero-img img')), txt: r(q('.hero-txt')), brand: r(q('.topbar .brand')), presenter: r(q('.topbar .presenter')), nav: r(q('.nav')), hasImg: !!q('.hero.has-img') };
})()`;

for (const w of [1280, 1440, 1920, 2560]) {
  test(`the hero is balanced at ${w} px in every look`, async ({ page }) => {
    test.skip(!on, 'only when SHARE_WIDE=1');
    test.setTimeout(900_000);
    const problems: string[] = [];
    for (const look of looks.filter((l) => !process.env.SHARE_WIDE_ONLY || l.name.includes(process.env.SHARE_WIDE_ONLY))) {
      const frame = await openShared(page, { lang: 'en', output: look.output }, { width: w, height: Math.round((w * 9) / 16) });
      const m = await frame.locator('body').evaluate((_, code) => (0, eval)(code), measure);
      if (process.env.SHARE_WIDE_LOG) console.log(look.name, w, JSON.stringify({ g: m.grid && [Math.round(m.grid.l), Math.round(m.grid.r)], i: m.img && [Math.round(m.img.l), Math.round(m.img.r)], b: m.brand && Math.round(m.brand.l), p: m.presenter && Math.round(m.presenter.r), n: m.nav && [Math.round(m.nav.l), Math.round(m.nav.r)], hasImg: m.hasImg }));
      const tol = 2;
      if (m.hasImg && m.grid) {
        const left = m.grid.l;
        const right = m.vw - m.grid.r;
        if (Math.abs(left - right) > tol + 1) problems.push(`${look.name} @${w}: grid margins ${Math.round(left)} / ${Math.round(right)}`);
        if (w >= 1440 && m.img && m.img.w < m.grid.w * 0.4) problems.push(`${look.name} @${w}: photo too small (${Math.round(m.img.w)} of ${Math.round(m.grid.w)})`);
      }
      if (m.grid && m.grid.w > 1300 && !look.name.includes('wide')) problems.push(`${look.name} @${w}: hero wider than the content width (${Math.round(m.grid.w)})`);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

/** The Followed cases section of the Cases page (phone, Arabic): the follows are kept on this device (their title was read from the decrypted page) and the server's list says which are alive or updated. */
appTest('picture followed cases (phone 390, Arabic)', async ({ page, context, api }) => {
  appTest.skip(!on || TAG !== 'after', 'only when SHARE_WIDE=1 and the tag is after');
  void api;
  mkdirSync(OUT, { recursive: true });
  const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
  await context.addInitScript(() => {
    localStorage.setItem('cc.lang', 'ar');
    localStorage.setItem('cc.theme', 'light');
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.route('**/v1/share/follows', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        follows: [
          { shareId: 'AbCdEfGhIjKlMnOp', followedAt: Date.now() - 5 * 86_400_000, alive: true, rev: 3, updatedAt: Date.now() - 3_600_000 },
          { shareId: 'ZyXwVuTsRqPoNmLk', followedAt: Date.now() - 9 * 86_400_000, alive: true, rev: 0, updatedAt: null },
          { shareId: 'QqQqQqQqQqQqQqQq', followedAt: Date.now() - 20 * 86_400_000, alive: false, rev: 1, updatedAt: null },
        ],
      }),
    }),
  );
  await page.goto('/cases');
  await page.evaluate(`(async () => {
    const key = ${JSON.stringify(KEY)};
    const { rememberFollow, markSeen } = await import('/src/features/share/follow.ts');
    const base = Date.now();
    await rememberFollow({ shareId: 'AbCdEfGhIjKlMnOp', key, title: 'تقويم الأسنان · ازدحام', doctor: 'د. سارة حسن', followedAt: base - 5 * 86400000 });
    await markSeen('AbCdEfGhIjKlMnOp', 1);
    await rememberFollow({ shareId: 'ZyXwVuTsRqPoNmLk', key, title: 'زراعة الأسنان · سن واحد', doctor: 'د. يوسف سامي', followedAt: base - 9 * 86400000 });
    await markSeen('ZyXwVuTsRqPoNmLk', 0);
    await rememberFollow({ shareId: 'QqQqQqQqQqQqQqQq', key, title: 'لبّية · قناة', doctor: 'د. منى', followedAt: base - 20 * 86400000 });
  })()`);
  await page.reload();
  const section = page.locator('[data-testid="followed-cases"]');
  await expect(section.locator('[data-follow-id]')).toHaveCount(3, { timeout: 30_000 });
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'followed-cases-phone-390-ar.png' });
});
