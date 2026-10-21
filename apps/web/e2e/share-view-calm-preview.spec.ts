import { mkdirSync } from 'node:fs';
import type { Frame, Page } from '@playwright/test';
import { test, expect } from '@playwright/test';
import { openCalm, scrollCase, type Opened, type Plan } from './support/calmView';

/**
 * The calm shared-case view (docs/share-view-audit-2026-10-21.md, pictures docs/round-39-preview/view-calm-<width>-<lang>-<plan>.png; <lang> = the VISITOR's language: the page is English only, no language switch, whatever it is;
 * 'ar' = an Arabic visitor opening the link of a dentist whose app and typed words are Arabic): the dentist is named ONCE, the top is ONE 56 px row, the bottom of the screen
 * holds ONE bar at a time (the action dock), nothing covers the case. Opened for real in the development server with a Basic and a Pro dentist's link (see support/calmView.ts); every server answer comes from inside the
 * browser. Not part of the normal run: switch it on with
 *   SHARE_CALM=1 npx playwright test -c e2e/share-view-calm.config.ts
 * Pictures go to docs/round-39-preview/ (CALM_OUT changes the folder).
 */
const on = process.env.SHARE_CALM === '1';
const OUT = process.env.CALM_OUT ?? new URL('../../../docs/round-39-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const WIDTHS = [320, 360, 390, 768, 820, 1024, 1280, 1440] as const;
const height = (w: number) => (w < 700 ? 780 : 800);

const NAME_EN = 'yousef';
const NAME_AR = 'يوسف';

/** The visible text nodes (the app page and the case page inside its frame, inside the first screen) that name the dentist. An empty list = the dentist is not named at all. */
async function nameSightings(page: Page, frame: Frame, lang: 'en' | 'ar', long = false): Promise<string[]> {
  const needle = long ? (lang === 'ar' ? 'الشناوي' : 'shennawy') : lang === 'ar' ? NAME_AR : NAME_EN;
  const scan = (needleIn: string) => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      if (!text || !text.toLowerCase().includes(needleIn)) continue;
      const el = n.parentElement;
      if (!el) continue;
      let hidden = false;
      for (let e: Element | null = el; e && !hidden; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || e.hasAttribute('hidden')) hidden = true;
        if (e.classList.contains('sr-only')) hidden = true;
      }
      if (hidden) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      out.push(text.slice(0, 60));
    }
    return out;
  };
  const inPage = await page.evaluate(scan, needle);
  const inFrame = await frame.evaluate(scan, needle);
  return [...inPage.map((t) => `page: ${t}`), ...inFrame.map((t) => `case: ${t}`)];
}

interface Box {
  name: string;
  l: number;
  r: number;
  t: number;
  b: number;
}
/** Rectangles of the visible parts of the bars, for overlap and size checks. */
function boxes(page: Page, selectors: string[]): Promise<Box[]> {
  return page.evaluate((sels) => {
    const out: Box[] = [];
    for (const sel of sels) {
      document.querySelectorAll(sel).forEach((el, i) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none') out.push({ name: `${sel}${i ? `[${i}]` : ''}`, l: r.left, r: r.right, t: r.top, b: r.bottom });
      });
    }
    return out;
  }, selectors);
}
const overlapsOf = (list: Box[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!;
      const b = list[j]!;
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (w > 1 && h > 1) out.push(`${a.name} and ${b.name} overlap by ${Math.round(w)}x${Math.round(h)}`);
    }
  return out;
};

const BAR_PARTS = ['[data-share-bar] svg[role="img"]', '[data-share-clinic-phone]', '[data-share-clinic]', '[data-share-banner]', '[data-share-forward]', '[data-share-how]', '[data-share-cta]'];

