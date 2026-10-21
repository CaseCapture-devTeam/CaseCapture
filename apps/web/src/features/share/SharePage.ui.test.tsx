import { StrictMode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), hasWebCrypto: vi.fn(() => true), importKey: vi.fn(), decrypt: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: mocks.hasWebCrypto, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage, { SHARE_VIEW_KEEP_MS, shareViewKey } from './SharePage';
import { ShareDecryptError, ShareKeyError } from './crypto';
import { injectShareFrame } from './visit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PAGE = '<!doctype html><html><body><h1>Ali Hassan</h1></body></html>';

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(path = `/s/${ID}#${KEY}`, strict = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/s/:id" element={<SharePage />} />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => root!.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  await settle();
}
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const text = () => host!.textContent ?? '';
const view = () => host!.querySelector('[data-share-view]')!.getAttribute('data-share-view');
const frame = () => host!.querySelector('iframe');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.hasWebCrypto.mockReturnValue(true);
  mocks.importKey.mockReset();
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockReset();
  mocks.decrypt.mockImplementation(async () => PAGE);
  useSession.setState({ status: 'signedOut', licence: null });
  document.title = 'before';
});
afterEach(async () => {
  if (root) await unmount();
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  sessionStorage.clear();
  await i18n.changeLanguage('en');
});

