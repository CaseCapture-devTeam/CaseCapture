import { StrictMode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARE_VISITOR_RE, shareBeaconBodySchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), visit: vi.fn(), beacon: vi.fn(), importKey: vi.fn(), decrypt: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch, postShareVisit: mocks.visit, sendShareBeacon: mocks.beacon }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: () => true, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage, { NUDGE_AFTER_MS, NUDGE_SHOWN_MS, shareNudgeKey } from './SharePage';
import { ShareDecryptError } from './crypto';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PAGE = '<!doctype html><html><body><h1>Ali Hassan</h1><p>Root canal on tooth 36</p></body></html>';

let root: Root | null = null;
let host: HTMLElement | null = null;
let hidden = false;

async function render(strict = false, path = `/s/${ID}#${KEY}`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/s/:id" element={<SharePage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => root!.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  await act(async () => void (await Promise.resolve()));
}
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const setHidden = (h: boolean) => {
  hidden = h;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
const bodies = () => mocks.beacon.mock.calls.map((c) => c[1] as Record<string, unknown>);
const link = (label: string) => [...host!.querySelectorAll('a')].find((a) => a.textContent === label)!;
const frameWindow = () => host!.querySelector('iframe')!.contentWindow!;
const message = (data: unknown, source: unknown = frameWindow()) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: source as MessageEventSource })));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  hidden = false;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockImplementation(async () => PAGE);
  mocks.visit.mockResolvedValue(undefined);
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});

describe('a visit to a shared page is counted, anonymously', () => {
  it('says "opened" once after the page is decrypted and shown, with this browser\'s visit id', async () => {
    await render();
    expect(host!.querySelector('iframe')).not.toBeNull();
    expect(mocks.visit).toHaveBeenCalledTimes(1);
    const [id, visitor] = mocks.visit.mock.calls[0] as [string, string];
    expect(id).toBe(ID);
    expect(SHARE_VISITOR_RE.test(visitor)).toBe(true);
    expect(localStorage.getItem('share.visitor')).toBe(visitor);
  });

  it('is once even when React runs the effect twice', async () => {
    await render(true);
    expect(mocks.visit).toHaveBeenCalledTimes(1);
  });

  it('does not count a link that could not be opened (gone, wrong key, no key)', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(mocks.visit).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    host!.remove();
    mocks.fetch.mockResolvedValue(new Uint8Array([1]));
    mocks.decrypt.mockRejectedValue(new ShareDecryptError());
    await render();
    expect(mocks.visit).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    host!.remove();
    await render(false, `/s/${ID}`);
    expect(mocks.visit).not.toHaveBeenCalled();
    expect(mocks.beacon).not.toHaveBeenCalled();
  });

  it('keeps the same visit id for the next visit of this browser', async () => {
    await render();
    const first = mocks.visit.mock.calls[0]![1];
    await act(async () => root!.unmount());
    host!.remove();
    sessionStorage.clear();
    await render();
    expect(mocks.visit.mock.calls[1]![1]).toBe(first);
  });

  it('works with storage blocked (an id for this page view only)', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await render();
    expect(SHARE_VISITOR_RE.test(mocks.visit.mock.calls[0]![1] as string)).toBe(true);
    get.mockRestore();
    set.mockRestore();
  });
});