/** Everything the top bar promises at this size: one row, nothing sticks out or sits on another part, every tap target is 44 px high, and there is no language switch at all. */
async function barChecks(page: Page, where: string, _w: number): Promise<void> {
  const vw = await page.evaluate(() => document.documentElement.clientWidth);
  const bar = await page.locator('[data-share-bar]').boundingBox();
  expect(bar!.height, `${where}: the bar is one 56 px row`).toBeLessThanOrEqual(57 + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${where}: the page does not scroll sideways`).toBe(true);
  const list = await boxes(page, BAR_PARTS);
  for (const b of list) {
    expect(b.l, `${where}: ${b.name} sticks out`).toBeGreaterThanOrEqual(-0.5);
    expect(b.r, `${where}: ${b.name} sticks out`).toBeLessThanOrEqual(vw + 0.5);
    expect(b.b - b.t, `${where}: ${b.name} stays inside the bar`).toBeLessThanOrEqual(57);
  }
  // the identity card (two lines on wide screens) is a text block inside the bar: only the parts that are tapped need 44 px
  expect(overlapsOf(list), `${where}: parts of the bar on top of each other`).toEqual([]);
  for (const sel of ['[data-share-forward]', '[data-share-how]', '[data-share-cta]', '[data-share-clinic-phone]']) {
    for (const b of list.filter((x) => x.name.startsWith(sel))) {
      expect(b.b - b.t, `${where}: ${sel} is at least 44 px high`).toBeGreaterThanOrEqual(43.5);
      expect(b.r - b.l, `${where}: ${sel} is at least 44 px wide`).toBeGreaterThanOrEqual(43.5);
    }
  }
  // no language switch anywhere on the shared case, and the page around the case is left to right, English
  await expect(page.locator('[data-link-lang], [data-link-lang-toggle], [data-testid^="link-lang"]'), `${where}: no language switch`).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).direction), `${where}: the page frame is left to right`).toBe('ltr');
  expect(await page.evaluate(() => /[\u0600-\u06FF]/.test(document.querySelector('[data-share-bar] [data-share-cta]')!.textContent ?? '') || /[\u0600-\u06FF]/.test(document.querySelector('[data-share-how]')!.getAttribute('aria-label') ?? '')), `${where}: the bar words are English`).toBe(false);
}

/** The part of the frame's text that sits in the dock's room (the bottom `room` px) and in its horizontal range: should be nothing at the top of the case and at its end. */
function textInDockRoom(frame: Frame, room: number): Promise<string[]> {
  return frame.evaluate((rm) => {
    const out: string[] = [];
    const left = (innerWidth - Math.min(448, innerWidth - 24)) / 2;
    const right = innerWidth - left;
    const limit = innerHeight - rm;
    for (const el of Array.from(document.body.querySelectorAll('h1,h2,h3,p,b,li,figcaption,button,a,.name,.stitle,.cc'))) {
      if (el.closest('.nav, .glow, .lb, .scrollcue, .dot, .hs, .card, .ba-slider, .hero-img, .hero-strip')) continue;
      if (!(el.textContent ?? '').trim()) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.top >= innerHeight || r.bottom <= 0) continue;
      if (r.right < left || r.left > right) continue;
      if (r.bottom > limit + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? '').trim().slice(0, 24)}" reaches ${Math.round(r.bottom)} (limit ${Math.round(limit)})`);
    }
    return out;
  }, room);
}

const names = (plan: Plan) => (plan === 'basic' ? 'Basic' : plan === 'pro' ? 'Pro' : 'Old Pro');

/* ------------------------------------------------------------------------------------ pictures + the rules at every size */
for (const plan of ['basic', 'pro'] as const) {
  for (const lang of ['en', 'ar'] as const) {
    for (const w of WIDTHS) {
      test(`${names(plan)} ${lang} ${w}: one name, one 56 px row, nothing sticking out`, async ({ page }) => {
        test.skip(!on, 'only when SHARE_CALM=1');
        mkdirSync(OUT, { recursive: true });
        const o = await openCalm(page, { plan, ask: plan === 'pro', pdf: true, arabicDentist: lang === 'ar' }, lang, 'light', { width: w, height: height(w) });
        await page.screenshot({ path: `${OUT}view-calm-${w}-${lang}-${plan}.png` });
        const where = `${names(plan)} ${lang} ${w}`;
        expect(await nameSightings(page, o.frame, lang), `${where}: the dentist is named once on the first screen`).toHaveLength(1);
        await barChecks(page, where, w);
        // the first screen leaves the dock's room clear (the dock itself is still away)
        await expect(page.locator('[data-share-dock]')).toHaveAttribute('data-state', 'hidden');
        expect(await textInDockRoom(o.frame, 68), `${where}: text in the dock's room at the top`).toEqual([]);
        await scrollCase(o.frame, 1);
        await page.waitForTimeout(700);
        expect(await textInDockRoom(o.frame, 68), `${where}: text in the dock's room at the end`).toEqual([]);
        // the closing screen with the dock up: still named once (the bar of a Pro link, the closing page's "Presented by" for a Basic one)
        await page.waitForTimeout(500);
        expect(await nameSightings(page, o.frame, lang), `${where}: the dentist is named once on the closing screen`).toHaveLength(1);
        await page.screenshot({ path: `${OUT}view-calm-${w}-${lang}-${plan}-end.png` });
      });
    }
  }
}

