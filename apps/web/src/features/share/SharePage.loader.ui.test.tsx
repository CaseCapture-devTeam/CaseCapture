import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), hasWebCrypto: vi.fn(() => true), importKey: vi.fn(), decrypt: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: mocks.hasWebCrypto, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage, { shareViewKey } from './SharePage';
import { ShareDecryptError } from './crypto';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PAGE = '<!doctype html><html><body><h1>Ali Hassan</h1></body></html>';

type Call = { fn: 'set' | 'done' | 'fail'; pct?: number; step?: string };
let calls: Call[];
let root: Root | null = null;
let host: HTMLElement | null = null;

const settle = (ms = 400) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function render(path = `/s/${ID}#${KEY}`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:id" element={<SharePage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const sets = () => calls.filter((c) => c.fn === 'set');
const view = () => host!.querySelector('[data-share-view]')!.getAttribute('data-share-view');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  calls = [];
  // the loading screen of index.html, as a recorder
  (window as unknown as { __ccLoader: unknown }).__ccLoader = {
    set: (pct: number, step?: string) => calls.push({ fn: 'set', pct, step }),
    done: () => calls.push({ fn: 'done' }),
    fail: () => calls.push({ fn: 'fail' }),
  };
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async (_id: string, onProgress?: (f: number | null) => void) => {
    onProgress?.(0);
    onProgress?.(0.5);
    onProgress?.(1);
    return new Uint8Array([1, 2, 3]);
  });
  mocks.hasWebCrypto.mockReturnValue(true);
  mocks.importKey.mockReset();
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockReset();
  mocks.decrypt.mockImplementation(async () => PAGE);
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  delete (window as unknown as { __ccLoader?: unknown }).__ccLoader;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  sessionStorage.clear();
});

describe('the share page and the loading screen of the link', () => {
  it('takes over at 45, follows the download, unlocks, then finishes once the case is drawn: set, set, ..., done, and never fail', async () => {
    await render();
    expect(calls[0]).toEqual({ fn: 'set', pct: 45, step: 'app' });
    const seen = sets();
    // the download reports the real fraction: 45, 65, 85; then the unlock (85) and the end of it (97)
    expect(seen.map((c) => c.pct)).toEqual(expect.arrayContaining([45, 65, 85, 97]));
    expect(seen.map((c) => c.step)).toEqual(expect.arrayContaining(['app', 'download', 'unlock', 'almost']));
    // in order, and never backwards
    const pcts = seen.map((c) => c.pct!);
    expect([...pcts].sort((a, b) => a - b)).toEqual(pcts);
    expect(seen.findIndex((c) => c.step === 'unlock')).toBeGreaterThan(seen.findIndex((c) => c.step === 'download'));
    expect(calls.at(-1)).toEqual({ fn: 'done' });
    expect(calls.filter((c) => c.fn === 'done')).toHaveLength(1);
    expect(calls.some((c) => c.fn === 'fail')).toBe(false);
    expect(host!.querySelector('iframe')).not.toBeNull();
  });

  it('a case kept from an earlier open needs no download and still ends with done', async () => {
    sessionStorage.setItem(shareViewKey(ID), JSON.stringify({ t: Date.now(), html: PAGE }));
    await render();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(calls[0]).toEqual({ fn: 'set', pct: 45, step: 'app' });
    expect(calls.at(-1)).toEqual({ fn: 'done' });
  });

  it.each([
    ['a link that is gone', () => mocks.fetch.mockImplementation(async () => 'gone'), 'gone'],
    ['a download that fails', () => mocks.fetch.mockImplementation(async () => Promise.reject(new Error('offline'))), 'offline'],
    ['a key that does not open the page', () => mocks.decrypt.mockImplementation(async () => Promise.reject(new ShareDecryptError())), 'badKey'],
  ])('%s: the loading screen steps aside (fail) and the page shows its own message, never done', async (_name, arrange, expected) => {
    arrange();
    await render();
    expect(view()).toBe(expected);
    expect(calls.some((c) => c.fn === 'fail')).toBe(true);
    expect(calls.some((c) => c.fn === 'done')).toBe(false);
  });

  it('an address without a key also steps aside at once', async () => {
    await render(`/s/${ID}`);
    expect(view()).toBe('noKey');
    expect(calls.some((c) => c.fn === 'fail')).toBe(true);
    expect(calls.some((c) => c.fn === 'done')).toBe(false);
  });
});