describe('the progress beacons', () => {
  it('goes out every 15 seconds while the tab is on screen, with the seconds so far', async () => {
    await render();
    expect(mocks.beacon).not.toHaveBeenCalled();
    await tick(14_000);
    expect(mocks.beacon).not.toHaveBeenCalled();
    await tick(1_000);
    expect(bodies()).toHaveLength(1);
    expect(mocks.beacon.mock.calls[0]![0]).toBe(ID);
    expect(bodies()[0]).toMatchObject({ seconds: 15, scroll: 0 });
    await tick(15_000);
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toMatchObject({ seconds: 30 });
    expect(bodies()[1]!.visitor).toBe(mocks.visit.mock.calls[0]![1]);
  });

  it('stops the clock while the tab is hidden, sends what it has at that moment, and goes on afterwards', async () => {
    await render();
    await tick(10_000);
    setHidden(true);
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ seconds: 10 });
    await tick(60_000); // nothing while hidden, and these 60 seconds are not counted
    expect(bodies()).toHaveLength(1);
    setHidden(false);
    await tick(5_000); // the next 15-second beat falls here: 10 seconds before the pause + 5 after it
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toMatchObject({ seconds: 15 });
  });

  it('sends one when the page is left (pagehide), not twice with the hide that came just before', async () => {
    await render();
    await tick(7_000);
    setHidden(true);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ seconds: 7 });
    // a pagehide on its own (the tab stays visible, e.g. the browser caches the page)
    setHidden(false);
    await tick(3_000);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toMatchObject({ seconds: 10 });
  });

  it('reports the furthest scroll the frame told us, only from our own frame, clamped, and never going back', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 40 });
    message({ t: 'cc-scroll', pct: 20 }); // going back up does not lower it
    message({ t: 'cc-scroll', pct: 99 }, window); // not our frame: ignored
    message({ t: 'something-else', pct: 99 });
    message('cc-scroll');
    await tick(15_000);
    expect(bodies()[0]).toMatchObject({ scroll: 40 });
    message({ t: 'cc-scroll', pct: 5000 });
    await tick(15_000);
    expect(bodies()[1]).toMatchObject({ scroll: 100 });
  });

  it('sends the tap on "Create your free account" at once, before the browser moves on', async () => {
    await render();
    await tick(4_000);
    message({ t: 'cc-scroll', pct: 60 });
    act(() => void host!.querySelector('a[data-share-cta]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toEqual({ visitor: mocks.visit.mock.calls[0]![1], seconds: 4, scroll: 60, cta: 'signup', device: 'pc' });
    expect(host!.textContent).toContain('elsewhere'); // the app did move on
  });

  it('sends the tap on "Log in" with cta: login', async () => {
    await render();
    act(() => void link('Log in').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ cta: 'login', seconds: 0 });
  });
});

describe('privacy: what leaves the browser', () => {
  it('a beacon holds only visitor, seconds, scroll and cta (and passes the server schema), never the key or the page', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 33 });
    await tick(15_000);
    act(() => void link('Log in').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
    expect(bodies().length).toBeGreaterThanOrEqual(2);
    const allowed = new Set(['visitor', 'seconds', 'scroll', 'cta', 'device', 'zoomed']); // the kind of screen and the picture group names are the two small additions of the Pro insights
    for (const b of bodies()) {
      expect(Object.keys(b).every((k) => allowed.has(k))).toBe(true);
      expect(shareBeaconBodySchema.safeParse(b).success).toBe(true);
    }
    const everything = JSON.stringify([mocks.beacon.mock.calls, mocks.visit.mock.calls]);
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain('Ali Hassan');
    expect(everything).not.toContain('Root canal');
    expect(everything).not.toContain('html');
    // the visit call carries the link id and the visit id, nothing more
    expect(mocks.visit.mock.calls[0]).toHaveLength(2);
  });
});