describe('the page a share link opens', () => {
  it('opens for a visitor with no session: the case in a sandboxed frame, under a slim bar', async () => {
    await render();
    expect(view()).toBe('ready');
    const f = frame()!;
    // Scripts run (the slideshow), links may open a new tab (the "Made with" line), but the page never gets this app's origin.
    const sandbox = (f.getAttribute('sandbox') ?? '').split(' ');
    expect(sandbox).toEqual(expect.arrayContaining(['allow-scripts', 'allow-popups', 'allow-popups-to-escape-sandbox']));
    expect(sandbox).not.toContain('allow-same-origin');
    expect(f.getAttribute('srcdoc')).toBe(injectShareFrame(PAGE, ID, { dock: true })); // the page itself plus the tiny scroll counter, the bar's helpers and room for the bottom bar, nothing else
    expect(f.getAttribute('title')).toBe('Shared case');
    expect(text()).toContain('A case shared with you via CaseCapture');
    // The key from the address is what opens it, and only the encrypted bytes were downloaded.
    expect(mocks.importKey).toHaveBeenCalledWith(KEY);
    expect(mocks.fetch).toHaveBeenCalledWith(ID, expect.any(Function), expect.any(Function)); // progress, and what the answer's headers say about the link
    expect(mocks.decrypt).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), expect.anything());
  });

  it('the bar is see-through, floats over the case, and steps aside while a picture is open full screen', async () => {
    await render();
    const bar = host!.querySelector('header[data-share-bar]')!;
    expect(bar.className).toContain('absolute');
    expect(bar.className).toContain('backdrop-blur');
    expect(bar.hasAttribute('data-hidden')).toBe(false);
    const f = host!.querySelector('iframe')!;
    const say = (data: unknown, source: unknown = f.contentWindow) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: source as MessageEventSource })));
    say({ t: 'cc-lb', on: true });
    expect(bar.hasAttribute('data-hidden')).toBe(true);
    expect(bar.className).toContain('pointer-events-none');
    say({ t: 'cc-lb', on: false });
    expect(bar.hasAttribute('data-hidden')).toBe(false);
    // a message from anywhere else is ignored
    say({ t: 'cc-lb', on: true }, window);
    expect(bar.hasAttribute('data-hidden')).toBe(false);
  });

  it('the page clips anything sticking out sideways, and the bar keeps its room on a narrow phone: no small mark under 380 px, tighter buttons, the sign-up button always there', async () => {
    await render();
    const wrapper = host!.querySelector<HTMLElement>('[data-share-view]')!;
    expect(wrapper.className).toContain('overflow-clip');
    const bar = host!.querySelector('header[data-share-bar]')!;
    expect(bar.querySelector('svg, img')).not.toBeNull();
    // (a link with no card has the room: the small mark shows on every phone and gives way to the full name from 640 px; a link with a card hides it under 380 px, see the Pro tests)
    const mark = Array.from(bar.querySelectorAll<HTMLElement>('[class*="sm:hidden"]'))[0];
    expect(mark).toBeTruthy();
    expect(mark!.getAttribute('class')).not.toContain('max-[379px]:hidden');
    // ("How it works" is the little picture alone under 768 px - a round 44 px button - and the sign-up button has tighter sides on a phone)
    expect(bar.querySelector<HTMLElement>('[data-share-how]')!.className).toContain('max-md:w-11');
    expect(bar.querySelector<HTMLElement>('[data-share-cta]')!.className).toContain('max-sm:px-3');
    for (const sel of ['[data-share-how]', '[data-share-cta]']) {
      const el = bar.querySelector<HTMLElement>(sel)!;
      expect(el.className, sel).toContain('whitespace-nowrap');
      expect(el.className, sel).not.toContain('max-sm:hidden');
    }
  });

  it('while a picture is open the page behind it cannot be pinched: the wrapper and the frame own the touches, the viewport asks for a scale of 1, and it is all put back', async () => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1.0';
    document.head.appendChild(meta);
    try {
      await render();
      const wrapper = host!.querySelector<HTMLElement>('[data-share-view]')!;
      const f = frame() as HTMLIFrameElement;
      const say = (on: boolean) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-lb', on }, source: f.contentWindow as MessageEventSource })));
      await say(true);
      expect(meta.content).toBe('width=device-width, initial-scale=1.0,maximum-scale=1');
      expect([wrapper.style.touchAction, f.style.touchAction]).toEqual(['none', 'none']);
      expect([wrapper.style.overscrollBehavior, f.style.overscrollBehavior]).toEqual(['contain', 'contain']);
      const two = new Event('touchmove', { bubbles: true, cancelable: true });
      Object.defineProperty(two, 'touches', { value: [{}, {}] });
      document.body.dispatchEvent(two);
      expect(two.defaultPrevented).toBe(true);
      await say(false);
      expect(meta.content).toBe('width=device-width, initial-scale=1.0');
      expect([wrapper.style.touchAction, f.style.touchAction]).toEqual(['', '']);
    } finally {
      meta.remove();
    }
  });

  it('invites to sign up with ?src=share (no invite code) and to log in', async () => {
    await render();
    const cta = host!.querySelector('a[data-share-cta]')!;
    expect(cta.getAttribute('href')).toBe(`/register?src=share&sh=${ID}`); // the link's public id (never its key) travels with the tap, so the dentist who shared it can be thanked
    // the long words on a wide screen, the short ones on a phone: both are in the button, one of them shown
    expect([...cta.querySelectorAll('span')].map((x) => x.textContent)).toEqual(['Try it free', 'Make a case like this, free']);
    expect(cta.className).toContain('cta-glow');
    // "How it works" opens beside the case, so the visitor does not lose it
    const how = host!.querySelector('a[data-share-how]')!;
    expect(how.getAttribute('href')).toBe('/how-it-works');
    expect(how.getAttribute('target')).toBe('_blank');
    expect(how.textContent).toBe('How it works');
    const login = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'Log in')!;
    expect(login.getAttribute('href')).toBe('/login');
    expect(host!.querySelector('a[href*="ref="]')).toBeNull();
    expect(host!.querySelector('svg[aria-label="CaseCapture"]')).not.toBeNull();
  });

  it('"How it works" has the small moving picture, as a picture only: same words, same link, same 44 px button', async () => {
    await render();
    const how = host!.querySelector('a[data-share-how]')!;
    const glyph = how.querySelector('svg.hm-g')!;
    expect(glyph).not.toBeNull();
    // hidden from screen readers and from the tab order: the button's name is still just its words
    expect(glyph.getAttribute('aria-hidden')).toBe('true');
    expect(glyph.getAttribute('focusable')).toBe('false');
    expect(how.textContent).toBe('How it works');
    // (the round phone button has its name for screen readers and a tooltip)
    expect(how.getAttribute('aria-label')).toBe('How it works');
    expect(how.getAttribute('title')).toBe('How it works');
    expect(how.getAttribute('href')).toBe('/how-it-works');
    expect(how.getAttribute('target')).toBe('_blank');
    // a fixed 20 px box (24 px on a phone, by its class), Lucide weight, the ink of the button
    expect([glyph.getAttribute('width'), glyph.getAttribute('height'), glyph.getAttribute('stroke-width'), glyph.getAttribute('stroke')]).toEqual(['20', '20', '2', 'currentColor']);
    // on a phone the round button has a still, soft copy of the finished picture under the moving one, so it is never an empty circle between two drawings (no animation, no gentle class, gone from 768 px up where the words stand beside it)
    const ghost = how.querySelector('svg[data-share-how-ghost]')!;
    expect(ghost).not.toBeNull();
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.getAttribute('class')).toContain('md:hidden');
    expect(ghost.querySelectorAll('.hm-d, .cue-gentle')).toHaveLength(0);
    expect(ghost.querySelectorAll('rect, path')).toHaveLength(5);
    // the button keeps its height and its look, and does not glow: the sign-up button is the only one that does
    expect(how.className).toMatch(/(^|\s)h-11(\s|$)/);
    expect(how.className).not.toContain('cta-glow');
    expect(host!.querySelector('a[data-share-cta]')!.className).toContain('cta-glow');
    expect(host!.querySelectorAll('.cta-glow')).toHaveLength(1);
    // frame, three lines and the tick are all in the picture
    expect(glyph.querySelectorAll('.hm-f, .hm-l1, .hm-l2, .hm-l3, .hm-t')).toHaveLength(5);
    // the picture keeps moving on a phone that asked for less motion, gently (the class carries the slower pace)
    expect(glyph.getAttribute('class')).toContain('cue-gentle');
  });

  it('"How it works" wears the golden ring: an empty, hidden span on the edge of the button, which adds no words and changes nothing about the button', async () => {
    await render();
    const how = host!.querySelector('a[data-share-how]')!;
    const rings = host!.querySelectorAll('.hm-ring');
    expect(rings).toHaveLength(1); // only this button has one (the closing card inside the frame has its own)
    const ring = how.querySelector('.hm-ring')!;
    expect(ring).not.toBeNull();
    expect(ring.tagName).toBe('SPAN');
    expect(ring.getAttribute('aria-hidden')).toBe('true');
    expect(ring.textContent).toBe('');
    expect(ring.children).toHaveLength(0);
    expect(ring.getAttribute('class')).toContain('cue-gentle');
    // the button is the positioning box of the ring; its name, link and size are what they were
    expect(how.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(how.textContent).toBe('How it works');
    expect(how.getAttribute('href')).toBe('/how-it-works');
    expect(how.getAttribute('target')).toBe('_blank');
    expect(how.getAttribute('aria-label')).toBe('How it works');
    expect(how.className).toMatch(/(^|\s)h-11(\s|$)/);
    expect(how.hasAttribute('data-share-how')).toBe(true);
    // the ring never glows: only the sign-up button has the glow, and only it, the picture and the ring carry the gentle class
    expect(how.className).not.toContain('cta-glow');
    expect(host!.querySelectorAll('.cta-glow')).toHaveLength(1);
    expect(host!.querySelector('a[data-share-cta]')!.className).toContain('cue-gentle');
    expect([...host!.querySelectorAll('.cue-gentle')].map((e) => ['cta-glow', 'hm-g', 'hm-ring'].find((c) => e.classList.contains(c))).sort()).toEqual(['cta-glow', 'hm-g', 'hm-ring']);
    // the focus ring (a shadow outside the button) is still on the link
    expect(how.className).toContain('focus-visible:ring-[3px]');
  });

  it('the stylesheet moves the picture with its own keyframes (offset and opacity), by default, and the still is the finished picture', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    for (const k of ['hm-o', 'hm-f', 'hm-1', 'hm-2', 'hm-3', 'hm-t']) expect(css).toContain(`@keyframes ${k} {`);
    const frames = css.slice(css.indexOf('@keyframes hm-o'), css.indexOf('.hm-g { flex'));
    expect(frames).not.toMatch(/transform|width|height|top|left|margin|box-shadow|filter/);
    // the base style without any animation is the finished picture: everything drawn
    expect(css).toMatch(/\.hm-d \{ stroke-dasharray: 1; stroke-dashoffset: 0; animation-duration: var\(--cue-d\);/);
    // the movement is on by default (no media block gates it), with its duration in the variable the gentle rule reads
    expect(css).toMatch(/\.hm-g \{ flex: none; display: block; --cue-d: 3\.6s; animation: hm-o var\(--cue-d\) linear infinite; \}/);
    expect(css).not.toMatch(/prefers-reduced-motion: no-preference\) \{\s*\.hm-/);
    // Arabic: the frame and lines mirror, the tick only moves
    expect(css).toContain("[dir='rtl'] .hm-fl { transform: scaleX(-1); transform-origin: 12px 12px; }");
    expect(css).toContain("[dir='rtl'] .hm-tk { transform: translateX(-11.5px); }");
    // nothing else pauses or reshapes it on hover or focus
    expect(css).not.toMatch(/\.hm-[a-z0-9]+[^{]*:(hover|focus)/);
    expect(css).not.toContain('animation-play-state');
  });

  it('gentle motion: a documented class keeps the small cues turning in gentle mode, slower, and no rule of the sheet reads the phone’s own answer or stops them', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    const at = css.indexOf("html[data-motion='gentle'] .cue-gentle,");
    expect(at).toBeGreaterThan(0);
    const rule = css.slice(at, css.indexOf('\n}\n', at) + 3);
    expect(rule).toMatch(/animation-duration: calc\(var\(--cue-d, 2\.5s\) \* 1\.6\) !important/);
    expect(rule).not.toMatch(/1ms/);
    // the note above it says what the class is for
    const note = css.slice(css.lastIndexOf('/*', at), at);
    expect(note).toMatch(/cue-gentle/);
    expect(note).toMatch(/1\.6 times/);
    // the stylesheet no longer asks the phone: there is no media query on reduced motion at all (the policy reads data-motion)
    expect(css).not.toMatch(/@media \(prefers-reduced-motion/);
    // the Off rules (the only 1 ms rule) never name the picture, the ring or the glow
    const offAt = css.indexOf("html[data-motion='off'] *,");
    const off = css.slice(offAt, css.indexOf('}', offAt) + 1);
    expect(off).not.toMatch(/\.hm-|\.cta-glow|cue-gentle/);
    expect(off).toMatch(/animation-duration: 1ms !important/);
  });

  it('the golden ring is a masked 1.5 px edge with one big rotating layer: a transform only, no @property, no outside glow, a plain edge without masks', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    const base = css.slice(css.indexOf('.hm-ring {'), css.indexOf('@supports ((-webkit-mask-composite'));
    expect(base).toMatch(/position: absolute;/);
    expect(base).toMatch(/inset: -1px;/);
    expect(base).toMatch(/border-radius: inherit;/);
    expect(base).toMatch(/pointer-events: none;/);
    expect(base).toMatch(/border: 1px solid color-mix\(in srgb, var\(--reward\) 40%, transparent\);/); // what a browser without masks shows
    const sup = css.slice(css.indexOf('@supports ((-webkit-mask-composite'), css.indexOf("[dir='rtl'] .hm-ring"));
    expect(sup).toMatch(/\(-webkit-mask-composite: xor\) or \(mask-composite: exclude\)/);
    expect(sup).toMatch(/border: 0;\s*padding: 1\.5px;\s*overflow: hidden;/);
    expect(sup).toMatch(/-webkit-mask: linear-gradient\(#000 0 0\) content-box, linear-gradient\(#000 0 0\);\s*-webkit-mask-composite: xor;/);
    expect(sup).toMatch(/mask-composite: exclude;/);
    expect(sup).toMatch(/inset-inline-start: -20%;/);
    expect(sup).not.toMatch(/(?<![a-z-])(left|right)\s*:/);
    expect(sup).toMatch(/will-change: transform;/);
    expect(sup).toMatch(/animation: hm-ring var\(--cue-d\) linear infinite;/);
    expect(sup).toMatch(/conic-gradient\(transparent 0 65%, var\(--reward\) 91%, var\(--reward-spark\) 96%, transparent 100%\)/);
    // nothing outside the box of the button: no shadow, no filter
    expect(base + sup).not.toMatch(/box-shadow|filter|drop-shadow|blur/);
    // the lap only rotates
    const kf = css.slice(css.indexOf('@keyframes hm-ring'), css.indexOf('.hm-ring {'));
    expect(kf.match(/transform:\s*rotate\([\d.]+deg\)/g)).toHaveLength(25);
    expect(kf.replace(/[\d.]+%\s*\{\s*transform:\s*rotate\([\d.]+deg\);?\s*\}|@keyframes hm-ring|[{}\s]/g, '')).toBe('');
    expect(css).not.toMatch(/^\s*@property\s/m);
    // the light goes the other way round in Arabic, hover does not stop it
    expect(css).toContain("[dir='rtl'] .hm-ring { transform: scaleX(-1); }");
    expect(css).not.toMatch(/\.hm-ring[^{]*:(hover|focus)/);
    // the gold comes from the reward tokens, and its pale heart is set in BOTH looks
    expect(css).toMatch(/:root \{[\s\S]*?--reward-spark: #fde68a;/);
    expect(css).toMatch(/\.dark \{[\s\S]*?--reward-spark: #fff3c4;/);
  });

  it('the tab never carries the patient, and goes back to what it was', async () => {
    await render();
    expect(document.title).toBe('Shared case — CaseCapture');
    expect(document.title).not.toContain('Ali');
    expect(document.head.querySelector('meta[name="robots"]')!.getAttribute('content')).toContain('noindex');
    await unmount();
    expect(document.title).toBe('before');
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('a bad id is "no longer shared" without asking the server', async () => {
    await render(`/s/short#${KEY}`);
    expect(view()).toBe('gone');
    expect(text()).toContain('This case is no longer shared.');
    expect(text()).toContain('A link ends 7 days after the last time it was opened, or when the dentist stops it.');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('a link without its key and without a password says it is incomplete (the page is fetched once, because a link that asks for a password has none in its address either)', async () => {
    await render(`/s/${ID}`);
    expect(view()).toBe('noKey');
    expect(text()).toContain('This link is incomplete');
    expect(text()).toContain('Ask for the whole link, or copy it again from the app it was sent in.');
    expect(mocks.importKey).not.toHaveBeenCalled();
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });

  it('a key that is not a key counts as incomplete, and does not use up the first open', async () => {
    mocks.importKey.mockRejectedValue(new ShareKeyError());
    await render();
    expect(view()).toBe('noKey');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('a browser without Web Crypto is asked to update, and does not use up the first open', async () => {
    mocks.hasWebCrypto.mockReturnValue(false);
    await render();
    expect(view()).toBe('noCrypto');
    expect(text()).toContain('Your browser cannot open this link');
    expect(text()).toContain('Please update it or open the link in Chrome or Safari.');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('a link the server says is gone shows "no longer shared"', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(view()).toBe('gone');
    expect(text()).toContain('This case is no longer shared.');
    expect(frame()).toBeNull();
  });

  it('a key that does not open the page says the link could not be opened', async () => {
    mocks.decrypt.mockRejectedValue(new ShareDecryptError());
    await render();
    expect(view()).toBe('badKey');
    expect(text()).toContain('This link could not be opened');
    expect(frame()).toBeNull();
  });

  it('offline: says so and Try again works', async () => {
    mocks.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await render();
    expect(view()).toBe('offline');
    expect(text()).toContain('Check your internet connection and try again.');
    const retry = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    await act(async () => retry.click());
    await settle();
    expect(view()).toBe('ready');
  });

  it('shows "Opening the case…" while it downloads', async () => {
    let release!: (v: Uint8Array) => void;
    mocks.fetch.mockImplementation(() => new Promise((r) => (release = r)));
    await render();
    expect(view()).toBe('loading');
    expect(text()).toContain('Opening the case…');
    await act(async () => release(new Uint8Array([1])));
    await settle();
    expect(view()).toBe('ready');
  });

  it('asks the server once even when React runs the effect twice', async () => {
    await render(`/s/${ID}#${KEY}`, true);
    expect(view()).toBe('ready');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('stays English whatever the browser or an old saved choice says (the shared case has no Arabic switch)', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    await i18n.changeLanguage('ar');
    await render(`/s/${ID}?lang=ar#${KEY}`);
    expect(text()).toContain('A case shared with you via CaseCapture');
    expect(text()).toContain('Make a case like this, free');
    expect(text()).not.toContain('اصنع حالة');
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
    expect(host!.querySelector('[data-link-lang-toggle]')).toBeNull();
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.title).not.toBe('حالة مشاركة — CaseCapture');
  });

  it('an old page built only in Arabic keeps its own language', async () => {
    mocks.decrypt.mockImplementation(async () => PAGE.replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    expect(text()).toContain('حالة تمت مشاركتها معك عبر CaseCapture');
    expect(text()).toContain('اصنع حالة مثل هذه مجانًا');
    expect(text()).toContain('جرّب مجانًا');
    expect(document.title).toBe('حالة مشاركة — CaseCapture');
  });
});

const withDoctor = (name: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="cc-doctor" content="${name}"></head><body><h1>Case</h1></body></html>`;
const banner = () => host!.querySelector('[data-share-banner]')!.textContent;

describe('the dentist is named once: the bar never repeats the name the case page already shows', () => {
  it('a page that names its doctor still gets the plain line in the bar (the case page own top row says "Presented by Dr ...")', async () => {
    mocks.decrypt.mockImplementation(async () => withDoctor('Dr. Sara Hassan'));
    await render();
    expect(banner()).toBe('A case shared with you via CaseCapture');
    expect(text()).not.toContain('Sara Hassan');
  });

  it('the same line when the page names nobody', async () => {
    await render();
    expect(banner()).toBe('A case shared with you via CaseCapture');
  });

  it('in an old page built only in Arabic the plain line is Arabic, and the name stays out of the bar', async () => {
    mocks.decrypt.mockImplementation(async () => withDoctor('Sara Hassan').replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    expect(banner()).toBe('حالة تمت مشاركتها معك عبر CaseCapture');
    expect(text()).not.toContain('Sara Hassan');
  });

  it('the banner stays desktop-only (a phone has no room for it under the bar)', async () => {
    await render();
    expect(host!.querySelector('[data-share-banner]')!.className).toContain('max-md:hidden');
  });

  it('the closing card in the frame does not sign the case with the doctor again (the closing page above it says "Presented by")', async () => {
    mocks.decrypt.mockImplementation(async () => withDoctor('Dr. Sara Hassan'));
    await render();
    const srcdoc = frame()!.getAttribute('srcdoc')!;
    expect(srcdoc).toContain('This case was made with CaseCapture in minutes.');
    expect(srcdoc).not.toContain('Dr. Sara Hassan made this case');
    expect(srcdoc).toContain(`href="/register?src=share&amp;sh=${ID}&amp;via=end"`);
  });
});

describe('the glow of the sign-up button', () => {
  const css = readFileSync(join(__dirname, '..', '..', 'styles', 'index.css'), 'utf8').replace(/\r\n/g, '\n');
  const block = (start: string) => {
    const at = css.indexOf(start);
    expect(at, start).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('\n}', at) + 2);
  };

  it('is a blurred halo that is always there, breathes with opacity, never pauses on hover and has its own focus ring', () => {
    const base = block('.cta-glow {');
    expect(base).toMatch(/box-shadow:[^;]*0 0 16px 2px[^;]*;/s); // a real blur, not a zero-blur ring
    const layer = block('.cta-glow::before {');
    expect(layer).toMatch(/0 0 28px 6px/);
    expect(layer).toMatch(/animation: cta-glow var\(--cue-d\) ease-in-out infinite alternate/);
    const keyframes = block('@keyframes cta-glow');
    expect(keyframes).toContain('opacity: 0.55');
    expect(keyframes).toContain('opacity: 1');
    expect(css).not.toMatch(/\.cta-glow:hover/);
    expect(css).not.toMatch(/animation-play-state/);
    expect(block('.cta-glow:focus-visible {')).toMatch(/outline: 2px solid/);
    expect(css).not.toMatch(/cta-glow[^{]*\{[^}]*transition: all/);
    expect(css).not.toMatch(/\.cta-glow[^{]*\{[^}]*gradient/);
  });

  it('keeps breathing, slowly, in gentle motion: no rule stops it, and its duration is the variable the gentle rule slows down', () => {
    expect(css).not.toMatch(/data-motion='off'\] \.cta-glow/);
    expect(css).toMatch(/\.cta-glow \{\s*--cue-d: 2\.6s;/);
    expect(block('.cta-glow::before {')).not.toMatch(/animation: none/);
    expect(block('.cta-glow::before {')).toMatch(/animation: cta-glow var\(--cue-d\) ease-in-out infinite alternate/);
  });

  it('the button wears it on the always-dark bar, so the accent is the light cyan there', async () => {
    await render();
    const bar = host!.querySelector('header[data-share-bar]')!;
    expect(bar.className.split(' ')).toContain('dark');
    expect(bar.querySelector('a[data-share-cta]')!.className).toContain('cta-glow');
  });
});

describe('a page that was opened stays readable on this device', () => {
  it('keeps the opened page in sessionStorage for the tab, with the time', async () => {
    const before = Date.now();
    await render();
    const kept = JSON.parse(sessionStorage.getItem(shareViewKey(ID))!);
    expect(kept.html).toBe(PAGE);
    expect(kept.t).toBeGreaterThanOrEqual(before);
    expect(shareViewKey(ID)).toBe(`share.view.${ID}`);
  });

  it('a refresh shows it again without asking the server, even after the link died', async () => {
    await render();
    await unmount();
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue('gone');
    await render(`/s/${ID}`); // even a return without the key in the address
    expect(view()).toBe('ready');
    expect(frame()!.getAttribute('srcdoc')).toBe(injectShareFrame(PAGE, ID, { dock: true }));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('after 24 hours it is asked for again', async () => {
    sessionStorage.setItem(shareViewKey(ID), JSON.stringify({ t: Date.now() - SHARE_VIEW_KEEP_MS - 1000, html: 'old' }));
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(mocks.fetch).toHaveBeenCalled();
    expect(view()).toBe('gone');
  });

  it('a damaged or blocked store is ignored', async () => {
    sessionStorage.setItem(shareViewKey(ID), '{not json');
    await render();
    expect(view()).toBe('ready');
    await unmount();
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await render();
    expect(view()).toBe('ready');
    spy.mockRestore();
    set.mockRestore();
  });
});

describe('the route', () => {
  const main = readFileSync(join(__dirname, '..', '..', 'main.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('/s/:id is a top-level public route: before the signed-in app, lazy-loaded, never under the sign-in gate or the app shell', () => {
    const at = main.indexOf("path: '/s/:id'");
    expect(at).toBeGreaterThan(-1);
    expect(main.slice(at, at + 120)).toContain('<SharePage />');
    expect(at).toBeGreaterThan(main.indexOf("path: '/legal/:doc'"));
    expect(at).toBeLessThan(main.indexOf('<AuthGate>'));
    expect(at).toBeLessThan(main.indexOf('<AppShell />'));
    expect(main).toContain("const SharePage = lazy(() => import('./features/share/SharePage'));");
  });
});
