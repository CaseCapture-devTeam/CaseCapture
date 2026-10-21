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
 * The language of the shared case page: English first, a switch in the bar, the whole page (the bar AND the case in the frame) turned around by it, remembered in this browser;
 * pages made before links came in two languages show in the language they were built in, with no switch.
 */

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

const styles = '<style>.x{color:red}</style>';
const en = `<!doctype html><html lang="en" class="no-js"><head><meta charset="utf-8"><meta name="cc-doctor" content="Dr. Sara Hassan"><meta name="cc-doctor-ar" content="د. سارة حسن"><title>Case</title>${styles}</head><body><h1>Hello case</h1></body></html>`;
const ar = `<!doctype html><html lang="ar" dir="rtl" class="no-js"><head><meta charset="utf-8"><title>حالة</title>${styles}</head><body><h1>مرحبا بالحالة</h1></body></html>`;
const PAIR = packPair(en, ar, { primary: 'en', other: 'ar' });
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
const btn = (l: 'en' | 'ar') => host!.querySelector(`[data-testid="link-lang-${l}"]`) as HTMLButtonElement | null;
const tap = async (el: HTMLElement) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
};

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

describe('English first', () => {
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

  it('has the switch in the bar: two buttons, English on, each 36 px drawn with a 44 px tap area, reachable by keyboard', async () => {
    await render();
    const bar = host!.querySelector('[data-share-bar]')!;
    expect(bar.contains(btn('en')!)).toBe(true);
    expect(btn('en')!.getAttribute('aria-pressed')).toBe('true');
    expect(btn('ar')!.getAttribute('aria-pressed')).toBe('false');
    expect(btn('ar')!.textContent).toBe('العربية');
    expect(btn('ar')!.getAttribute('lang')).toBe('ar');
    for (const l of ['en', 'ar'] as const) {
      expect(btn(l)!.tagName).toBe('BUTTON');
      expect(btn(l)!.tabIndex).toBeGreaterThanOrEqual(0);
      // (36 px drawn from 768 px up, with a 44 px tap area that reaches beyond the drawn button; one 44 px button on a phone)
      expect(btn(l)!.className).toContain('h-9');
      expect(btn(l)!.className).toContain('after:-inset-y-[4px]');
      expect(btn(l)!.className).toContain('min-w-11');
    }
    expect(host!.querySelector('[data-link-lang]')!.getAttribute('aria-label')).toBe('Language');
  });
});

describe('the switch', () => {
  it('turns the whole page: the bar in Arabic, the direction right to left, and the case in the frame in Arabic; the choice is remembered in this browser only for link pages', async () => {
    localStorage.setItem('cc.lang', 'en');
    await render();
    await tap(btn('ar')!);
    expect(text()).toContain('حالة تمت مشاركتها معك عبر CaseCapture');
    expect(text()).toContain('اصنع حالة مثل هذه مجانًا');
    expect(document.documentElement.dir).toBe('rtl');
    expect(srcdoc()).toContain('مرحبا بالحالة');
    expect(srcdoc()).toContain('dir="rtl"');
    expect(btn('ar')!.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('cc.linkLang')).toBe('ar');
    expect(localStorage.getItem('cc.lang')).toBe('en'); // the dentist's own app language is not touched
    // and back
    await tap(btn('en')!);
    expect(srcdoc()).toContain('Hello case');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('cc.linkLang')).toBe('en');
  });

  it('is remembered: the same browser opens the next link in Arabic', async () => {
    await render();
    await tap(btn('ar')!);
    await unmount();
    sessionStorage.clear();
    await render(`/s/${'ZyXwVuTsRqPoNmLk'}#${KEY}`);
    expect(text()).toContain('اصنع حالة مثل هذه مجانًا');
    expect(srcdoc()).toContain('مرحبا بالحالة');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('the address wins over the remembered choice (?lang=)', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    await render(`/s/${ID}?lang=en#${KEY}`);
    expect(srcdoc()).toContain('Hello case');
    expect(text()).toContain('Make a case like this, free');
    await unmount();
    sessionStorage.clear();
    localStorage.clear();
    await render(`/s/${ID}?lang=ar#${KEY}`);
    expect(srcdoc()).toContain('مرحبا بالحالة');
  });

  it('a switch while reading does not count a second visit or lose the link', async () => {
    await render();
    await tap(btn('ar')!);
    await tap(btn('en')!);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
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

  it('is there while the page is still coming (the bar words follow it) and in the messages that replace the case', async () => {
    mocks.fetch.mockImplementation(async () => 'gone');
    await render();
    expect(text()).toContain('This case is no longer shared.');
    await tap(btn('ar')!);
    expect(text()).toContain('لم تعد هذه الحالة مشاركة.');
  });
});

describe('a page made before links came in two languages', () => {
  it('shows in the language it was built in, with the bar in that language too, and no switch', async () => {
    mocks.decrypt.mockImplementation(async () => ONLY_AR);
    await render();
    expect(host!.querySelector('[data-link-lang]')).toBeNull();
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
