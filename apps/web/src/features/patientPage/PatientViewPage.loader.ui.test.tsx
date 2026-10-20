import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKey, encryptHtml, type ShareCrypto } from '@/features/share/crypto';
import PatientViewPage from './PatientViewPage';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const PAGE = '<!doctype html><html lang="en"><head><title>Your journey</title></head><body><h1>Your journey</h1></body></html>';
const c = webcrypto as unknown as ShareCrypto;
/** A well-formed key that is not the page's key. */
const OTHER_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

type Call = { fn: 'set' | 'done' | 'fail'; pct?: number; step?: string };
let calls: Call[];
let root: Root | null = null;
let host: HTMLElement | null = null;
let answer: () => Response | Promise<Response>;
let bytes: Uint8Array;
let keyB64: string;

const settle = (ms = 1500) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function render(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/p/:id" element={<PatientViewPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const view = () => host!.querySelector('[data-patient-view]')!.getAttribute('data-patient-view');
const unmount = async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { key, keyB64: k } = await generateKey(c);
  keyB64 = k;
  bytes = await encryptHtml(PAGE, key, c);
});
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  // The anonymous visit counts have their own test (PatientViewPage.visits.ui.test.tsx); a phone that says "do not track" counts nothing, so these tests see only the page's own download.
  Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => '1' });
  calls = [];
  (window as unknown as { __ccLoader: unknown }).__ccLoader = {
    set: (pct: number, step?: string) => calls.push({ fn: 'set', pct, step }),
    done: () => calls.push({ fn: 'done' }),
    fail: () => calls.push({ fn: 'fail' }),
  };
  answer = () => new Response(bytes as BodyInit, { status: 200, headers: { 'content-length': String(bytes.length) } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answer()),
  );
});
afterEach(async () => {
  await unmount();
  delete (window as unknown as { __ccLoader?: unknown }).__ccLoader;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  vi.unstubAllGlobals();
});

describe('the patient page and the loading screen of the link', () => {
  it('takes over at 45, downloads 45 to 85 by the real bytes, unlocks to 97 and finishes when the page is drawn', async () => {
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('ready');
    await settle(600); // the screen is told once the page has been painted
    expect(calls[0]).toEqual({ fn: 'set', pct: 45, step: 'app' });
    const sets = calls.filter((x) => x.fn === 'set');
    expect(sets.map((x) => x.pct)).toEqual(expect.arrayContaining([45, 85, 97]));
    const pcts = sets.map((x) => x.pct!);
    expect([...pcts].sort((a, b) => a - b)).toEqual(pcts);
    expect(sets.map((x) => x.step)).toEqual(expect.arrayContaining(['app', 'download', 'unlock', 'almost']));
    expect(calls.at(-1)).toEqual({ fn: 'done' });
    expect(calls.some((x) => x.fn === 'fail')).toBe(false);
    // the privacy rules are unchanged: ONE download of the locked page, and the key is nowhere in it
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).not.toContain(keyB64);
    expect(JSON.stringify(fetchMock.mock.calls[0]![1] ?? {})).not.toContain(keyB64);
  });

  it('works when the server does not say the size (the ring creeps instead), and with no loading screen at all', async () => {
    answer = () => new Response(bytes as BodyInit, { status: 200 });
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('ready');
    await settle(600);
    expect(calls.at(-1)).toEqual({ fn: 'done' });
    await unmount();
    delete (window as unknown as { __ccLoader?: unknown }).__ccLoader;
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('ready');
  });

  it('a link with no key steps aside at once', async () => {
    await render(`/p/${ID}`);
    expect(view()).toBe('noKey');
    expect(calls.some((x) => x.fn === 'fail')).toBe(true);
    expect(calls.some((x) => x.fn === 'done')).toBe(false);
  });

  it('a link that is gone steps aside', async () => {
    answer = () => new Response('', { status: 404 });
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('gone');
    expect(calls.some((x) => x.fn === 'fail')).toBe(true);
    expect(calls.some((x) => x.fn === 'done')).toBe(false);
  });

  it('a download that fails steps aside, so the retry button of the page is seen', async () => {
    answer = () => Promise.reject(new Error('offline'));
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('offline');
    expect(calls.some((x) => x.fn === 'fail')).toBe(true);
    expect(calls.some((x) => x.fn === 'done')).toBe(false);
  });

  it('a key that does not open the page steps aside', async () => {
    await render(`/p/${ID}#${OTHER_KEY}`);
    expect(view()).toBe('badKey');
    expect(calls.some((x) => x.fn === 'fail')).toBe(true);
    expect(calls.some((x) => x.fn === 'done')).toBe(false);
  });
});
