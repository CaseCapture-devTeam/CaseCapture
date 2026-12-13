import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), hasWebCrypto: vi.fn(() => true), importKey: vi.fn(), decrypt: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: mocks.hasWebCrypto, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage from './SharePage';
import { injectShareFrame } from './visit';

vi.setConfig({ testTimeout: 20000 });

/**
 * A shared case that is open keeps itself up to date: the version answer (`/meta`) every 30 seconds while visible, and a newer copy is swapped in the same frame at the same place, with a quiet note.
 * The readable address `/dr/<handle>/<name>` asks its own meta route.
 */
const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const pageOf = (n: number) => `<!doctype html><html><body><h1>Case v${n}</h1></body></html>`;

let root: Root | null = null;
let host: HTMLElement | null = null;
let current = { n: 1, rev: 3 };
let urls: string[] = [];
const metas = () => urls.filter((u) => u.endsWith('/meta'));
let metaAnswer: () => Response | Promise<Response>;

const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const every = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
async function render(path = `/s/${ID}#${KEY}`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:id" element={<SharePage />} />
          <Route path="/dr/:handle/:slug" element={<SharePage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const frame = () => host!.querySelector<HTMLIFrameElement>('iframe')!;
const note = () => host!.querySelector('[data-testid="page-updated-note"]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  current = { n: 1, rev: 3 };
  urls = [];
  metaAnswer = () => Response.json({ rev: current.rev });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(String(url));
      return String(url).endsWith('/meta') ? metaAnswer() : Response.json({ ok: true });
    }),
  );
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async (_ref: unknown, _p: unknown, onInfo?: (i: object) => void) => {
    onInfo?.({ id: ID, pwBox: null, hasPdf: false, rev: current.rev });
    return new Uint8Array([current.n]);
  });
  mocks.hasWebCrypto.mockReturnValue(true);
  mocks.importKey.mockReset();
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockReset();
  mocks.decrypt.mockImplementation(async (b: Uint8Array) => pageOf(b[0]!));
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('an open shared case keeps itself up to date', () => {
  it('asks the version every 30 seconds and leaves the page alone while it is the same', async () => {
    await render();
    const f = frame();
    expect(f.getAttribute('srcdoc')).toBe(injectShareFrame(pageOf(1), ID, { dock: true }));
    await every(31_000);
    await settle();
    expect(metas()).toEqual([`/v1/public/share/${ID}/meta`]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(frame()).toBe(f);
    expect(note()).toBeNull();
  });

  it('a newer version is swapped into the same frame, kept for a refresh, with "Updated just now"; the place the reader was is sent back to the frame', async () => {
    await render();
    const f = frame();
    const win = f.contentWindow!;
    const posted = vi.spyOn(win, 'postMessage').mockImplementation(() => undefined);
    Object.defineProperty(f, 'contentWindow', { get: () => win, configurable: true });
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-pos', x: 0, y: 640 }, source: win as MessageEventSource })));
    current = { n: 2, rev: 4 };
    await every(30_000);
    await settle(40);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(frame()).toBe(f);
    expect(f.getAttribute('srcdoc')).toBe(injectShareFrame(pageOf(2), ID, { dock: true }));
    expect(note()!.textContent).toContain('Updated just now');
    expect(JSON.parse(sessionStorage.getItem(`share.view.${ID}`)!).html).toBe(pageOf(2));
    expect(posted).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'cc-restore' }), '*');
    act(() => void f.dispatchEvent(new Event('load')));
    expect(posted).toHaveBeenCalledWith({ t: 'cc-restore', x: 0, y: 640 }, '*');
    // the new version is the starting point now
    await every(30_000);
    await settle(20);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('the note is English even with ?lang=ar in the address', async () => {
    await render(`/s/${ID}?lang=ar#${KEY}`);
    current = { n: 2, rev: 4 };
    await every(30_000);
    await settle(40);
    expect(note()!.textContent).toContain('Updated just now');
  });

  it('the note is Arabic in an old page built only in Arabic', async () => {
    mocks.decrypt.mockImplementation(async (b: Uint8Array) => pageOf(b[0]!).replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    current = { n: 2, rev: 4 };
    await every(30_000);
    await settle(40);
    expect(note()!.textContent).toContain('تم التحديث الآن');
  });

  it('an ended link stays readable as it is, and a hiccup changes nothing', async () => {
    await render();
    metaAnswer = () => new Response('', { status: 404 });
    await every(30_000);
    await settle();
    metaAnswer = () => new Response('', { status: 500 });
    await every(30_000);
    await settle();
    expect(metas()).toHaveLength(2);
    expect(host!.querySelector('[data-share-view]')!.getAttribute('data-share-view')).toBe('ready');
    expect(frame().getAttribute('srcdoc')).toBe(injectShareFrame(pageOf(1), ID, { dock: true }));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('the readable address asks its own meta route', async () => {
    await render('/dr/dr-test/my-case#' + KEY);
    await every(31_000);
    await settle();
    expect(metas()).toEqual(['/v1/public/share/by/dr-test/my-case/meta']);
  });

  it('a view that was kept by a refresh and has no key to open a newer copy never asks', async () => {
    sessionStorage.setItem(`share.view.${ID}`, JSON.stringify({ t: Date.now(), html: pageOf(1), sid: ID }));
    await render(`/s/${ID}`);
    expect(frame().getAttribute('srcdoc')).toBe(injectShareFrame(pageOf(1), ID));
    await every(60_000);
    await settle();
    expect(metas()).toEqual([]);
  });
});
