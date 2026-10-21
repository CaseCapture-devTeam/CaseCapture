import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { packPair } from '@/features/export/html/langPair';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), hasWebCrypto: vi.fn(() => true), importKey: vi.fn(), decrypt: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: mocks.hasWebCrypto, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage from './SharePage';

/**
 * The language of the shared case page (read by dentists): English only, no switch anywhere, whatever the app, the browser, `?lang=` or an old saved choice says. A page made when links came in two
 * languages opens its English copy; a page built only in Arabic keeps its own language, still with no switch. Words the dentist typed stay as typed.
 */

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

const styles = '<style>.x{color:red}</style>';
const en = `<!doctype html><html lang="en" class="no-js"><head><meta charset="utf-8"><meta name="cc-doctor" content="Dr. Sara Hassan"><meta name="cc-doctor-ar" content="د. سارة حسن"><title>Case</title>${styles}</head><body><h1>Hello case</h1></body></html>`;
const ar = `<!doctype html><html lang="ar" dir="rtl" class="no-js"><head><meta charset="utf-8"><title>حالة</title>${styles}</head><body><h1>مرحبا بالحالة</h1></body></html>`;
const PAIR = packPair(en, ar, { primary: 'en', other: 'ar' });
const TYPED = en.replace('<h1>Hello case</h1>', '<h1>Hello case</h1><p dir="auto">ألم عند المضغ منذ أسبوع</p>');
const ONLY_AR = ar.replace('<head>', '<head><meta name="cc-doctor" content="د. سارة حسن">');

let root: Root | null = null;
let host: HTMLElement | null = null;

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
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const text = () => host!.textContent ?? '';
const srcdoc = () => host!.querySelector('iframe')?.getAttribute('srcdoc') ?? '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.hasWebCrypto.mockReturnValue(true);
  mocks.importKey.mockReset();
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockReset();
  mocks.decrypt.mockImplementation(async () => PAIR);
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await unmount();
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  sessionStorage.clear();
  localStorage.clear();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('English only', () => {
  it('opens in English whatever language the app or the browser is in: the bar, the case in the frame, the direction', async () => {
    await i18n.changeLanguage('ar');
    localStorage.setItem('cc.lang', 'ar');
    await render();
    expect(text()).toContain('A case shared with you via CaseCapture');
    expect(text()).toContain('Make a case like this, free');
    expect(srcdoc()).toContain('Hello case');
    expect(srcdoc()).toContain('lang="en"');
    expect(srcdoc()).not.toContain('x-cc-lang'); // the second copy is not handed to the frame
    expect(document.documentElement.dir).toBe('ltr');
    expect(i18n.language).toBe('en');
  });

  it('has no language switch at all: not in the bar, not anywhere on the page', async () => {
    await render();
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
    expect(host!.querySelector('[data-link-lang-toggle]')).toBeNull();
    expect(host!.querySelector('[data-testid="link-lang-en"]')).toBeNull();
    expect(host!.querySelector('[data-testid="link-lang-ar"]')).toBeNull();
    expect(text()).not.toContain('العربية');
    expect(host!.querySelector('[data-share-bar]')!.textContent).not.toMatch(/[؀-ۿ]/);
  });

  it('an old saved choice (cc.linkLang = ar) changes nothing', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    await render();
    expect(text()).toContain('Make a case like this, free');
    expect(srcdoc()).toContain('Hello case');
    expect(document.documentElement.dir).toBe('ltr');
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
  });

  it('?lang=ar in the address is ignored, and nothing is saved', async () => {
    await render(`/s/${ID}?lang=ar#${KEY}`);
    expect(srcdoc()).toContain('Hello case');
    expect(text()).toContain('Make a case like this, free');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('cc.linkLang')).toBeNull();
  });

  it('the readable Pro address is English too', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    mocks.fetch.mockImplementation(async (_ref: unknown, _p: unknown, onInfo?: (i: unknown) => void) => {
      onInfo?.({ id: ID, pwBox: null, hasPdf: false, rev: 1 });
      return new Uint8Array([1, 2, 3]);
    });
    await render(`/dr/dr-sara/crowding#${KEY}`);
    expect(text()).toContain('Make a case like this, free');
    expect(srcdoc()).toContain('Hello case');
  });

  it('the words a dentist typed stay as typed (Arabic notes in an English page)', async () => {
    mocks.decrypt.mockImplementation(async () => TYPED);
    await render();
    expect(srcdoc()).toContain('ألم عند المضغ منذ أسبوع');
    expect(srcdoc()).toContain('lang="en"');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('is English while the page is still coming and in the messages that replace the case', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    mocks.fetch.mockImplementation(async () => 'gone');
    await render();
    expect(text()).toContain('This case is no longer shared.');
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
  });

  it('puts the app back in its own language when the page is left', async () => {
    localStorage.setItem('cc.lang', 'ar');
    await render();
    expect(i18n.language).toBe('en');
    await unmount();
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    localStorage.removeItem('cc.lang');
  });

  it('opens once: no second visit is counted', async () => {
    await render();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('a page made before links were English only', () => {
  it('a page in two languages opens its English copy, whichever of the two came first', async () => {
    mocks.decrypt.mockImplementation(async () => packPair(ar, en, { primary: 'ar', other: 'en' }));
    await render();
    expect(srcdoc()).toContain('Hello case');
    expect(srcdoc()).not.toContain('مرحبا بالحالة');
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
    expect(text()).toContain('Make a case like this, free');
  });

  it('a page built only in Arabic keeps showing its own language, with the bar in that language too, and no switch', async () => {
    mocks.decrypt.mockImplementation(async () => ONLY_AR);
    await render();
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
    expect(host!.querySelector('[data-link-lang-toggle]')).toBeNull();
    expect(srcdoc()).toContain('مرحبا بالحالة');
    expect(text()).toContain('اصنع حالة مثل هذه مجانًا');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('an English single page stays English and has no switch either', async () => {
    mocks.decrypt.mockImplementation(async () => en);
    await render();
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
    expect(srcdoc()).toContain('Hello case');
  });
});

describe('an address another program changed a little', () => {
  it('opens when something was added after the key (a & part, a slash) or the # was written %23', async () => {
    for (const path of [`/s/${ID}#${KEY}&utm_source=chat`, `/s/${ID}#${KEY}/`, `/s/${ID}%23${KEY}`]) {
      mocks.importKey.mockClear();
      sessionStorage.clear();
      await render(path);
      expect(mocks.importKey, path).toHaveBeenCalledWith(KEY);
      expect(srcdoc(), path).toContain('Hello case');
      await unmount();
    }
  });

  it('still asks for the whole link when there is no key at all', async () => {
    await render(`/s/${ID}`);
    expect(text()).toContain('This link is incomplete');
  });
});
