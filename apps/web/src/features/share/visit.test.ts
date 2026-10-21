import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARE_VISITOR_RE, shareBeaconBodySchema } from '@casecapture/shared';
import {
  END_CARD_SCRIPT,
  END_CARD_STYLE,
  END_CTA_HREF,
  endCtaHref,
  END_HOW_HREF,
  END_WORDS,
  LIGHTBOX_PROBE,
  POSITION_KEEP,
  SCROLL_PROBE,
  SHARE_BAR_STYLE,
  SHARE_CARD_STYLE,
  SHARE_DOCK_ROOM_PX,
  SHARE_DOCK_STYLE,
  SHARE_ONE_NAME_CSS,
  SAME_NAME_PROBE,
  VISITOR_STORAGE_KEY,
  beaconBody,
  ctaPlaceFromMessage,
  doctorFromHtml,
  doctorMeta,
  endCardFromMessage,
  endCardHtml,
  getVisitorId,
  injectLightboxProbe,
  injectScrollProbe,
  injectShareFrame,
  lightboxFromMessage,
  makeVisitorId,
  pageLang,
  readVisitorId,
  positionFromMessage,
  scrollFromMessage,
} from './visit';
import { HOW_RING_STYLE } from './howGlyph';
import { FIT_CSS } from '@/features/export/html/fitCss';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('the visit id of a browser', () => {
  it('is 22 random URL-safe characters that the server accepts', () => {
    const a = makeVisitorId();
    expect(a).toHaveLength(22);
    expect(SHARE_VISITOR_RE.test(a)).toBe(true);
    expect(makeVisitorId()).not.toBe(a);
  });

  it('is made on first use, kept in localStorage under share.visitor, and the same afterwards', () => {
    expect(localStorage.getItem('share.visitor')).toBeNull();
    const first = getVisitorId();
    expect(VISITOR_STORAGE_KEY).toBe('share.visitor');
    expect(localStorage.getItem('share.visitor')).toBe(first);
    expect(getVisitorId()).toBe(first);
    expect(readVisitorId()).toBe(first);
  });

  it('replaces a damaged value, and readVisitorId never makes one', () => {
    localStorage.setItem('share.visitor', 'not a valid id!');
    expect(readVisitorId()).toBeNull();
    expect(localStorage.getItem('share.visitor')).toBe('not a valid id!');
    const fresh = getVisitorId();
    expect(SHARE_VISITOR_RE.test(fresh)).toBe(true);
    expect(localStorage.getItem('share.visitor')).toBe(fresh);
  });

  it('with storage blocked, one id for this page view (and none to pass on to the sign-up page)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const id = getVisitorId();
    expect(SHARE_VISITOR_RE.test(id)).toBe(true);
    expect(getVisitorId()).toBe(id);
    expect(readVisitorId()).toBeNull();
  });
});

describe('the beacon body', () => {
  it('holds exactly visitor, seconds and scroll (and cta only when a button was tapped), and passes the server schema', () => {
    const v = makeVisitorId();
    const plain = beaconBody(v, 42.9, 61.4);
    expect(Object.keys(plain).sort()).toEqual(['scroll', 'seconds', 'visitor']);
    expect(plain).toEqual({ visitor: v, seconds: 42, scroll: 61 });
    const tapped = beaconBody(v, 3, 100, 'signup');
    expect(Object.keys(tapped).sort()).toEqual(['cta', 'scroll', 'seconds', 'visitor']);
    expect(shareBeaconBodySchema.safeParse(plain).success).toBe(true);
    expect(shareBeaconBodySchema.safeParse(tapped).success).toBe(true);
  });

  it('keeps the numbers inside what the server accepts', () => {
    const v = makeVisitorId();
    expect(beaconBody(v, -5, -1)).toMatchObject({ seconds: 0, scroll: 0 });
    expect(beaconBody(v, 1e9, 400)).toMatchObject({ seconds: 86_400, scroll: 100 });
    expect(beaconBody(v, Number.NaN, Number.NaN)).toMatchObject({ seconds: 0, scroll: 0 });
  });
});

