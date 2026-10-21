import { mkdirSync, readFileSync } from 'node:fs';
import type { Frame, Page, TestInfo } from '@playwright/test';
import { test, expect } from './support/test';
import { ensurePack, packPath } from './support/htmlPack';
import { ENTRIES } from './support/htmlSpec';
import { barProblems, openShare, sideways, triedToPan } from './support/sharePage';
import { KEY, LINK_ID, TEAM_ID, frameFromOtherSite, routeServer, sealedBody, storageBrowser } from './support/appLink';
import { packPair } from '../src/features/export/html/langPair';

/**
 * The two LINK PAGES - the shared case (/s/<id>#key) and the link for another app (/e/<id>#key, framed by another site) - at every screen size, in English and in Arabic, light and dark:
 * nothing can be dragged sideways, the top bar stays on one line with its parts apart (logo, language switch, buttons), the language switch is there with 44 px buttons and turns the whole page
 * (the bar, the direction, the case inside), the edit buttons of the app link do not sit on top of the words, and the app link fills its frame without a second scroll bar.
 *
 * Opening the pages is real (the built app in a real engine; the server's answers come from inside the browser). A picture of every size and language is saved in docs/round-39-preview/
 * (links-<page>-<width>-<language>[-dark].png) for the owner to look at. Runs on desktop Chromium only: the other engines run the same page code.
 */

const WIDTHS = [320, 360, 390, 768, 820, 1024, 1280, 1440] as const;
const HEIGHT = 780;
const OUT = new URL('../../../docs/round-39-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

// eslint-disable-next-line no-empty-pattern -- Playwright wants a destructured first argument; this hook needs no fixture
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'the same page code runs in every engine; desktop Chromium covers the sizes');
});

