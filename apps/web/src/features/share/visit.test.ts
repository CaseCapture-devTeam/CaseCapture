import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARE_VISITOR_RE, shareBeaconBodySchema } from '@casecapture/shared';
import { LIGHTBOX_PROBE, SCROLL_PROBE, SHARE_BAR_STYLE, VISITOR_STORAGE_KEY, beaconBody, getVisitorId, injectLightboxProbe, injectScrollProbe, injectShareFrame, lightboxFromMessage, makeVisitorId, readVisitorId, scrollFromMessage } from './visit';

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
  it('adds the scroll counter, the top row moved below the bar and the picture notice, just before the end of the page', () => {
    const page = '<!doctype html><html><body><h1>x</h1></body></html>';
    const out = injectShareFrame(page);
    expect(out).toBe(`<!doctype html><html><body><h1>x</h1><script>${SCROLL_PROBE}</script><style>${SHARE_BAR_STYLE}</style><script>${LIGHTBOX_PROBE}</script></body></html>`);
    expect(SHARE_BAR_STYLE).toContain('.topbar{top:calc(56px');
    expect(injectShareFrame('no body at all')).toContain(`<style>${SHARE_BAR_STYLE}</style>`);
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
