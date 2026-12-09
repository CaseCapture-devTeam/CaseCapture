import { webcrypto } from 'node:crypto';
import { expect, type BrowserContext, type Frame, type Page } from '@playwright/test';

/**
 * The public share page (/s/:id#key) opened for real, with a made-up case: the page is encrypted here exactly the way the app does it (format "CCS1"), and the
 * server's two public answers (the encrypted bytes, the visit counters) come from inside the browser. Nothing leaves the machine and no account is needed.
 */

const b64url = (u8: Uint8Array) => Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The encrypted bytes of a page and the key for the link's `#`. */
export async function sealPage(html: string): Promise<{ keyB64: string; bytes: Buffer }> {
  const raw = webcrypto.getRandomValues(new Uint8Array(32));
  const key = await webcrypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(html)));
  const out = new Uint8Array(16 + cipher.length);
  out.set([0x43, 0x43, 0x53, 0x31], 0); // "CCS1"
  out.set(iv, 4);
  out.set(cipher, 16);
  return { keyB64: b64url(raw), bytes: Buffer.from(out) };
}

/** A new 16-character link id each time: the share page keeps a page it opened for a day under its id (a refresh must still work), so a second page needs a second id. */
const newShareId = (): string => b64url(webcrypto.getRandomValues(new Uint8Array(12)));

/** Answer the share page's calls (the registered LAST answer wins in Playwright, so the catch-all goes first). */
export async function routeShare(context: BrowserContext, bytes: Buffer): Promise<void> {
  await context.route('**/v1/**', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":{"code":"not_found","message":"e2e"}}' }));
  await context.route('**/v1/public/share/**', (r) => {
    const req = r.request();
    const isBytes = req.method() === 'GET' && !/\/(visit|beacon)$/.test(new URL(req.url()).pathname);
    return isBytes ? r.fulfill({ status: 200, contentType: 'application/octet-stream', body: bytes }) : r.fulfill({ status: 204 });
  });
}

/**
 * Open the share page for this case page and wait until the case is drawn inside its frame. Returns the frame. `lang` is the VISITOR's language (the app's own language on the device and an old saved link-page choice):
 * the shared case ignores both and is English, except a page that was built only in Arabic, which shows its own language. Pass `lang` 'ar' to prove that.
 */
export async function openShare(page: Page, html: string, lang: 'en' | 'ar', theme?: 'light' | 'dark', address = ''): Promise<Frame> {
  const { keyB64, bytes } = await sealPage(html);
  await page.addInitScript(([l, th]) => {
    try {
      localStorage.setItem('cc.lang', l!);
      // (an old saved choice of a link page: the shared case no longer looks at it)
      localStorage.setItem('cc.linkLang', l!);
      if (th) localStorage.setItem('cc.theme', th);
    } catch {
      /* storage blocked */
    }
  }, [lang, theme ?? ''] as const);
  await routeShare(page.context(), bytes);
  await page.goto(`/s/${newShareId()}${address}#${keyB64}`);
  await expect(page.locator('iframe')).toBeVisible();
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.waitForSelector('.sec');
  // the page's own script has laid itself out, and the entrance animations have run
  await frame.waitForFunction(() => document.documentElement.classList.contains('js'));
  await page.waitForTimeout(1500);
  return frame;
}

/** Everything that is wider than the screen, in plain words (an empty list is a pass). `flow` = the case page runs in one of the modes where the deck itself is not a sideways scroller. */
export function sideways(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const slides = !!document.querySelector('.m-slides');
    // wider than its box AND able to scroll sideways (auto / scroll): a box that clips or hides its overflow (a soft glow sticking out) cannot be dragged
    const wider = (label: string, el: Element, onlyIfScrolls: boolean) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (onlyIfScrolls && !/^(auto|scroll)$/.test(getComputedStyle(el).overflowX)) return;
      out.push(`${label} is ${el.scrollWidth}px wide on a ${el.clientWidth}px box`);
    };
    wider('the frame document', document.documentElement, false);
    wider('the frame body', document.body, false);
    if (window.scrollX !== 0) out.push(`the frame document is scrolled sideways by ${window.scrollX}px`);
    const scroller = document.querySelector('.scroller');
    if (scroller && !slides) wider('the scroller', scroller, true);
    const secs = Array.from(document.querySelectorAll('.sec'));
    secs.forEach((s, i) => wider(`section ${i}`, s, true));
    if (slides && scroller && scroller.scrollWidth !== secs.length * vw) out.push(`the deck is ${scroller.scrollWidth}px wide for ${secs.length} slides of ${vw}px`);
    return out;
  });
}

/** Push the case sideways the way a trackpad would (a sideways wheel over its middle), then say what moved. Not possible in mobile WebKit: then nothing is reported here. */
export async function triedToPan(page: Page, frame: Frame): Promise<string[]> {
  const box = (await page.locator('iframe').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  try {
    await page.mouse.wheel(220, 0);
  } catch {
    // mobile WebKit has no mouse wheel: there the question is answered by `sideways` alone (which reads which boxes can scroll sideways at all)
    return [];
  }
  await page.waitForTimeout(400);
  return frame.evaluate(() => {
    const out: string[] = [];
    const slides = !!document.querySelector('.m-slides');
    if (window.scrollX !== 0) out.push(`document scrollX=${window.scrollX}`);
    const scroller = document.querySelector('.scroller');
    if (scroller && !slides && scroller.scrollLeft !== 0) out.push(`scroller scrollLeft=${scroller.scrollLeft}`);
    document.querySelectorAll('.sec').forEach((s, i) => {
      if (s.scrollLeft !== 0) out.push(`section ${i} scrollLeft=${s.scrollLeft}`);
    });
    return out;
  });
}

/** The share page's own top bar and the page around the frame: nothing wider than the screen, one line high, all three buttons whole and on screen. */
export function barProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`the share page is ${document.documentElement.scrollWidth}px wide on a ${vw}px screen`);
    const bar = document.querySelector('[data-share-bar]') as HTMLElement | null;
    if (!bar) return [...out, 'no top bar'];
    const row = bar.firstElementChild as HTMLElement;
    if (row.scrollWidth > row.clientWidth + 1) out.push(`the bar row is ${row.scrollWidth}px wide in ${row.clientWidth}px`);
    if (bar.getBoundingClientRect().height > 60) out.push(`the bar is ${Math.round(bar.getBoundingClientRect().height)}px high (it wrapped)`);
    for (const sel of ['[data-share-how]', '[data-share-cta]']) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) {
        out.push(`${sel} is missing`);
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height < 40) out.push(`${sel} is not shown (${Math.round(r.width)}x${Math.round(r.height)})`);
      if (r.left < -0.5 || r.right > vw + 0.5) out.push(`${sel} sticks out: ${Math.round(r.left)}..${Math.round(r.right)} on a ${vw}px screen`);
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${sel} text is cut`);
    }
    return out;
  });
}