describe('the scroll counter added to the shared page', () => {
  it('goes just before the closing body tag and leaves every other character of the page alone', () => {
    const page = '<!doctype html><html><body><h1>Ali Hassan</h1></body></html>';
    const out = injectScrollProbe(page);
    expect(out).toBe(`<!doctype html><html><body><h1>Ali Hassan</h1><script>${SCROLL_PROBE}</script></body></html>`);
    expect(out.replace(`<script>${SCROLL_PROBE}</script>`, '')).toBe(page);
  });

  it('is found by a case-insensitive search, and added at the end when there is no body tag', () => {
    expect(injectScrollProbe('<HTML><BODY>x</BODY></HTML>')).toContain('x<script>');
    expect(injectScrollProbe('<p>no body</p>').endsWith(`<script>${SCROLL_PROBE}</script>`)).toBe(true);
    // a "</body" inside the page text far from the end is not the one used
    const long = `<body>${'</body>'.repeat(2)}${'a'.repeat(6000)}</body></html>`;
    expect(injectScrollProbe(long).endsWith('</body></html>')).toBe(true);
    expect(injectScrollProbe(long).indexOf('<script>')).toBeGreaterThan(6000);
  });

  it('only reads the layout and talks to its parent: it changes no style or element', () => {
    expect(SCROLL_PROBE).toContain("parent.postMessage({t:'cc-scroll'");
    expect(SCROLL_PROBE).not.toMatch(/\.style\b|innerHTML|appendChild|classList\.(add|remove|toggle)|createElement|document\.write/);
    expect(SCROLL_PROBE).not.toContain('</script');
  });

  it('measures a page that scrolls, and a page that fits (in a real document)', () => {
    document.body.innerHTML = '';
    const messages: unknown[] = [];
    vi.spyOn(window.parent, 'postMessage').mockImplementation(((d: unknown) => void messages.push(d)) as typeof window.postMessage);
    vi.useFakeTimers();
    // jsdom has no layout: every size is 0, so the page "fits" and the counter reports a fully read page after its short wait.
    new Function(SCROLL_PROBE)();
    vi.advanceTimersByTime(1600);
    vi.useRealTimers();
    expect(messages).toEqual([{ t: 'cc-scroll', pct: 100 }]);
  });
});

describe('the scroll counter measures reading, not width', () => {
  const size = (el: Element, v: { top?: number; left?: number; ch: number; sh: number; cw: number; sw: number }) => {
    const def = (k: string, val: number) => Object.defineProperty(el, k, { configurable: true, value: val });
    def('scrollTop', v.top ?? 0);
    def('scrollLeft', v.left ?? 0);
    def('clientHeight', v.ch);
    def('scrollHeight', v.sh);
    def('clientWidth', v.cw);
    def('scrollWidth', v.sw);
  };
  const read = (inner: string, v: Parameters<typeof size>[1]): unknown[] => {
    document.body.innerHTML = inner;
    size(document.querySelector('.scroller')!, v);
    const messages: unknown[] = [];
    vi.spyOn(window.parent, 'postMessage').mockImplementation(((d: unknown) => void messages.push(d)) as typeof window.postMessage);
    // the probe listens on the window for as long as its page lives: take those listeners off again so they do not report into the next test
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, fn: EventListener, opts?: boolean | AddEventListenerOptions) => {
      listeners.push([type, fn, opts]);
      add(type, fn, opts);
    }) as typeof window.addEventListener);
    vi.useFakeTimers();
    new Function(SCROLL_PROBE)();
    vi.advanceTimersByTime(1600);
    vi.useRealTimers();
    return messages;
  };
  const listeners: [string, EventListener, boolean | AddEventListenerOptions | undefined][] = [];
  afterEach(() => {
    for (const [type, fn, opts] of listeners.splice(0)) window.removeEventListener(type, fn, opts);
    document.body.innerHTML = '';
  });

  it('a vertical list that is a little wider than the screen (a glow sticking out) is read vertically only: the top of a long page is not "90 % read"', () => {
    expect(read('<div class="scroller"></div>', { ch: 700, sh: 7000, cw: 360, sw: 396 })).toEqual([{ t: 'cc-scroll', pct: 10 }]);
  });

  it('a vertical list as wide as the screen is the same', () => {
    expect(read('<div class="scroller"></div>', { top: 1750, ch: 700, sh: 7000, cw: 360, sw: 360 })).toEqual([{ t: 'cc-scroll', pct: 35 }]);
  });

  it('the horizontal deck is still read by its width', () => {
    expect(read('<div class="m-slides"><div class="scroller"></div></div>', { left: 0, ch: 700, sh: 700, cw: 360, sw: 2880 })).toEqual([{ t: 'cc-scroll', pct: 13 }]);
  });

  it('a right-to-left deck, whose scrollLeft is negative, is read the same way', () => {
    expect(read('<div class="m-slides"><div class="scroller"></div></div>', { left: -1440, ch: 700, sh: 700, cw: 360, sw: 2880 })).toEqual([{ t: 'cc-scroll', pct: 63 }]);
  });
});

