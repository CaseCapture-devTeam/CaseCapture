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

import SharePage from './SharePage';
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
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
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
    expect(bodies()[0]).toEqual({ visitor: mocks.visit.mock.calls[0]![1], seconds: 4, scroll: 60, cta: 'signup' });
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
    const allowed = new Set(['visitor', 'seconds', 'scroll', 'cta']);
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