const DOCTOR_PAGE = '<!doctype html><html><head><meta charset="utf-8"><meta name="cc-doctor" content="Dr. Sara Hassan"></head><body><h1>Ali Hassan</h1></body></html>';
const nudge = () => host!.querySelector('[data-share-nudge]');
const nudgeCta = () => host!.querySelector('a[data-share-nudge-cta]') as HTMLElement | null;
const nudgeClose = () => host!.querySelector('[data-share-nudge-close]') as HTMLElement | null;
const click = (el: Element | null) => act(() => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
/** Read half of the case and wait the 20 seconds. */
async function readHalf(pct = 60) {
  message({ t: 'cc-scroll', pct });
  await tick(NUDGE_AFTER_MS);
}

describe('the slide-up bar while reading', () => {
  it('comes after 20 seconds AND half of the case read, not before', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 100 });
    await tick(NUDGE_AFTER_MS - 1_000);
    expect(nudge()).toBeNull(); // read it all, but not 20 s yet
    await tick(1_000);
    expect(nudge()).not.toBeNull();
  });

  it('does not come while less than half was read, and comes as soon as it is half', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 49 });
    await tick(NUDGE_AFTER_MS + 5_000);
    expect(nudge()).toBeNull();
    message({ t: 'cc-scroll', pct: 50 });
    expect(nudge()).not.toBeNull();
  });

  it('is a labelled region with one line, the sign-up button and a close button, and does not take the focus', async () => {
    await render();
    const before = document.activeElement;
    await readHalf();
    const bar = nudge()!;
    expect(bar.getAttribute('role')).toBe('region');
    expect(bar.getAttribute('aria-label')).toBe('Try CaseCapture');
    expect(bar.textContent).toContain('Photos and notes in, a case like this out.');
    expect([...nudgeCta()!.querySelectorAll('span')].map((x) => x.textContent)).toEqual(['Try it free', 'Make a case like this, free']);
    expect(nudgeCta()!.getAttribute('href')).toBe(`/register?src=share&sh=${ID}&via=nudge`);
    expect(nudgeCta()!.className).toContain('cta-glow');
    expect(nudgeClose()!.getAttribute('aria-label')).toBe('Close');
    expect(nudgeClose()!.className).toContain('size-11'); // 44 px target
    expect(document.activeElement).toBe(before);
    expect(bar.contains(document.activeElement)).toBe(false);
    // it takes the ONE bottom bar's place (the action dock steps aside), clear of the phone's home bar
    const slot = host!.querySelector('[data-share-bottom]')!;
    expect(slot.className).toContain('bottom-0');
    expect(slot.className).toContain('safe-area-inset-bottom');
    expect(slot.getAttribute('data-mode')).toBe('nudge');
    expect(host!.querySelectorAll('[data-share-bottom]')).toHaveLength(1);
    expect(bar.className).toContain('share-nudge');
  });

  it('goes by itself after about 8 seconds and gives the bottom back to the dock; it stays while the visitor points at it', async () => {
    await render();
    await readHalf();
    expect(nudge()).not.toBeNull();
    await tick(NUDGE_SHOWN_MS - 500);
    expect(nudge()).not.toBeNull();
    await tick(1_000);
    expect(nudge()).toBeNull();
    expect(host!.querySelector('[data-share-bottom]')!.getAttribute('data-mode')).not.toBe('nudge');
    message({ t: 'cc-scroll', pct: 100 });
    await tick(60_000);
    expect(nudge()).toBeNull(); // once per link and browser
  });

  it('is held while the visitor points at it or has the keyboard on it', async () => {
    await render();
    await readHalf();
    const dock = host!.querySelector('[data-share-dock]')!;
    act(() => void dock.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await tick(NUDGE_SHOWN_MS * 3);
    expect(nudge()).not.toBeNull();
    act(() => void dock.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    await tick(NUDGE_SHOWN_MS + 500);
    expect(nudge()).toBeNull();
  });

  it('closes with its button, and does not come back in this visit', async () => {
    await render();
    await readHalf();
    await click(nudgeClose());
    expect(nudge()).toBeNull();
    message({ t: 'cc-scroll', pct: 100 });
    await tick(60_000);
    expect(nudge()).toBeNull();
  });

  it('closes with Escape', async () => {
    await render();
    await readHalf();
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })));
    expect(nudge()).not.toBeNull();
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(nudge()).toBeNull();
  });

  it('comes once per link and browser: marked as shown, so a reload or another visit does not show it again', async () => {
    await render();
    expect(localStorage.getItem(shareNudgeKey(ID))).toBeNull();
    await readHalf();
    expect(shareNudgeKey(ID)).toBe(`share.nudge.${ID}`);
    expect(localStorage.getItem(shareNudgeKey(ID))).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    await render();
    await readHalf();
    expect(nudge()).toBeNull();
    // another link is its own
    localStorage.removeItem(shareNudgeKey(ID));
    await act(async () => root!.unmount());
    host!.remove();
    await render(false, `/s/${ID.replace('A', 'B')}#${KEY}`);
    await readHalf();
    expect(nudge()).not.toBeNull();
    expect(localStorage.getItem(shareNudgeKey(ID.replace('A', 'B')))).not.toBeNull();
  });

  it('works when storage is blocked (once per page view)', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await render();
    await readHalf();
    expect(nudge()).not.toBeNull();
    await click(nudgeClose());
    await tick(60_000);
    expect(nudge()).toBeNull();
    get.mockRestore();
    set.mockRestore();
  });

  it('steps aside while a picture is open and comes back when it is closed', async () => {
    await render();
    await readHalf();
    message({ t: 'cc-lb', on: true });
    expect(nudge()).toBeNull();
    message({ t: 'cc-lb', on: false });
    expect(nudge()).not.toBeNull();
  });

  it('does not appear over an open picture in the first place', async () => {
    await render();
    message({ t: 'cc-lb', on: true });
    await readHalf();
    expect(nudge()).toBeNull();
    expect(localStorage.getItem(shareNudgeKey(ID))).toBeNull(); // it has not been shown, so it is not used up
    message({ t: 'cc-lb', on: false });
    expect(nudge()).not.toBeNull();
  });

  it('never together with the closing card: it waits, hides while the card is in view, and returns after', async () => {
    await render();
    message({ t: 'cc-end', on: true });
    await readHalf();
    expect(nudge()).toBeNull();
    message({ t: 'cc-end', on: false });
    expect(nudge()).not.toBeNull();
    message({ t: 'cc-end', on: true });
    expect(nudge()).toBeNull();
    message({ t: 'cc-end', on: false });
    expect(nudge()).not.toBeNull();
  });

  it('listens to its own frame only', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 100 }, window);
    await tick(NUDGE_AFTER_MS);
    expect(nudge()).toBeNull();
  });

  it('tapping the button counts as signup_nudge and moves on to the sign-up', async () => {
    await render();
    await tick(3_000);
    await readHalf();
    await click(nudgeCta());
    const last = bodies().at(-1)!;
    expect(last).toMatchObject({ cta: 'signup_nudge', scroll: 60 });
    expect(shareBeaconBodySchema.safeParse(last).success).toBe(true);
    expect(host!.textContent).toContain('elsewhere');
  });

  it('is not there on a link that could not be opened', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    await tick(60_000);
    expect(nudge()).toBeNull();
    expect(host!.querySelector('iframe')).toBeNull();
  });

  it('the bar and the buttons of the page stay English even when this browser once chose Arabic', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    await render();
    await readHalf();
    expect(nudge()!.getAttribute('aria-label')).toBe('Try CaseCapture');
    expect(nudge()!.textContent).not.toContain('صور');
  });

  it('the bar and the buttons of an old page built only in Arabic use the same words in Arabic', async () => {
    mocks.decrypt.mockImplementation(async () => PAGE.replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    await readHalf();
    expect(nudge()!.getAttribute('aria-label')).toBe('جرّب CaseCapture');
    expect(nudge()!.textContent).toContain('صور وملاحظات تدخل، وحالة مثل هذه تخرج.');
    expect(nudgeClose()!.getAttribute('aria-label')).toBe('إغلاق');
  });
});

