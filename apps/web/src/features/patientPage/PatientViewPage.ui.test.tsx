import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKey, encryptHtml, type ShareCrypto } from '@/features/share/crypto';
import PatientViewPage from './PatientViewPage';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const NAME = 'Mona Hassan Ali';
const PAGE = `<!doctype html><html lang="ar" dir="rtl"><head><title>رحلة علاجك</title></head><body><h1>رحلة علاجك</h1><p>${NAME}</p></body></html>`;
const c = webcrypto as unknown as ShareCrypto;

let root: Root | null = null;
let host: HTMLElement | null = null;
let calls: { url: string; init: RequestInit | undefined }[] = [];
let answer: () => Response | Promise<Response>;
let bytes: Uint8Array;
let keyB64: string;

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function render(path: string, strict = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/p/:id" element={<PatientViewPage />} />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => root!.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  await settle();
}
const view = () => host!.querySelector('[data-patient-view]')!.getAttribute('data-patient-view');
const text = () => host!.textContent ?? '';
const frame = () => host!.querySelector('iframe');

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
  answer = () => new Response(bytes as BodyInit, { status: 200 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return answer();
    }),
  );
  document.title = 'before';
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the page a patient opens', () => {
  it('decrypts with the key from the address and shows the page in a frame that cannot run code', async () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('ready');
    const f = frame()!;
    expect(f.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(f.getAttribute('srcdoc')).toBe(PAGE);
    // no sign-up bar, no app around it: no link, no header, and exactly one button, the globe of "Read in your language" (it has a label and no visible text)
    expect(host!.querySelectorAll('a, header')).toHaveLength(0);
    const buttons = host!.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.getAttribute('data-testid')).toBe('pv-translate');
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Read in your language · اقرأ بلغتك');
    expect(text()).toBe('');
    // exactly ONE request: the page itself, fresh, with no sign-in and no cookies; the key is not in it; nothing else was called
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`/v1/public/patient-page/${ID}`);
    expect(calls[0]!.init).toMatchObject({ method: 'GET', cache: 'no-store', credentials: 'omit' });
    expect(JSON.stringify(calls[0])).not.toContain(keyB64);
    expect(beacon).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'sendBeacon');
  });

  it('the tab never carries a name, and is put back when the page is left', async () => {
    await render(`/p/${ID}#${keyB64}`);
    expect(document.title).toBe('رحلة علاجك · Your treatment journey');
    expect(document.title).not.toContain('Mona');
    expect(document.head.querySelector('meta[name="robots"]')!.getAttribute('content')).toBe('noindex, nofollow');
    await act(async () => root!.unmount());
    root = null;
    expect(document.title).toBe('before');
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('asks the server once even when React runs the effect twice, and again (fresh) on every new visit', async () => {
    await render(`/p/${ID}#${keyB64}`, true);
    expect(calls).toHaveLength(1);
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    await render(`/p/${ID}#${keyB64}`);
    expect(calls).toHaveLength(2);
    expect(view()).toBe('ready');
  });
});

describe('when it cannot be opened (every message is in Arabic AND English)', () => {
  const both = (ar: string, en: string) => {
    expect(text()).toContain(ar);
    expect(text()).toContain(en);
    expect(host!.querySelector('[lang="ar"]')!.getAttribute('dir')).toBe('rtl');
    expect(host!.querySelector('[lang="en"]')!.getAttribute('dir')).toBe('ltr');
    // Arabic first
    expect(text().indexOf(ar)).toBeLessThan(text().indexOf(en));
  };

  it('a link without the key says to open the full link, and asks the server nothing', async () => {
    await render(`/p/${ID}`);
    expect(view()).toBe('noKey');
    both('الرابط غير مكتمل', 'Open the full link your dentist sent you.');
    expect(calls).toHaveLength(0);
  });

  it('a key that is not a key says the same', async () => {
    await render(`/p/${ID}#nope`);
    expect(view()).toBe('noKey');
    expect(calls).toHaveLength(0);
  });

  it('a page that was stopped or expired says to ask for a new link', async () => {
    answer = () => new Response('{}', { status: 404 });
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('gone');
    both('هذه الصفحة لم تعد متاحة', 'Ask your dentist for a new link.');
    expect(frame()).toBeNull();
  });

  it('an address that is not a page id never reaches the server', async () => {
    await render(`/p/short#${keyB64}`);
    expect(view()).toBe('gone');
    expect(calls).toHaveLength(0);
  });

  it('a wrong key says the link may be incomplete', async () => {
    const other = (await generateKey(c)).keyB64;
    await render(`/p/${ID}#${other}`);
    expect(view()).toBe('badKey');
    both('تعذّر فتح هذه الصفحة', 'could not be opened');
    expect(frame()).toBeNull();
  });

  it('a browser without Web Crypto says it cannot open the page', async () => {
    vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('noCrypto');
    both('لا يستطيع هذا المتصفح فتح الصفحة', 'This browser cannot open the page');
    expect(calls).toHaveLength(0);
  });

  it('being offline offers a retry button that asks again', async () => {
    answer = () => {
      throw new TypeError('network down');
    };
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('offline');
    both('تعذّر الاتصال', 'No connection');
    const retry = host!.querySelector<HTMLButtonElement>('[data-testid="pv-retry"]')!;
    expect(retry.textContent).toBe('حاول مرة أخرى · Try again');
    answer = () => new Response(bytes as BodyInit, { status: 200 });
    await act(async () => retry.click());
    await settle();
    expect(view()).toBe('ready');
    expect(calls).toHaveLength(2);
  });

  it('shows a loading state in both languages while it works', async () => {
    let release!: () => void;
    answer = () => new Promise<Response>((r) => (release = () => r(new Response(bytes as BodyInit))));
    await render(`/p/${ID}#${keyB64}`);
    expect(view()).toBe('loading');
    expect(text()).toContain('جارٍ فتح صفحتك');
    expect(text()).toContain('Opening your page');
    await act(async () => release());
    await settle();
    expect(view()).toBe('ready');
  });
});