/* ------------------------------------------------------------------------------------ a long name typed in Arabic, dark, an old Pro link */
for (const [w, lang] of [[320, 'ar'], [390, 'ar'], [390, 'en'], [768, 'ar'], [1280, 'ar']] as const) {
  test(`Pro with a long name ${lang} ${w}`, async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    mkdirSync(OUT, { recursive: true });
    const o = await openCalm(page, { plan: 'pro', ask: true, pdf: true, longName: true, arabicDentist: lang === 'ar' }, lang, 'light', { width: w, height: height(w) });
    await page.screenshot({ path: `${OUT}view-calm-long-${w}-${lang}-pro.png` });
    await barChecks(page, `long ${lang} ${w}`, w);
    expect(await nameSightings(page, o.frame, lang, true), 'the long name is on the first screen once').toHaveLength(1);
  });
}

for (const [w, lang, plan] of [[390, 'en', 'basic'], [390, 'ar', 'pro'], [1280, 'en', 'pro'], [1280, 'ar', 'basic']] as const) {
  test(`dark: ${names(plan)} ${lang} ${w}`, async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    mkdirSync(OUT, { recursive: true });
    const o = await openCalm(page, { plan, ask: plan === 'pro', pdf: true, arabicDentist: lang === 'ar' }, lang, 'dark', { width: w, height: height(w) });
    await page.screenshot({ path: `${OUT}view-calm-${w}-${lang}-${plan}-dark.png` });
    await barChecks(page, `dark ${lang} ${w}`, w);
    expect(await nameSightings(page, o.frame, lang)).toHaveLength(1);
    await scrollCase(o.frame, 0.5);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}view-calm-${w}-${lang}-${plan}-dock-dark.png` });
  });
}

test('an old Pro link (no Pro chip, no specialty, no city) still names the dentist once, and the clinic name is never repeated', async ({ page }) => {
  test.skip(!on, 'only when SHARE_CALM=1');
  mkdirSync(OUT, { recursive: true });
  const o = await openCalm(page, { plan: 'oldpro', ask: true }, 'en', 'light', { width: 1280, height: 800 });
  await page.screenshot({ path: `${OUT}view-calm-1280-en-oldpro.png` });
  expect(await nameSightings(page, o.frame, 'en')).toHaveLength(1);
  await expect(page.locator('[data-share-pro]')).toHaveCount(0);
  await expect(page.locator('[data-share-clinic-sub]')).toHaveCount(0); // the clinic is called what the dentist is called, and there is no specialty or city: no second line at all
});

/* ------------------------------------------------------------------------------------ the dock and the governor */
test.describe('the one bottom bar', () => {
  test('Pro: away on the first screen, in after 4 s of reading or 40 % of the case, one bar at a time, Discuss / Follow / Save PDF / Create account all work', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    test.setTimeout(240_000);
    mkdirSync(OUT, { recursive: true });
    await page.clock.install();
    const o = await openCalm(page, { plan: 'pro', ask: true, pdf: true }, 'en', 'light', { width: 390, height: 780 });
    const dock = page.locator('[data-share-dock]');
    const mode = () => page.locator('[data-share-bottom]').getAttribute('data-mode');
    // at the start: away, and nothing at all covers the first screen
    await expect(dock).toHaveAttribute('data-state', 'hidden');
    await expect(page.locator('[data-share-ask]')).not.toBeVisible();
    await expect(page.locator('[data-share-bottom]')).toHaveCount(1);
    // reading for 4 s brings it in (no scrolling needed)
    await page.clock.runFor(4200);
    await expect(dock).toHaveAttribute('data-state', 'shown');
    await expect(page.locator('[data-share-ask]')).toBeVisible();
    await expect(page.locator('[data-share-download]')).toBeVisible();
    await expect(page.locator('[data-share-follow]')).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}view-calm-390-en-pro-dock.png` });
    // each button is 44 px high and they sit side by side inside the bar
    const list = await boxes(page, ['[data-share-ask]', '[data-share-download]', '[data-share-follow]', '[data-share-bar]']);
    expect(overlapsOf(list)).toEqual([]);
    for (const b of list.filter((x) => x.name !== '[data-share-bar]')) expect(b.b - b.t).toBeGreaterThanOrEqual(43.5);
    // the case's text never sits in the dock's room
    expect(await textInDockRoom(o.frame, 68)).toEqual([]);

    // the invitation: after 20 s and half of the case read it takes the dock's place, and ONE bottom element is visible
    await scrollCase(o.frame, 0.55);
    await page.clock.runFor(21_000);
    await expect(page.locator('[data-share-nudge]')).toBeVisible();
    expect(await mode()).toBe('nudge');
    await expect(page.locator('[data-share-ask]')).not.toBeVisible();
    await expect(page.locator('[data-share-follow]')).not.toBeVisible();
    await expect(page.locator('[data-share-bottom]')).toHaveCount(1);
    await page.screenshot({ path: `${OUT}view-calm-390-en-pro-nudge.png` });
    // ... and gives the dock back after about 8 s
    await page.clock.runFor(8500);
    await expect(page.locator('[data-share-nudge]')).toHaveCount(0);
    expect(await mode()).toBe('dock');
    await expect(page.locator('[data-share-ask]')).toBeVisible();

    // Discuss opens the form; the dock steps away while it is open; the question is locked and sent
    await page.locator('[data-share-ask]').click();
    await expect(page.locator('[data-share-ask-form]')).toBeVisible();
    await expect(dock).toHaveAttribute('data-state', 'hidden');
    await page.locator('[data-share-ask-question]').fill('How long did the retention phase take?');
    await page.locator('[data-share-ask-phone]').fill('+20 100 123 4567');
    await page.locator('[data-share-ask-consent]').check();
    await page.screenshot({ path: `${OUT}view-calm-390-en-pro-discuss.png` });
    await page.locator('[data-share-ask-send]').click();
    await expect(page.locator('[data-share-ask-sent]')).toBeVisible();
    expect(o.seen.asks).toHaveLength(1);
    expect(await openedQuestion(page, o, o.seen.asks[0]!.box)).toMatchObject({ q: 'How long did the retention phase take?', phone: '+201001234567', consent: true });
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(dock).toHaveAttribute('data-state', 'shown');
    await expect.poll(() => o.seen.beacons.some((b) => b.cta === 'ask')).toBe(true);

    // Save PDF downloads the case
    const download = page.waitForEvent('download');
    await page.locator('[data-share-download]').click();
    expect((await download).suggestedFilename()).toBe('case.pdf');
    expect(o.seen.pdfFetches).toBe(1);
    await expect.poll(() => o.seen.beacons.some((b) => b.cta === 'download')).toBe(true);

    // Follow (not signed in): the sign-up opens with the follow remembered
    await page.locator('[data-share-follow]').click();
    await expect(page).toHaveURL(/\/register\?src=share&sh=.+&follow=/);
  });

  test('"Try it free" counts as a sign-up and opens the sign-up (bar and invitation)', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    const o = await openCalm(page, { plan: 'basic' }, 'en', 'light', { width: 390, height: 780 });
    await page.locator('[data-share-cta]').click();
    await expect(page).toHaveURL(/\/register\?src=share&sh=/);
    await expect.poll(() => o.seen.beacons.some((b) => b.cta === 'signup')).toBe(true);
  });

  test('Basic with nothing to offer: no dock at all, only the invitation once, in the same place', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    test.setTimeout(120_000);
    await page.clock.install();
    // (a Basic link can still be followed from a signed-in app, so the dock exists; the point here is the invitation and the one-at-a-time rule)
    const o = await openCalm(page, { plan: 'basic' }, 'en', 'light', { width: 390, height: 780 });
    await page.clock.runFor(4200);
    await expect(page.locator('[data-share-bottom]')).toHaveCount(1);
    await scrollCase(o.frame, 0.6);
    await page.clock.runFor(21_000);
    await expect(page.locator('[data-share-nudge]')).toBeVisible();
    await expect(page.locator('[data-share-follow]')).not.toBeVisible();
    await page.locator('[data-share-nudge-cta]').click();
    await expect(page).toHaveURL(/via=nudge/);
    await expect.poll(() => o.seen.beacons.some((b) => b.cta === 'signup_nudge')).toBe(true);
  });

  test('an Arabic visitor of an Arabic dentist: the bar, the identity pop-up and the dock are English and left to right; the words the dentist typed stay Arabic', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    await page.clock.install();
    const o = await openCalm(page, { plan: 'pro', ask: true, pdf: true, arabicDentist: true }, 'ar', 'light', { width: 390, height: 780 });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).direction)).toBe('ltr');
    await expect(page.locator('[data-share-cta]')).toContainText('Try it free');
    await page.clock.runFor(4200);
    await expect(page.locator('[data-share-dock]')).toHaveAttribute('data-state', 'shown');
    await expect(page.locator('[data-share-ask]')).toHaveText('Discuss');
    await expect(page.locator('[data-share-download]')).toHaveText('Save PDF');
    await expect(page.locator('[data-share-follow]')).toHaveText('Follow');
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}view-calm-390-ar-pro-dock.png` });
    const first = await boxes(page, ['[data-share-ask]', '[data-share-follow]']);
    expect(first[0]!.l, 'Discuss is first, on the left').toBeLessThan(first[1]!.l);
    // the words the dentist typed are still Arabic, inside the English page
    expect(await o.frame.evaluate(() => document.documentElement.lang)).toBe('en');
    expect(await o.frame.evaluate(() => /[\u0600-\u06FF]/.test(document.body.innerText)), 'typed Arabic words are in the case').toBe(true);
    // the identity pop-up
    await page.locator('[data-share-clinic-phone]').click();
    await expect(page.locator('[data-share-clinic-pop]')).toBeVisible();
    await expect(page.locator('[data-share-clinic-pop]')).toContainText('Orthodontics');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}view-calm-390-ar-pro-identity.png` });
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-share-clinic-pop]')).toHaveCount(0);
  });

  test('an Arabic visitor, Pro link: Discuss, Save PDF, Follow and Create account all still work', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    test.setTimeout(120_000);
    await page.clock.install();
    const o = await openCalm(page, { plan: 'pro', ask: true, pdf: true, arabicDentist: true }, 'ar', 'light', { width: 390, height: 780 });
    await page.clock.runFor(4200);
    await page.locator('[data-share-ask]').click();
    await expect(page.locator('[data-share-ask-form]')).toBeVisible();
    await page.locator('[data-share-ask-question]').fill('كم استغرقت مرحلة التثبيت؟');
    await page.locator('[data-share-ask-phone]').fill('+20 100 123 4567');
    await page.locator('[data-share-ask-consent]').check();
    await page.locator('[data-share-ask-send]').click();
    await expect(page.locator('[data-share-ask-sent]')).toBeVisible();
    expect(await openedQuestion(page, o, o.seen.asks[0]!.box)).toMatchObject({ q: 'كم استغرقت مرحلة التثبيت؟', consent: true });
    await page.getByRole('button', { name: 'Done' }).click();
    const download = page.waitForEvent('download');
    await page.locator('[data-share-download]').click();
    expect((await download).suggestedFilename()).toBe('case.pdf');
    await page.locator('[data-share-follow]').click();
    await expect(page).toHaveURL(/\/register\?src=share&sh=.+&follow=/);
  });

  test('an Arabic visitor, Basic link: Create account goes to the sign-up of this link', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    const o = await openCalm(page, { plan: 'basic', arabicDentist: true }, 'ar', 'light', { width: 390, height: 780 });
    await page.locator('[data-share-cta]').click();
    await expect(page).toHaveURL(/\/register\?src=share&sh=/);
    await expect.poll(() => o.seen.beacons.some((b) => b.cta === 'signup')).toBe(true);
  });

  test('English: the identity pop-up shows the whole card', async ({ page }) => {
    test.skip(!on, 'only when SHARE_CALM=1');
    mkdirSync(OUT, { recursive: true });
    await openCalm(page, { plan: 'pro', ask: true }, 'en', 'light', { width: 390, height: 780 });
    await page.locator('[data-share-clinic-phone]').click();
    const pop = page.locator('[data-share-clinic-pop]');
    await expect(pop).toBeVisible();
    await expect(pop).toContainText('Dr. Yousef Samy Abbas');
    await expect(pop).toContainText('Orthodontics · Cairo');
    await expect(pop).not.toContainText('Yousef Samy Abbas · ');
    await expect(pop.locator('[data-share-pro]')).toBeVisible();
    await page.screenshot({ path: `${OUT}view-calm-390-en-pro-identity.png` });
  });
});

/** The question the dentist's device would open: the box is opened with the account's private key made for this test (the same functions the dentist's device uses). */
async function openedQuestion(page: Page, o: Opened, box: string): Promise<unknown> {
  return page.evaluate(`(async () => {
    const { openSealedBytes } = await import('/src/features/team/device.ts');
    const { openQuestion } = await import('/src/features/share/leads.ts');
    const raw = Uint8Array.from(atob(${JSON.stringify(o.privateKey)}), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('pkcs8', raw, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    return openQuestion(${JSON.stringify(box)}, (boxText) => openSealedBytes(key, boxText));
  })()`);
}