describe('the closing card of the case counts its tap', () => {
  it('a tap on the card\'s main link, told by the frame, goes out at once as signup_end', async () => {
    await render();
    await tick(2_000);
    message({ t: 'cc-scroll', pct: 100 });
    message({ t: 'cc-cta', place: 'end' });
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toEqual({ visitor: mocks.visit.mock.calls[0]![1], seconds: 2, scroll: 100, cta: 'signup_end', device: 'pc' });
    expect(shareBeaconBodySchema.safeParse(bodies()[0]).success).toBe(true);
  });

  it('only from its own frame, and only the exact message', async () => {
    await render();
    message({ t: 'cc-cta', place: 'end' }, window);
    message({ t: 'cc-cta', place: 'nudge' });
    message({ t: 'cc-cta' });
    message('cc-cta');
    expect(bodies()).toHaveLength(0);
  });
});

describe('privacy: the doctor of the page never leaves the browser', () => {
  it('is on the bar and the card, and in no beacon, no visit call and no stored value', async () => {
    mocks.decrypt.mockImplementation(async () => DOCTOR_PAGE);
    await render();
    // (the doctor's name is read here, in the browser, and the bar never repeats it: the case page's own top row says it once)
    expect(host!.querySelector('[data-share-banner]')!.textContent).toBe('A case shared with you via CaseCapture');
    expect(host!.querySelector('iframe')!.getAttribute('srcdoc')).toContain('content="Dr. Sara Hassan"');
    message({ t: 'cc-scroll', pct: 80 });
    message({ t: 'cc-end', on: true });
    await tick(NUDGE_AFTER_MS);
    message({ t: 'cc-end', on: false });
    expect(nudge()).not.toBeNull();
    message({ t: 'cc-cta', place: 'end' });
    await tick(3_000);
    await click(nudgeCta());
    expect(bodies().map((x) => x.cta).filter(Boolean)).toEqual(['signup_end', 'signup_nudge']);
    const allowed = new Set(['visitor', 'seconds', 'scroll', 'cta', 'device', 'zoomed']); // the kind of screen and the picture group names are the two small additions of the Pro insights
    for (const b of bodies()) {
      expect(Object.keys(b).every((k) => allowed.has(k))).toBe(true);
      expect(shareBeaconBodySchema.safeParse(b).success).toBe(true);
    }
    const everything = JSON.stringify([mocks.beacon.mock.calls, mocks.visit.mock.calls, { ...localStorage }]);
    for (const secret of ['Sara', 'Hassan', 'Dr.', 'cc-doctor', 'Ali']) expect(everything, secret).not.toContain(secret);
  });
});
