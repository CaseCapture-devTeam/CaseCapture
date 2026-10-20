import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKey, encryptHtml, type ShareCrypto } from '@/features/share/crypto';
import PatientViewPage from './PatientViewPage';

vi.setConfig({ testTimeout: 20000 });

/**
 * A patient's page that is open keeps itself up to date: it asks the server for the page's version (a tiny `/meta` answer) every 30 seconds while it is visible, on focus and when a push for
 * this page reaches the phone, and when the version is newer it downloads the page again and swaps it in the same frame, keeping the place the patient was reading and the language, with a quiet note.
 */
const ID = 'AbCdEfGhIjKlMnOp';
const page = (n: number) =>
  `<!doctype html><html lang="en"><head><title>t</title></head><body><input type="radio" name="lg" id="lg-en" checked><input type="radio" name="lg" id="lg-ar"><h1>Step ${n}</h1></body></html>`;
const c = webcrypto as unknown as ShareCrypto;

let root: Root | null = null;
let host: HTMLElement | null = null;
let calls: string[] = [];
let server: { rev: number; bytes: Uint8Array; meta: () => Response | Promise<Response> };
let bytes1: Uint8Array;
let bytes2: Uint8Array;
let keyB64: string;
let worker: EventTarget;

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const every = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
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
const frame = () => host!.querySelector<HTMLIFrameElement>('iframe')!;
const srcdoc = () => frame().getAttribute('srcdoc') ?? '';
const note = () => host!.querySelector('[data-testid="page-updated-note"]');
const metaCalls = () => calls.filter((u) => u.endsWith('/meta')).length;
// (the visit's anonymous counts go to their own address; only the page itself and its version are counted here)
const pageCalls = () => calls.filter((u) => /\/v1\/public\/patient-page\/[A-Za-z0-9_-]{16}(\/meta)?$/.test(u));
const fullCalls = () => pageCalls().filter((u) => !u.endsWith('/meta')).length;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { key, keyB64: k } = await generateKey(c);
  keyB64 = k;
  bytes1 = await encryptHtml(page(1), key, c);
  bytes2 = await encryptHtml(page(2), key, c);
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.stubGlobal('crypto', webcrypto);
  calls = [];
  server = { rev: 1000, bytes: bytes1, meta: () => Response.json({ rev: server.rev }) };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith('/meta')) return server.meta();
      return new Response(server.bytes as BodyInit, { status: 200, headers: { 'x-page-rev': String(server.rev) } });
    }),
  );
  worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('an open patient page keeps itself up to date', () => {
  it('asks only the tiny version answer every 30 seconds, and leaves the page alone while the version is the same', async () => {
    await render(`/p/${ID}#${keyB64}`);
    expect(pageCalls()).toEqual([`/v1/public/patient-page/${ID}`]);
    const f = frame();
    await every(29_000);
    expect(metaCalls()).toBe(0);
    await every(1_500);
    await settle();
    expect(metaCalls()).toBe(1);
    expect(calls.filter((u) => u.endsWith('/meta'))[0]).toBe(`/v1/public/patient-page/${ID}/meta`);
    expect(fullCalls()).toBe(1);
    expect(frame()).toBe(f);
    expect(note()).toBeNull();
  });

  it('a newer version: the page is downloaded again and swapped in the same frame, with a quiet "Updated just now" in both languages; the key never leaves the address', async () => {
    await render(`/p/${ID}#${keyB64}`);
    const f = frame();
    expect(srcdoc()).toContain('Step 1');
    server.rev = 2000;
    server.bytes = bytes2;
    await every(30_000);
    await settle(60);
    expect(fullCalls()).toBe(2);
    expect(srcdoc()).toContain('Step 2');
    expect(frame()).toBe(f); // the same frame, nothing reloaded
    expect(note()!.textContent).toContain('Updated just now');
    expect(note()!.textContent).toContain('تم التحديث الآن');
    expect(note()!.getAttribute('role')).toBe('status');
    expect(JSON.stringify(calls)).not.toContain(keyB64);
    // the next look sees the new version as the starting point: no second download
    await every(30_000);
    await settle(30);
    expect(fullCalls()).toBe(2);
  });

  it('keeps the place the patient was reading and the language they chose', async () => {
    await render(`/p/${ID}#${keyB64}`);
    const f = frame();
    const win = f.contentWindow!;
    const posted = vi.spyOn(win, 'postMessage').mockImplementation(() => undefined);
    Object.defineProperty(f, 'contentWindow', { get: () => win, configurable: true }); // (the same window, whatever the test browser does when the frame loads again)
    // the page's own script says where it is and which language is shown
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { cc: 3, y: 420, lg: 'ar' }, source: win as MessageEventSource })));
    // a report from anywhere else is ignored
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { cc: 3, y: 999, lg: 'en' }, source: window })));
    server.rev = 2000;
    server.bytes = bytes2;
    await every(30_000);
    await settle(60);
    expect(srcdoc()).toContain('Step 2');
    expect(srcdoc()).toMatch(/id="lg-ar" checked/);
    expect(srcdoc()).not.toMatch(/id="lg-en" checked/);
    // when the new copy has loaded, the frame is told to scroll back
    expect(posted).not.toHaveBeenCalled();
    act(() => void f.dispatchEvent(new Event('load')));
    expect(posted).toHaveBeenCalledWith({ cc: 4, y: 420 }, '*');
  });

  it('asks again on focus and when the tab comes back, and not while it is hidden', async () => {
    await render(`/p/${ID}#${keyB64}`);
    await every(3_000);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(metaCalls()).toBe(1);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await every(90_000);
    await settle();
    expect(metaCalls()).toBe(1);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await every(3_000);
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(metaCalls()).toBe(2);
  });

  it('a push for this page (the service worker tells the open window) looks at once', async () => {
    await render(`/p/${ID}#${keyB64}`);
    server.rev = 2000;
    server.bytes = bytes2;
    // a push for another page changes nothing
    await act(async () => void worker.dispatchEvent(new MessageEvent('message', { data: { type: 'cc-patient-news', page: 'ZZZZZZZZZZZZZZZZ' } })));
    await settle();
    expect(metaCalls()).toBe(0);
    await act(async () => void worker.dispatchEvent(new MessageEvent('message', { data: { type: 'cc-patient-news', page: ID } })));
    await settle(60);
    expect(metaCalls()).toBe(1);
    expect(srcdoc()).toContain('Step 2');
  });

  it('a hiccup (offline, busy server, a page that has gone) leaves the page readable as it is', async () => {
    await render(`/p/${ID}#${keyB64}`);
    server.meta = () => new Response('', { status: 503 });
    await every(30_000);
    await settle();
    server.meta = () => new Response('', { status: 404 });
    await every(30_000);
    await settle();
    server.meta = () => {
      throw new Error('offline');
    };
    await every(30_000);
    await settle();
    expect(metaCalls()).toBe(3);
    expect(srcdoc()).toContain('Step 1');
    expect(host!.querySelector('[data-patient-view]')!.getAttribute('data-patient-view')).toBe('ready');
    expect(note()).toBeNull();
  });

  it('a page whose download carries no version still learns it from the first answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(String(url));
        if (String(url).endsWith('/meta')) return server.meta();
        return new Response(server.bytes as BodyInit, { status: 200 });
      }),
    );
    await render(`/p/${ID}#${keyB64}`);
    await every(30_000); // the first answer (1000) becomes the starting point
    await settle();
    expect(fullCalls()).toBe(1);
    server.rev = 2000;
    server.bytes = bytes2;
    await every(30_000);
    await settle(60);
    expect(srcdoc()).toContain('Step 2');
  });

  it('a link without its key never asks (nothing could be opened)', async () => {
    await render(`/p/${ID}`);
    await every(60_000);
    await settle();
    expect(calls).toEqual([]);
  });
});