const shot = async (page: Page, name: string): Promise<void> => {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}${name}.png` });
};

/** A made-up shared case in BOTH languages in one file, exactly the way the share dialog packs it (the two pages come from the export check page of this very engine). */
async function pairedPage(testInfo: TestInfo): Promise<string> {
  const en = readFileSync(packPath(testInfo, 'en-flow'), 'utf8');
  const ar = readFileSync(packPath(testInfo, 'ar-flow'), 'utf8');
  const html = packPair(en, ar, { primary: 'en', other: 'ar' });
  expect(html.length, 'the two pages were paired').toBeGreaterThan(en.length);
  return html;
}

/** The parts of a bar must not sit on top of each other, nor stick out of the screen. `pairs` = selectors (all matches count). */
function overlaps(page: Page | Frame, selectors: string[]): Promise<string[]> {
  return page.evaluate((sels) => {
    const vw = document.documentElement.clientWidth;
    const boxes: { name: string; r: DOMRect }[] = [];
    for (const sel of sels) {
      document.querySelectorAll(sel).forEach((el, i) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') boxes.push({ name: `${sel}${i ? `[${i}]` : ''}`, r });
      });
    }
    const out: string[] = [];
    for (const b of boxes) if (b.r.left < -0.5 || b.r.right > vw + 0.5) out.push(`${b.name} sticks out: ${Math.round(b.r.left)}..${Math.round(b.r.right)} on a ${vw}px screen`);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!.r;
        const b = boxes[j]!.r;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 1 && h > 1) out.push(`${boxes[i]!.name} and ${boxes[j]!.name} overlap by ${Math.round(w)}x${Math.round(h)}`);
      }
    return out;
  }, selectors);
}

/** What sticks out of the screen inside the case page (the same question the phone specs ask). */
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

/** The small edit buttons of the app link's page: none sits on top of another, none covers the words next to it, none sticks out. */
function editButtonProblems(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.ed-b')).filter((b) => b.getBoundingClientRect().width > 0);
    const rect = (b: HTMLElement) => b.getBoundingClientRect();
    buttons.forEach((b, i) => {
      const r = rect(b);
      if (r.left < -0.5 || r.right > vw + 0.5) out.push(`edit button ${i} sticks out: ${Math.round(r.left)}..${Math.round(r.right)} on a ${vw}px screen`);
      if (r.width < 27 || r.height < 27) out.push(`edit button ${i} is only ${Math.round(r.width)}x${Math.round(r.height)}`);
      for (let j = i + 1; j < buttons.length; j++) {
        const o = rect(buttons[j]!);
        const w = Math.min(r.right, o.right) - Math.max(r.left, o.left);
        const h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
        if (w > 1 && h > 1) out.push(`edit buttons ${i} and ${j} overlap by ${Math.round(w)}x${Math.round(h)}`);
      }
      // the words of the line the button sits in (the text beside it, not inside it)
      let host: HTMLElement | null = b.parentElement;
      while (host && getComputedStyle(host).display === 'inline') host = host.parentElement;
      if (!host) return;
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent?.trim() || b.contains(n)) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const t of Array.from(range.getClientRects())) {
          const w = Math.min(r.right, t.right) - Math.max(r.left, t.left);
          const h = Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top);
          if (w > 2 && h > 4) out.push(`edit button ${i} covers the words "${(n.textContent ?? '').trim().slice(0, 30)}" by ${Math.round(w)}x${Math.round(h)}`);
        }
      }
    });
    return out;
  });
}

/** The switch is two buttons from 360 px up and one button (the other language) below it (the app link page). The shared case page holds more in its bar: one button under 768 px (`SHARE_NARROW`), two segments (36 px drawn, 44 px tapped) from there. */
const NARROW = 360;
const SHARE_NARROW = 768;
const switchButtons = (page: Page | Frame, width: number, narrow = NARROW) => (width < narrow ? page.locator('[data-link-lang-toggle]') : page.locator('[data-link-lang] button'));
/** Tap the language (the one-button form taps the other language, whichever that is). */
const pickLang = (page: Page | Frame, width: number, lang: 'en' | 'ar', narrow = NARROW) => (width < narrow ? page.locator('[data-link-lang-toggle]').click() : page.getByTestId(`link-lang-${lang}`).click());
const computedDir = (f: Page | Frame) => f.evaluate(() => getComputedStyle(document.documentElement).direction);

const langOf = (frame: Frame): Promise<string> => frame.evaluate(() => document.documentElement.lang).catch(() => '');
/** Wait until the case page in this language is drawn. `frame` may be a function: a page that is built again gets a new frame, and the old one goes away. */
async function waitForLang(frame: Frame | (() => Frame | undefined), lang: 'en' | 'ar'): Promise<void> {
  const now = () => (typeof frame === 'function' ? frame() : frame);
  await expect.poll(async () => (now() ? langOf(now()!) : ''), { timeout: 20_000 }).toBe(lang);
  await now()!.waitForSelector('.sec');
  await now()!.waitForFunction(() => document.documentElement.classList.contains('js'));
}

/* ------------------------------------------------------------------------------------------------ the shared case page */

test.describe('the shared case page (/s/)', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(900_000);
    if (testInfo.project.name === 'chromium') await ensurePack(browser, testInfo, ENTRIES.filter((e) => e.key === 'en-flow' || e.key === 'ar-flow'));
  });

  /** Everything the page promises at this size and language. */
  async function checkShare(page: Page, frame: Frame, lang: 'en' | 'ar', where: string, width: number): Promise<void> {
    expect(await barProblems(page), `${where}: the page and its top bar`).toEqual([]);
    expect(await overlaps(page, ['[data-share-bar] svg[role="img"]', '[data-link-lang] button', '[data-link-lang-toggle]', '[data-share-forward]', '[data-share-how]', '[data-share-cta]']), `${where}: the parts of the bar`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), `${where}: the page itself does not scroll (the case scrolls inside its frame)`).toBe(true);
    const sw = switchButtons(page, width, SHARE_NARROW);
    await expect(sw).toHaveCount(width < SHARE_NARROW ? 1 : 2);
    for (const b of await sw.all()) {
      const box = (await b.boundingBox())!;
      if (width < SHARE_NARROW) expect(box.height, `${where}: the one switch button is 44 px high`).toBeGreaterThanOrEqual(43.5);
      else {
        // two segments: 36 px drawn, and a 44 px tap area that reaches beyond the drawn button
        expect(box.height, `${where}: the switch is 36 px tall`).toBeLessThanOrEqual(36.5);
        expect(await b.evaluate((el) => parseFloat(getComputedStyle(el, '::after').height)), `${where}: with a 44 px tap area`).toBeGreaterThanOrEqual(43.5);
      }
      expect(box.width, `${where}: and 44 px wide`).toBeGreaterThanOrEqual(43.5);
    }
    if (width >= SHARE_NARROW) await expect(page.getByTestId(`link-lang-${lang}`)).toHaveAttribute('aria-pressed', 'true');
    else await expect(page.locator('[data-link-lang-toggle]')).toHaveText(lang === 'en' ? 'العربية' : 'EN');
    expect(await computedDir(page), `${where}: the direction of the whole page`).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    expect(await computedDir(frame), `${where}: the direction of the case`).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    expect(await sideways(frame), `${where}: boxes of the case that can be dragged sideways`).toEqual([]);
    expect(await stickingOut(frame), `${where}: things of the case that stick out`).toEqual([]);
    expect(await triedToPan(page, frame), `${where}: a sideways push moved something`).toEqual([]);
  }

  for (const width of WIDTHS) {
    test(`at ${width} px: English, then the switch turns it all to Arabic - fits, one-line bar, parts apart`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: HEIGHT });
      const frame = await openShare(page, await pairedPage(testInfo), 'en', 'light');
      await waitForLang(frame, 'en');
      await shot(page, `links-share-${width}-en`);
      await checkShare(page, frame, 'en', `${width} en`, width);

      await pickLang(page, width, 'ar', SHARE_NARROW);
      await waitForLang(frame, 'ar');
      await page.waitForTimeout(1500);
      await shot(page, `links-share-${width}-ar`);
      await checkShare(page, frame, 'ar', `${width} ar`, width);
      // the choice is remembered in this browser: the same address opens in Arabic
      expect(await page.evaluate(() => localStorage.getItem('cc.linkLang'))).toBe('ar');

      // and back to English
      await pickLang(page, width, 'en', SHARE_NARROW);
      await waitForLang(frame, 'en');
      await checkShare(page, frame, 'en', `${width} en again`, width);
    });
  }

  for (const width of [360, 1280] as const) {
    for (const lang of ['en', 'ar'] as const) {
      test(`dark: at ${width} px in ${lang === 'en' ? 'English' : 'Arabic'}`, async ({ page }, testInfo) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: HEIGHT });
        await page.emulateMedia({ colorScheme: 'dark' });
        const frame = await openShare(page, await pairedPage(testInfo), lang, 'dark');
        await waitForLang(frame, lang);
        await shot(page, `links-share-${width}-${lang}-dark`);
        await checkShare(page, frame, lang, `dark ${width} ${lang}`, width);
      });
    }
  }
});

test.describe('the Pro identity card on the product bar of a shared case', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(900_000);
    if (testInfo.project.name === 'chromium') await ensurePack(browser, testInfo, ENTRIES.filter((e) => e.key === 'en-flow' || e.key === 'ar-flow'));
  });

  const METAS = '<meta name="cc-clinic" content="Smile Clinic of Dr Sara Hassan"><meta name="cc-doctor" content="Sara Hassan"><meta name="cc-brand" content="#0f5c6e,#f2c14e"><meta name="cc-spec" content="Orthodontics"><meta name="cc-spec-ar" content="تقويم الأسنان"><meta name="cc-city" content="Cairo"><meta name="cc-pro" content="1">';
  const withClinic = async (testInfo: TestInfo): Promise<string> => (await pairedPage(testInfo)).replace('<meta charset="utf-8">', (m) => m + METAS);

  /** The product's own bar is whole, and the identity card is added to it in the right place for this width. */
  async function checkClinicBar(page: Page, frame: Frame, width: number, where: string, lang: 'en' | 'ar'): Promise<void> {
    expect(await barProblems(page), `${where}: the page and its top bar`).toEqual([]);
    await expect(page.locator('header[data-share-bar]')).toBeVisible();
    await expect(page.locator('header[data-share-bar] [data-share-cta]'), `${where}: the sign-up button is still in the bar`).toBeVisible();
    await expect(page.locator('header[data-share-bar] [data-share-how]'), `${where}: and How it works`).toBeVisible();
    await expect(page.locator('[data-share-clinic-bar]')).toHaveCount(0);
    expect(await overlaps(page, ['[data-share-bar] svg[role="img"]', '[data-share-clinic-logo]', '[data-share-clinic-name]', '[data-share-clinic-sub]', '[data-share-pro]', '[data-link-lang] button', '[data-link-lang-toggle]', '[data-share-forward]', '[data-share-how]', '[data-share-cta]']), `${where}: the parts of the bar`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${where}: the page is not wider than the screen`).toBe(true);
    const phone = width < 768;
    // ONE row: a phone shows the card as a line of the bar (a tap opens the rest), a tablet or computer shows the card with its second line; never both, never a second row
    await expect(page.locator(phone ? '[data-share-clinic-slot-phone]' : '[data-share-clinic-slot]')).toBeVisible();
    await expect(page.locator(phone ? '[data-share-clinic-slot]' : '[data-share-clinic-slot-phone]')).toBeHidden();
    await expect(page.locator('[data-share-clinic-row]')).toHaveCount(0);
    expect((await page.locator('header[data-share-bar]').boundingBox())!.height, `${where}: the bar is one 56 px row`).toBeLessThanOrEqual(57);
    const name = (await page.locator('[data-share-clinic-name]:visible').boundingBox())!;
    expect(name.width, `${where}: the clinic's name still has room`).toBeGreaterThanOrEqual(width < 1024 ? 56 : 90);
    // no booking button: a shared case is for colleagues
    await expect(page.locator('[data-share-book]')).toHaveCount(0);
    if (!phone) {
      // the Pro chip is whole (the name gives way before it does), 24 px tall, on one line, inside the card
      const chip = (await page.locator('[data-share-pro]:visible').boundingBox())!;
      expect(chip.height, `${where}: the Pro chip is 24 px`).toBeCloseTo(24, 0);
      expect(chip.width, `${where}: the Pro chip is not squeezed`).toBeGreaterThanOrEqual(40);
      expect(chip.x + chip.width, `${where}: the chip is on the screen`).toBeLessThanOrEqual(width);
      expect(chip.x).toBeGreaterThanOrEqual(0);
      // the second line says the specialty and the city; the clinic is called what the dentist is called, so its name is not written again
      const subText = (await page.locator('[data-share-clinic-sub]:visible').textContent()) ?? '';
      expect(subText, `${where}: the card says the specialty and the city`).toContain(lang === 'ar' ? 'تقويم الأسنان' : 'Orthodontics');
      expect(subText).toContain('Cairo');
    } else {
      // the whole card is one tap away
      await page.locator('[data-share-clinic-phone]').click();
      const pop = page.locator('[data-share-clinic-pop]');
      await expect(pop).toBeVisible();
      await expect(pop).toContainText('Cairo');
      await expect(pop.locator('[data-share-pro]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
      // the case's own top row is taken away and the first section leaves room for the bar only
      expect(await frame.evaluate(() => getComputedStyle(document.querySelector('.topbar')!).display), `${where}: the case page's own top row is gone`).toBe('none');
      const first = await frame.evaluate(() => {
        const sec = document.querySelector('.sec');
        return sec ? parseFloat(getComputedStyle(sec).paddingTop) : 0;
      });
      expect(first, `${where}: the first section leaves room`).toBeGreaterThanOrEqual(56 + 28 - 1);
    }
    const sw = switchButtons(page, width, SHARE_NARROW);
    for (const b of await sw.all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(width < SHARE_NARROW ? 43.5 : 35.5);
  }

  for (const width of WIDTHS) {
    test(`at ${width} px: the product bar keeps its sign-up and How it works, and the identity card with its Pro chip sits apart, in both languages`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: HEIGHT });
      const frame = await openShare(page, await withClinic(testInfo), 'en', 'light');
      await waitForLang(frame, 'en');
      for (const lang of ['en', 'ar'] as const) {
        if (lang === 'ar') {
          await pickLang(page, width, 'ar', SHARE_NARROW);
          await waitForLang(frame, 'ar');
          await page.waitForTimeout(1200);
        }
        await shot(page, `share-bar-${width}-${lang}`);
        await checkClinicBar(page, frame, width, `${width} ${lang}`, lang);
        expect(await computedDir(page)).toBe(lang === 'ar' ? 'rtl' : 'ltr');
      }
    });
  }

  test('a Basic link has the same bar and no identity card', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: HEIGHT });
    const frame = await openShare(page, await pairedPage(testInfo), 'en', 'light');
    await waitForLang(frame, 'en');
    await shot(page, 'share-bar-basic-390-en');
    await expect(page.locator('header[data-share-bar] [data-share-cta]')).toBeVisible();
    await expect(page.locator('[data-share-clinic-row], [data-share-clinic-slot], [data-share-clinic-slot-phone], [data-share-pro]')).toHaveCount(0);
    expect(await barProblems(page)).toEqual([]);
  });

  test('the taps: How it works opens its page, a picture hides the bar, sign-up reports "signup" and goes to the sign-up page of this link', async ({ page, context }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: HEIGHT });
    const frame = await openShare(page, await withClinic(testInfo), 'en', 'light');
    await waitForLang(frame, 'en');
    const id = new URL(page.url()).pathname.split('/').pop()!;
    const beacons: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && /\/beacon$/.test(req.url())) beacons.push(req.postData() ?? '');
    });

    // How it works -> a new tab on /how-it-works
    const [how] = await Promise.all([context.waitForEvent('page'), page.locator('[data-share-how]').click()]);
    await how.waitForLoadState('domcontentloaded');
    expect(new URL(how.url()).pathname).toBe('/how-it-works');
    await how.close();

    // a picture opened full screen: the bar steps aside, and comes back
    await frame.evaluate(() => document.getElementById('lb')?.classList.add('on'));
    await expect(page.locator('header[data-share-bar]')).toHaveAttribute('data-hidden', '');
    await expect
      .poll(async () => {
        const b = (await page.locator('header[data-share-bar]').boundingBox())!;
        return b.y + b.height;
      })
      .toBeLessThanOrEqual(0);
    await frame.evaluate(() => document.getElementById('lb')?.classList.remove('on'));
    await expect(page.locator('header[data-share-bar]')).not.toHaveAttribute('data-hidden', '');

    // Create your free account -> the beacon says "signup", then the sign-up page of this link
    await page.locator('[data-share-cta]').click();
    await expect(page).toHaveURL(new RegExp(`/register\\?src=share&sh=${id}`));
    expect(
      beacons.some((b) => b.includes('signup')),
      `a beacon with "signup" was sent: ${JSON.stringify(beacons)}`,
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------------------------------------ the link for another app */

test.describe('the link for another app (/e/), framed by another site', () => {
  const FILL = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  /** The case page in the frame (the newest one while a rebuilt page is replacing the old). */
  const inner = (page: Page): Frame => page.frames().filter((f) => f.url() === 'about:srcdoc').at(-1)!;
  const app = (page: Page): Frame => page.frames().find((f) => f.url().includes('/e/'))!;

  async function open(page: Page, context: Parameters<typeof routeServer>[0], baseURL: string, o: { width: number; lang: 'en' | 'ar'; theme?: 'light' | 'dark' }): Promise<void> {
    await page.setViewportSize({ width: o.width, height: HEIGHT });
    await routeServer(context, await sealedBody({ rich: true }));
    await storageBrowser(context, 'has-access');
    await context.addInitScript(
      ([theme, lang]) => {
        if (location.hostname !== 'casecapture-e2e.test') return;
        try {
          localStorage.setItem('cc.theme', theme!);
          localStorage.setItem('cc.linkLang', lang!);
        } catch {
          /* no storage */
        }
      },
      [o.theme ?? 'light', o.lang] as const,
    );
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`, undefined, FILL);
    await expect.poll(() => inner(page)?.evaluate(() => !!document.querySelector('.sec')).catch(() => false), { timeout: 60_000 }).toBe(true);
    await waitForLang(() => inner(page), o.lang);
    await page.waitForTimeout(1500);
  }

  async function checkApp(page: Page, lang: 'en' | 'ar', where: string, width: number): Promise<void> {
    const shell = app(page);
    const view = inner(page);
    expect(await shell.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${where}: the page around the case can't be dragged sideways`).toBe(true);
    expect(await shell.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), `${where}: it fills the frame without a second scroll bar`).toBe(true);
    expect(await shell.evaluate(() => Math.abs((document.querySelector('[data-testid="link-frame"]') as HTMLElement).getBoundingClientRect().height - innerHeight) <= 1), `${where}: the page is as high as the frame`).toBe(true);
    expect(await overlaps(shell, ['[data-link-bar] [data-testid="link-updated"]', '[data-link-lang] button', '[data-link-lang-toggle]', '[data-testid="link-refresh"]']), `${where}: the parts of the bar`).toEqual([]);
    expect(await shell.evaluate(() => (document.querySelector('[data-link-bar]') as HTMLElement).getBoundingClientRect().height), `${where}: the bar is one line`).toBeLessThanOrEqual(48);
    const sw = switchButtons(shell, width);
    for (const b of await sw.all()) {
      const box = (await b.boundingBox())!;
      expect(box.height, `${where}: the switch buttons are at least 44 px high`).toBeGreaterThanOrEqual(43.5);
    }
    expect(await computedDir(shell), `${where}: the direction of the page around the case`).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    expect(await computedDir(view), `${where}: the direction of the case`).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    // the case's frame sits inside the page: inside it on every side
    expect(
      await shell.evaluate(() => {
        const f = document.querySelector('iframe[data-frame]') as HTMLElement;
        const r = f.getBoundingClientRect();
        return r.left >= -0.5 && r.right <= document.documentElement.clientWidth + 0.5 && r.bottom <= innerHeight + 0.5;
      }),
      `${where}: the case is inside its frame`,
    ).toBe(true);
    expect(await sideways(view), `${where}: boxes of the case that can be dragged sideways`).toEqual([]);
    expect(await stickingOut(view), `${where}: things of the case that stick out`).toEqual([]);
    const buttons = await view.evaluate(() => document.querySelectorAll('.ed-b').length);
    expect(buttons, `${where}: the page has its edit buttons`).toBeGreaterThan(5);
    expect(await editButtonProblems(view), `${where}: the edit buttons`).toEqual([]);
  }

  /** A picture of the steps (the buttons beside the words): scroll the case page to its first stage. */
  async function shotSteps(page: Page, name: string): Promise<void> {
    await inner(page).evaluate(() => document.querySelector('.tstep')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(1200);
    await shot(page, name);
    await inner(page).evaluate(() => (document.querySelector('.scroller') ?? document.scrollingElement)?.scrollTo(0, 0));
  }

  for (const width of WIDTHS) {
    test(`at ${width} px: English, then the switch rebuilds it in Arabic - fills the frame, buttons beside the words, one-line bar`, async ({ page, context, baseURL }) => {
      test.setTimeout(240_000);
      await open(page, context, baseURL!, { width, lang: 'en' });
      await shot(page, `links-applink-${width}-en`);
      if ([320, 390, 820].includes(width)) await shotSteps(page, `links-applink-${width}-en-steps`);
      await checkApp(page, 'en', `${width} en`, width);

      await pickLang(app(page), width, 'ar');
      await waitForLang(() => inner(page), 'ar');
      await page.waitForTimeout(1800);
      await shot(page, `links-applink-${width}-ar`);
      if ([320, 390, 820].includes(width)) await shotSteps(page, `links-applink-${width}-ar-steps`);
      await checkApp(page, 'ar', `${width} ar`, width);
      expect(await app(page).evaluate(() => localStorage.getItem('cc.linkLang'))).toBe('ar');
    });
  }

  for (const width of [360, 1280] as const) {
    for (const lang of ['en', 'ar'] as const) {
      test(`dark: at ${width} px in ${lang === 'en' ? 'English' : 'Arabic'}`, async ({ page, context, baseURL }) => {
        test.setTimeout(180_000);
        await page.emulateMedia({ colorScheme: 'dark' });
        await open(page, context, baseURL!, { width, lang, theme: 'dark' });
        await shot(page, `links-applink-${width}-${lang}-dark`);
        await checkApp(page, lang, `dark ${width} ${lang}`, width);
      });
    }
  }
});