describe('the share page keeps an older case page inside a phone screen', () => {
  it('adds the fit rules to the style it injects, so a link shared before the fix (stored encrypted with the old style) is put right when it is viewed', () => {
    expect(SHARE_BAR_STYLE).toContain(FIT_CSS);
    const out = injectShareFrame('<!doctype html><html><body><h1>x</h1></body></html>');
    expect(out).toContain(`<style>${SHARE_BAR_STYLE}</style>`);
    for (const rule of [
      '.js .scroller{overflow-x:hidden}',
      '.js .m-slides .sec,.js .m-cinematic .sec{overflow-x:hidden}',
      '@supports (overflow:clip){.sec{overflow-x:clip}}',
      '.arr-panel .colgrid{grid-template-columns:minmax(0,1fr)}',
      'minmax(min(100%,320px),1fr)',
      'overflow-wrap:anywhere',
    ]) {
      expect(SHARE_BAR_STYLE, rule).toContain(rule);
    }
  });

  it('stops the double-tap zoom on the case but never the pinch', () => {
    expect(SHARE_BAR_STYLE).toContain('.js .scroller{touch-action:manipulation}');
    expect(SHARE_BAR_STYLE).not.toMatch(/touch-action:\s*(none|pan-)/);
    expect(SHARE_BAR_STYLE).not.toMatch(/user-scalable|maximum-scale/);
  });

  it('never changes how the horizontal deck scrolls on purpose, and only appends rules (nothing important, nothing global)', () => {
    expect(FIT_CSS).not.toContain('.m-slides .scroller');
    expect(FIT_CSS).not.toContain('!important');
    expect(FIT_CSS).not.toMatch(/(^|\})(html|body|\*)[,{]/);
  });
});

describe('what the page may tell the app about scrolling', () => {
  it('accepts only { t: "cc-scroll", pct: number } and clamps it to 0..100', () => {
    expect(scrollFromMessage({ t: 'cc-scroll', pct: 42.4 })).toBe(42);
    expect(scrollFromMessage({ t: 'cc-scroll', pct: 250 })).toBe(100);
    expect(scrollFromMessage({ t: 'cc-scroll', pct: -4 })).toBe(0);
    for (const bad of [null, undefined, 'x', 5, {}, { t: 'other', pct: 1 }, { t: 'cc-scroll' }, { t: 'cc-scroll', pct: '9' }, { t: 'cc-scroll', pct: Number.NaN }, { t: 'cc-scroll', pct: Infinity }]) {
      expect(scrollFromMessage(bad)).toBeNull();
    }
  });
});

