import type { Page } from '@playwright/test';

/**
 * Small questions to ask an opened web-page file. Each `page.evaluate` body is self-contained (it runs inside the page), and every one of
 * them looks at what a reader would see: computed styles and the real boxes on screen, not the file's source.
 */

/** Collect console errors, uncaught errors and failed loads while a page is open. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url().slice(0, 80)}`));
  return errors;
}

/**
 * Text and pictures that are on the page but cannot be seen: faded out (opacity), blurred, wiped away (clip-path). Things that are
 * hidden on purpose (display:none, the lightbox, the "scroll" cue, the soft glows) are not counted.
 * `scope` is a selector, or null for the whole page.
 */
export function hiddenContent(page: Page, scope: string | null): Promise<string[]> {
  return page.evaluate((scopeSel) => {
    const root = scopeSel ? document.querySelector(scopeSel) : document.body;
    if (!root) return [`scope ${scopeSel} not found`];
    const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'HEAD', 'META', 'TITLE', 'LINK']);
    const byDesign = '.scrollcue, .hint, .lb, .glow, .nav, .prog, .hs';
    const out: string[] = [];
    for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
      if (skipTags.has(el.tagName) || el.closest(byDesign)) continue;
      const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0);
      const isPhoto = el.tagName === 'IMG' && !!el.getAttribute('src');
      if (!hasText && !isPhoto) continue;
      let opacity = 1;
      let gone = false;
      let clipped = false;
      let blurred = false;
      for (let a: Element | null = el; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          gone = true;
          break;
        }
        opacity *= parseFloat(cs.opacity);
        // a clip that still shows the whole box (inset(0px ...)) hides nothing
        if (cs.clipPath && cs.clipPath !== 'none' && !/^inset\((0(px|%)?\s*)+\)$/.test(cs.clipPath)) clipped = true;
        if (cs.filter && cs.filter.includes('blur') && !/blur\(0(px)?\)/.test(cs.filter)) blurred = true;
      }
      if (gone) continue;
      if (opacity < 0.6 || clipped || blurred) {
        const label = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) || el.tagName;
        out.push(`${el.tagName.toLowerCase()}.${el.className} "${label}" opacity=${opacity.toFixed(2)}${clipped ? ' clipped' : ''}${blurred ? ' blurred' : ''}`);
      }
    }
    return out;
  }, scope);
}

/** Wait until every transition and animation that will end has ended (the endless ones, like the scroll cue, are left out). */
export function settle(page: Page): Promise<void> {
  return page.evaluate(async () => {
    for (let round = 0; round < 4; round++) {
      const running = document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity);
      if (running.length === 0) break;
      await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
    }
    // a smooth scroll is not an animation the page can list: wait until nothing has moved for a few frames
    const sc = document.getElementById('scroller');
    let last = '';
    let still = 0;
    for (let frame = 0; frame < 150 && still < 6; frame++) {
      const now = [sc?.scrollLeft, sc?.scrollTop, scrollX, scrollY, ...Array.from(document.querySelectorAll('.sec')).map((s) => s.scrollTop)].join();
      still = now === last ? still + 1 : 0;
      last = now;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
}

/** Where everything that can scroll is right now (the page, the scroller and each section): changes whenever a key press moved something. */
export const scrollSignature = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const sc = document.getElementById('scroller');
    return [sc?.scrollLeft, sc?.scrollTop, scrollX, scrollY, ...Array.from(document.querySelectorAll('.sec')).map((s) => s.scrollTop)].join();
  });

export const sectionCount = (page: Page): Promise<number> => page.evaluate(() => document.querySelectorAll('.sec').length);

/** Which navigation dot is lit (the section the page thinks it is on), or -1. */
export const currentDot = (page: Page): Promise<number> => page.evaluate(() => Array.from(document.querySelectorAll('.dot')).findIndex((d) => d.classList.contains('on')));

/** Pictures that have a source but did not decode (a broken photo). */
export const brokenPictures = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('img'))
      .filter((i) => i.getAttribute('src') && !(i.complete && i.naturalWidth > 0))
      .map((i) => `${i.className || 'img'} ${i.getAttribute('src')!.slice(0, 30)}`),
  );

/**
 * Elements that stick out past the sides of the screen (not counting areas that are meant to scroll sideways), and every box that could be dragged sideways: the page, the
 * page's body, the inner scroller (except the slides' own deck) and each section. The soft glows are NOT left out of that second part: they are what used to make a page pan
 * (a glow sticking out of a section that did not clip it); the glow's own box is not judged, only whether it makes a box that scrolls wider than its screen.
 */
export function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push(`the page itself is ${document.documentElement.scrollWidth}px wide on a ${vw}px screen`);
    if (document.body.scrollWidth > vw + 1 && !/^(hidden|clip)$/.test(getComputedStyle(document.body).overflowX)) out.push(`the body is ${document.body.scrollWidth}px wide on a ${vw}px screen`);
    // a box can be dragged sideways when its content is wider AND it scrolls on that axis (auto / scroll); a box that clips or hides its overflow cannot (a clipped glow is fine)
    const pannable = (el: Element) => el.scrollWidth > el.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX);
    const scroller = document.getElementById('scroller') ?? document.querySelector('.scroller');
    const deck = !!document.querySelector('.m-slides');
    if (scroller && !deck && pannable(scroller)) out.push(`the scroller is ${scroller.scrollWidth}px wide on a ${scroller.clientWidth}px box and can be dragged sideways`);
    Array.from(document.querySelectorAll('.sec')).forEach((sec, i) => {
      if (pannable(sec)) out.push(`section ${i} is ${sec.scrollWidth}px wide on a ${sec.clientWidth}px box and can be dragged sideways`);
    });
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.closest('.clin-scroll, .clin-pic, .lb, .nav, .glow') || el.classList.contains('sec') || el.classList.contains('ba-before')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // sections laid out in a row (slides) are positioned by the scroller: judge the content inside the section that is on screen
      if (r.left >= vw - 1 || r.right <= 1) continue;
      // below or above the screen: not yet shown (its slide-in or tilt has not happened), so its box is not what a reader sees
      if (r.top >= innerHeight || r.bottom <= 0) continue;
      if (r.right > vw + 1.5 || r.left < -1.5) out.push(`${el.tagName.toLowerCase()}.${el.className} spans ${Math.round(r.left)}..${Math.round(r.right)} on a ${vw}px screen`);
    }
    return out;
  });
}