describe('what the share page adds to the case frame', () => {
  it('adds the scroll counter, the closing card, the top row moved below the bar and the picture notice, just before the end of the page', () => {
    const page = '<!doctype html><html><body><h1>x</h1></body></html>';
    const out = injectShareFrame(page);
    expect(out).toBe(`<!doctype html><html><body><h1>x</h1><script>${SCROLL_PROBE}</script>${endCardHtml('en', '')}<style>${SHARE_BAR_STYLE}</style><script>${LIGHTBOX_PROBE}</script><script>${POSITION_KEEP}</script><script>${SAME_NAME_PROBE}</script></body></html>`);
    expect(SHARE_BAR_STYLE).toContain('.topbar{top:calc(56px');
  });

  it('the position keeper tells the parent where the reader is and scrolls back only on the parent’s word (so a newer copy can be swapped in at the same place)', () => {
    expect(() => new Function(POSITION_KEEP)).not.toThrow();
    for (const banned of ['fetch', 'XMLHttpRequest', 'localStorage', 'cookie', 'eval', 'location']) expect(POSITION_KEEP, banned).not.toContain(banned);
    expect(POSITION_KEEP).toContain('ev.source!==P');
    expect(positionFromMessage({ t: 'cc-pos', x: 0.4, y: 640.6 })).toEqual({ x: 0, y: 641 });
    expect(positionFromMessage({ t: 'cc-pos', x: -300, y: -5 })).toEqual({ x: -300, y: 0 });
    expect(positionFromMessage({ t: 'cc-pos', x: 0, y: 1e12 })!.y).toBe(10_000_000);
    expect(positionFromMessage({ t: 'cc-scroll', x: 0, y: 5 })).toBeNull();
    expect(positionFromMessage({ t: 'cc-pos', x: '0', y: 5 })).toBeNull();
    expect(positionFromMessage({ t: 'cc-pos', x: 0, y: Number.NaN })).toBeNull();
    expect(positionFromMessage(null)).toBeNull();
    // and it is in the page the viewer shows, once
    expect(injectShareFrame('<html><body></body></html>').split(POSITION_KEEP)).toHaveLength(2);
  });

  it('every section leaves room for the moved top row, so "Presented by" never sits over a cover photo (112 px wide screens, 132 px phones, plus the notch)', () => {
    expect(SHARE_BAR_STYLE).toContain('@media screen{.sec{padding-top:max(8vh,calc(env(safe-area-inset-top,0px) + 112px))!important}}');
    expect(SHARE_BAR_STYLE).toContain('@media screen and (max-width:820px){.sec{padding-top:max(8vh,calc(env(safe-area-inset-top,0px) + 132px))!important}}');
    // and the strip for the round navigation dots comes with the fit rules
    expect(SHARE_BAR_STYLE).toContain('padding-inline-end:max(6vw,32px');
  });

  it('a text with no </body> (not a page of ours) gets the bar style and the probes at its end and NO card', () => {
    const out = injectShareFrame('no body at all');
    expect(out).toContain(`<style>${SHARE_BAR_STYLE}</style>`);
    expect(out).not.toContain('cc-end');
    expect(out.startsWith('no body at all')).toBe(true);
  });

  it('adds the card once, in the language of the PAGE (its <html lang>), right to left for Arabic', () => {
    const en = injectShareFrame('<html lang="en"><body></body></html>');
    const ar = injectShareFrame('<!doctype html><html lang="ar" dir="rtl"><head></head><body></body></html>');
    expect(en.match(/id="cc-end"/g)).toHaveLength(1);
    expect(en).toContain('lang="en"');
    expect(en).not.toContain('dir="rtl"');
    expect(en).toContain(END_WORDS.en.cta);
    expect(ar.match(/id="cc-end"/g)).toHaveLength(1);
    expect(ar).toContain('<aside class="cc-end" id="cc-end" lang="ar" dir="rtl"');
    expect(ar).toContain(END_WORDS.ar.cta);
    expect(ar).toContain(END_WORDS.ar.how);
    expect(ar).not.toContain(END_WORDS.en.cta);
    expect(pageLang('<html lang="ar-EG">')).toBe('ar');
    expect(pageLang("<html class='js' lang='en-GB'>")).toBe('en');
    expect(pageLang('<html>')).toBe('en');
    expect(pageLang('<p lang="ar">only a paragraph</p>')).toBe('en');
  });

  it('the card link carries the shared link’s public id (never a key) when it is well formed, so the sharer can be thanked at sign-up', () => {
    const ID = 'AbCdEfGhIjKlMnOp';
    expect(endCtaHref(ID)).toBe(`/register?src=share&sh=${ID}&via=end`);
    for (const bad of [undefined, '', 'short', `${ID}x`, 'AbCdEfGhIjKlMn"p', 'AbCdEfGhIjKlMn p']) expect(endCtaHref(bad)).toBe(END_CTA_HREF);
    const doc = new DOMParser().parseFromString(endCardHtml('en', '', ID), 'text/html');
    expect(doc.querySelector('a.cc-cta')!.getAttribute('href')).toBe(`/register?src=share&sh=${ID}&via=end`);
    // the whole page as the share page frames it: the id is in the card's link and nowhere else new
    const framed = injectShareFrame('<!doctype html><html><body><h1>x</h1></body></html>', ID);
    expect(framed.split(ID)).toHaveLength(2);
  });

  it('the card: two lines, a main link to the sign-up with where it came from, and "How it works", both opening a new tab', () => {
    const doc = new DOMParser().parseFromString(endCardHtml('en', ''), 'text/html');
    const card = doc.querySelector('aside.cc-end')!;
    expect(card.getAttribute('aria-label')).toBe('Try CaseCapture');
    expect(card.querySelector('.cc-l1')!.textContent).toBe('This case was made with CaseCapture in minutes.');
    expect(card.querySelector('.cc-l2')!.textContent).toBe('Photos and notes in, a case like this out: slides, PDF and this page.');
    const links = [...card.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['Make a case like this, free', 'How it works']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/register?src=share&via=end', '/how-it-works']);
    expect(END_CTA_HREF).toBe('/register?src=share&via=end');
    expect(END_HOW_HREF).toBe('/how-it-works');
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener');
    }
    // no script is needed for the links themselves: they are plain anchors
    expect(card.querySelector('script')).toBeNull();
    expect(card.querySelector('[onclick]')).toBeNull();
  });

  it('"How it works" on the card carries the moving picture and the golden ring: hidden from readers, moving on every phone (slower for less motion), mirrored in Arabic', () => {
    for (const lang of ['en', 'ar'] as const) {
      const html = endCardHtml(lang, '');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const how = doc.querySelector('a.cc-how')!;
      const glyph = how.querySelector('svg.hm-g')!;
      expect(glyph).not.toBeNull();
      expect(glyph.getAttribute('aria-hidden')).toBe('true');
      expect(glyph.getAttribute('focusable')).toBe('false');
      expect(glyph.getAttribute('stroke')).toBe('currentColor');
      expect([glyph.getAttribute('width'), glyph.getAttribute('height')]).toEqual(['20', '20']);
      expect(glyph.querySelectorAll('.hm-f, .hm-l1, .hm-l2, .hm-l3, .hm-t')).toHaveLength(5);
      expect(how.textContent).toBe(END_WORDS[lang].how);
      // the main link has no picture
      expect(doc.querySelector('a.cc-cta svg')).toBeNull();
      // the style: keyframes, the movement only for no-preference, and the reduced-motion rule
      expect(html).toContain('@keyframes hm-f{');
      expect(html).toContain('@keyframes hm-t{');
      expect(html).toContain('@keyframes hm-ring{');
      // moving by default (the old gate for people who asked for less motion is gone) ...
      expect(html).not.toContain('@media (prefers-reduced-motion:no-preference)');
      expect(html).toContain('.hm-g{flex:none;display:block;--cue-d:3.6s;animation:hm-o var(--cue-d) linear infinite}');
      // ... and under less motion the gentle class keeps it going, 1.6 times slower; nothing switches it off
      expect(html).toContain('@media (prefers-reduced-motion:reduce){.cue-gentle,.cue-gentle *,.cue-gentle::before,.cue-gentle::after{animation-duration:calc(var(--cue-d,2.5s)*1.6)!important}}');
      expect(html).not.toMatch(/animation:\s*none/);
      // the ring: an empty decorative span on the edge of the button, before the picture, with no words
      const ring = how.querySelector('span.hm-ring')!;
      expect(ring).not.toBeNull();
      expect(ring.getAttribute('aria-hidden')).toBe('true');
      expect(ring.textContent).toBe('');
      expect(ring.getAttribute('class')).toBe('hm-ring cue-gentle');
      expect(how.firstElementChild).toBe(ring);
      expect(doc.querySelectorAll('.hm-ring')).toHaveLength(1); // the main link has none
      expect(doc.querySelector('a.cc-cta .hm-ring')).toBeNull();
      expect(glyph.getAttribute('class')).toBe('hm-g cue-gentle');
    }
    expect(END_CARD_STYLE).toContain('[dir=rtl] .hm-fl{transform:scaleX(-1)');
    expect(END_CARD_STYLE).toContain('.hm-d{stroke-dasharray:1;stroke-dashoffset:0;animation-duration:var(--cue-d);');
    // the injected style stays small
    expect(END_CARD_STYLE.length).toBeLessThan(5600);
  });

  it('the closing card names the doctor only when it is asked to, and the shared page never asks (the closing page above it says "Presented by")', () => {
    expect(endCardHtml('en', 'Dr. Sara Hassan')).toContain('Dr. Sara Hassan made this case with CaseCapture in minutes.');
    expect(endCardHtml('en', '')).toContain('This case was made with CaseCapture in minutes.');
    expect(endCardHtml('ar', 'د. سارة')).toContain('أعدّ د. سارة هذه الحالة بواسطة CaseCapture في دقائق.');
    expect(endCardHtml('ar', '')).toContain('أُعدّت هذه الحالة بواسطة CaseCapture في دقائق.');
    // a name can never become markup, nor a replacement pattern
    expect(endCardHtml('en', '<img src=x onerror=alert(1)>')).not.toContain('<img');
    expect(endCardHtml('en', "$& $1 $'")).toContain("$&amp; $1 $&#39;");
    const page = '<html lang="en"><head><meta charset="utf-8"><meta name="cc-doctor" content="Sara Hassan"></head><body></body></html>';
    expect(injectShareFrame(page)).toContain('This case was made with CaseCapture in minutes.');
    expect(injectShareFrame(page)).not.toContain('Sara Hassan made this case');
    const titled = '<html lang="ar"><head><meta name="cc-doctor" content="د. سارة"></head><body></body></html>';
    expect(injectShareFrame(titled)).toContain('أُعدّت هذه الحالة بواسطة CaseCapture في دقائق.');
  });

  it('a link with the identity card loses the case page\'s own top row (the dentist is named once, by the card); a link without it keeps it; room for the bottom bar is kept when asked for', () => {
    const page = '<!doctype html><html><body><h1>x</h1></body></html>';
    const card = injectShareFrame(page, undefined, { card: true });
    expect(card).toContain(`<style>${SHARE_BAR_STYLE}${SHARE_CARD_STYLE}</style>`);
    expect(SHARE_CARD_STYLE).toContain('.topbar{display:none!important}');
    expect(SHARE_CARD_STYLE).toMatch(/\.sec\{padding-top:max\(8vh,calc\(env\(safe-area-inset-top,0px\) \+ 84px\)\)!important\}/);
    expect(injectShareFrame(page)).not.toContain(SHARE_CARD_STYLE);
    const dock = injectShareFrame(page, undefined, { dock: true });
    expect(dock).toContain(SHARE_DOCK_STYLE);
    expect(SHARE_DOCK_STYLE).toContain(`calc(env(safe-area-inset-bottom,0px) + ${SHARE_DOCK_ROOM_PX}px)`);
    expect(SHARE_DOCK_STYLE).toContain('.scrollcue{bottom:');
    expect(SHARE_DOCK_STYLE.startsWith('@media screen{')).toBe(true); // print is untouched
    expect(injectShareFrame(page)).not.toContain(SHARE_DOCK_STYLE);
  });

  it('the closing page does not name the dentist again (the fixed top row or the card already does): its signature and the clinic name under the logo are hidden in a shared view', () => {
    expect(SHARE_ONE_NAME_CSS).toBe('.presedby,.cl-closing b{display:none!important}');
    expect(SHARE_BAR_STYLE).toContain(SHARE_ONE_NAME_CSS);
    expect(SHARE_ONE_NAME_CSS).not.toContain('img'); // the logo stays
  });

  it('the same-name script hides the clinic name when it is the presenter name on the top row, and nothing else', () => {
    expect(() => new Function(SAME_NAME_PROBE)).not.toThrow();
    for (const banned of ['fetch', 'XMLHttpRequest', 'localStorage', 'cookie', 'eval', 'location', 'postMessage']) expect(SAME_NAME_PROBE, banned).not.toContain(banned);
    const run = (body: string) => {
      document.body.innerHTML = body;
      new Function(SAME_NAME_PROBE)();
      return Array.from(document.querySelectorAll<HTMLElement>('b')).map((b) => b.style.display === 'none');
    };
    // the same name (a title and the punctuation do not count): the clinic's is hidden, the presenter's stays
    expect(run('<header class="topbar"><div class="clinic"><b>Yousef Samy Abbas</b></div><div class="presenter"><b>Dr. Yousef Samy Abbas</b></div></header>')).toEqual([true, false]);
    expect(run('<header class="topbar"><div class="clinic"><b>يوسف سامي عباس</b></div><div class="presenter"><b>د. يوسف سامي عباس</b></div></header>')).toEqual([true, false]);
    // a clinic with a name of its own keeps both
    expect(run('<header class="topbar"><div class="clinic"><b>Noor Dental</b></div><div class="presenter"><b>Dr. Yousef Samy Abbas</b></div></header>')).toEqual([false, false]);
    // no clinic, no presenter, or neither: nothing happens and nothing throws
    expect(run('<header class="topbar"><div class="presenter"><b>Dr. A</b></div></header>')).toEqual([false]);
    expect(run('<p>x</p>')).toEqual([]);
    document.body.innerHTML = '';
  });

  it('the card looks like the page: it uses the page\'s own colour variables, 44 px targets, a focus ring, and is dropped from the print', () => {
    for (const v of ['--a', '--ona', '--ink', '--mut', '--card', '--line']) expect(END_CARD_STYLE).toContain(`var(${v},`);
    expect(END_CARD_STYLE).toContain('min-height:44px');
    expect(END_CARD_STYLE).toContain(':focus-visible{outline');
    expect(END_CARD_STYLE).toContain('@media print{.cc-end{display:none!important}}');
    expect(END_CARD_STYLE).not.toMatch(/transition/);
    expect(END_CARD_STYLE.replace(HOW_RING_STYLE, '')).not.toMatch(/gradient/); // the only gradients are the ring's
    // the only movement is the small picture in "How it works" and the golden ring round that button (moving for everybody, 1.6 times slower under less motion)
    const rest = END_CARD_STYLE.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})+\}/g, '');
    expect(rest.match(/animation:[^;}]*/g)!.sort()).toEqual(['animation:hm-o var(--cue-d) linear infinite', 'animation:hm-ring var(--cue-d) linear infinite']);
    expect(rest.match(/animation-name:[^;}]*/g)).toEqual(['animation-name:hm-f', 'animation-name:hm-1', 'animation-name:hm-2', 'animation-name:hm-3', 'animation-name:hm-t']);
    expect(rest.match(/animation-duration:[^;}]*/g)).toEqual(['animation-duration:var(--cue-d)', 'animation-duration:calc(var(--cue-d,2.5s)*1.6)!important']);
    // the ring needs the button to be its positioning box, and it only moves a transform
    expect(END_CARD_STYLE).toContain('.cc-end a.cc-how{gap:8px;position:relative}');
    expect(END_CARD_STYLE).not.toMatch(/@property|box-shadow/);
    // logical properties only: nothing pinned to the left or the right
    expect(END_CARD_STYLE).not.toMatch(/(?<![a-z-])(left|right)\s*:|margin-(left|right)|padding-(left|right)|text-align:\s*(left|right)/);
  });

  it('the doctor travels in one small tag, only when there is a name, and comes back out unchanged', () => {
    expect(doctorMeta('')).toBe('');
    expect(doctorMeta('   ')).toBe('');
    const tag = doctorMeta('Dr. Sara "Sam" <Hassan> & Co');
    expect(tag).toBe('<meta name="cc-doctor" content="Dr. Sara &quot;Sam&quot; &lt;Hassan&gt; &amp; Co">');
    expect(doctorFromHtml(`<html><head><meta charset="utf-8">${tag}</head></html>`)).toBe('Dr. Sara "Sam" <Hassan> & Co');
    expect(doctorFromHtml('<html><head></head></html>')).toBe('');
    expect(doctorFromHtml(`${'x'.repeat(5000)}${tag}`)).toBe(''); // only the head is looked at
    expect(doctorFromHtml(doctorMeta('x'.repeat(300))).length).toBe(80);
  });

  it('reads only its own end-card messages', () => {
    expect(endCardFromMessage({ t: 'cc-end', on: true })).toBe(true);
    expect(endCardFromMessage({ t: 'cc-end', on: false })).toBe(false);
    expect(endCardFromMessage({ t: 'cc-end', on: 1 })).toBeNull();
    expect(endCardFromMessage({ t: 'cc-lb', on: true })).toBeNull();
    expect(endCardFromMessage(null)).toBeNull();
    expect(ctaPlaceFromMessage({ t: 'cc-cta', place: 'end' })).toBe('end');
    for (const bad of [null, undefined, 'cc-cta', 5, {}, { t: 'cc-cta' }, { t: 'cc-cta', place: 'top' }, { t: 'cc-cta', place: 'signup_end' }, { t: 'cc-scroll', place: 'end' }]) {
      expect(ctaPlaceFromMessage(bad)).toBeNull();
    }
  });

  describe('the card in a real document', () => {
    let posted: unknown[];
    beforeEach(() => {
      posted = [];
      vi.spyOn(window.parent, 'postMessage').mockImplementation(((d: unknown) => void posted.push(d)) as typeof window.postMessage);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    });
    const mount = (inner: string) => {
      document.body.innerHTML = `${inner}${endCardHtml('en', '').replace(/<style>.*?<\/style>/, '').replace(/<script>.*<\/script>/, '')}`;
    };
    class FakeIO {
      static last: FakeIO | null = null;
      constructor(public cb: (e: { intersectionRatio: number }[]) => void) {
        FakeIO.last = this;
      }
      observe() {}
      say(ratio: number) {
        this.cb([{ intersectionRatio: ratio }]);
      }
    }

    it('moves into the LAST section of the case (the closing page), so it follows the case in every layout', () => {
      mount('<div class="scroller"><section class="sec"><p>one</p></section><section class="sec closing"><p>thanks</p></section></div>');
      new Function(END_CARD_SCRIPT)();
      const secs = document.querySelectorAll('.sec');
      expect(secs[1]!.querySelector('#cc-end')).not.toBeNull();
      expect(secs[0]!.querySelector('#cc-end')).toBeNull();
      expect(document.querySelector('.scroller > #cc-end')).toBeNull();
    });

    it('stays where it is on a page with no sections', () => {
      mount('<p>plain</p>');
      new Function(END_CARD_SCRIPT)();
      expect(document.body.lastElementChild!.id).toBe('cc-end');
    });

    it('tells the app when its main link is tapped, and only that one', () => {
      mount('<div class="scroller"><section class="sec"></section></div>');
      new Function(END_CARD_SCRIPT)();
      (document.querySelector('.cc-how') as HTMLElement).click();
      expect(posted).toEqual([]);
      (document.querySelector('.cc-cta') as HTMLElement).click();
      expect(posted).toEqual([{ t: 'cc-cta', place: 'end' }]);
    });

    it('tells the app when it comes into view and when it leaves (once per change)', () => {
      vi.stubGlobal('IntersectionObserver', FakeIO);
      mount('<div class="scroller"><section class="sec"></section></div>');
      new Function(END_CARD_SCRIPT)();
      FakeIO.last!.say(0.1);
      expect(posted).toEqual([]); // under a fifth of it: not in view, and nothing changed
      FakeIO.last!.say(0.6);
      FakeIO.last!.say(1);
      expect(posted).toEqual([{ t: 'cc-end', on: true }]);
      FakeIO.last!.say(0);
      expect(posted).toEqual([{ t: 'cc-end', on: true }, { t: 'cc-end', on: false }]);
    });

    it('in the one-section-at-a-time layout it only counts as in view while its section is the shown one', async () => {
      vi.stubGlobal('IntersectionObserver', FakeIO);
      mount('<div class="m-cinematic"><div class="scroller"><section class="sec"></section><section class="sec closing"></section></div></div>');
      new Function(END_CARD_SCRIPT)();
      FakeIO.last!.say(1); // geometrically in view, but its section is faded out
      expect(posted).toEqual([]);
      document.querySelectorAll('.sec')[1]!.classList.add('active');
      await Promise.resolve();
      expect(posted).toEqual([{ t: 'cc-end', on: true }]);
      document.querySelectorAll('.sec')[1]!.classList.remove('active');
      await Promise.resolve();
      expect(posted).toEqual([{ t: 'cc-end', on: true }, { t: 'cc-end', on: false }]);
    });

    it('never throws on a page that has nothing it expects', () => {
      document.body.innerHTML = '';
      expect(() => new Function(END_CARD_SCRIPT)()).not.toThrow();
    });
  });

  it('adds only the picture notice to the preview of a page inside the app (no scroll counter, no share bar)', () => {
    const page = '<!doctype html><html><body><h1>x</h1></body></html>';
    expect(injectLightboxProbe(page)).toBe(`<!doctype html><html><body><h1>x</h1><script>${LIGHTBOX_PROBE}</script></body></html>`);
    expect(injectLightboxProbe('no body at all')).toBe(`no body at all<script>${LIGHTBOX_PROBE}</script>`);
  });

  it('reads only its own picture notice out of a message', () => {
    expect(lightboxFromMessage({ t: 'cc-lb', on: true })).toBe(true);
    expect(lightboxFromMessage({ t: 'cc-lb', on: false })).toBe(false);
    expect(lightboxFromMessage({ t: 'cc-lb', on: 'yes' })).toBeNull();
    expect(lightboxFromMessage({ t: 'cc-scroll', pct: 40 })).toBeNull();
    expect(lightboxFromMessage(null)).toBeNull();
  });
});
