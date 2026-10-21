import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { shareBeaconBodySchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), visit: vi.fn(), beacon: vi.fn(), importKey: vi.fn(), decrypt: vi.fn(), copy: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchPublicShare: mocks.fetch, postShareVisit: mocks.visit, sendShareBeacon: mocks.beacon }));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: () => true, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

import SharePage from './SharePage';
import { forwardLink, isLinkKey, shortLink, shareKeyKey } from './forward';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PAGE = '<!doctype html><html><body><h1>Ali Hassan</h1></body></html>';
const DOCTOR_PAGE = '<!doctype html><html><head><meta name="cc-doctor" content="Dr. Sara Hassan"></head><body><h1>Ali Hassan</h1></body></html>';
const FULL = `${window.location.origin}/s/${ID}#${KEY}`;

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
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => void (await Promise.resolve()));
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const EXIT_MS = 600; // the sheet slides away before it leaves the page
const btn = () => host!.querySelector<HTMLButtonElement>('[data-share-forward]')!;
const sheet = () => document.querySelector<HTMLElement>('[data-forward-sheet]');
const q = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const click = async (el: Element | null) => {
  await act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
};
const openSheet = async () => {
  await click(btn());
  await settle();
};
const frameWindow = () => host!.querySelector('iframe')!.contentWindow!;
const message = (data: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: frameWindow() as MessageEventSource })));
const bodies = () => mocks.beacon.mock.calls.map((c) => c[1] as Record<string, unknown>);
const waText = () => new URL(q('[data-forward-whatsapp]').getAttribute('href')!).searchParams.get('text')!;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockImplementation(async () => PAGE);
  mocks.visit.mockResolvedValue(undefined);
  mocks.copy.mockResolvedValue(true);
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
});

describe('the link that is forwarded', () => {
  it('is the whole address with the key as the fragment, never a query, and refuses a key that is not a link key', () => {
    expect(forwardLink('https://casecapture.pro', ID, KEY)).toBe(`https://casecapture.pro/s/${ID}#${KEY}`);
    expect(forwardLink('https://casecapture.pro/', ID, KEY)).toBe(`https://casecapture.pro/s/${ID}#${KEY}`);
    const u = new URL(forwardLink('https://casecapture.pro', ID, KEY)!);
    expect(u.search).toBe('');
    expect(u.hash).toBe(`#${KEY}`);
    for (const bad of ['', 'short', KEY + 'x', KEY.slice(0, 42) + '=', '<script>']) {
      expect(isLinkKey(bad), bad).toBe(false);
      expect(forwardLink('https://casecapture.pro', ID, bad), bad).toBeNull();
    }
    expect(forwardLink('', ID, KEY)).toBeNull();
    expect(forwardLink('https://casecapture.pro', '', KEY)).toBeNull();
  });

  it('shows the address and the case code, and hides the key behind "#…"', () => {
    expect(shortLink(`https://casecapture.pro/s/${ID}#${KEY}`)).toBe(`casecapture.pro/s/${ID}#…`);
    expect(shortLink('https://casecapture.pro/s/x')).toBe('casecapture.pro/s/x');
  });
});

describe('the Forward button in the bar', () => {
  it('is a quiet icon button with its own name; it keeps its place but cannot be reached while the case is not shown', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(btn().classList.contains('invisible')).toBe(true); // out of the page's tab order and screen readers, still in the layout
    await act(async () => root!.unmount());
    host!.remove();
    mocks.fetch.mockImplementation(async () => new Uint8Array([1]));
    await render();
    expect(btn().classList.contains('invisible')).toBe(false);
    expect(btn().getAttribute('aria-label')).toBe('Forward');
    expect(btn().textContent).toBe(''); // icon only
    expect(btn().querySelector('svg')).not.toBeNull();
    expect(btn().className).not.toContain('cta-glow'); // only the sign-up button glows
  });

  it('is not there for a link with no key (the page cannot be opened, so there is nothing to pass on)', async () => {
    await render(`/s/${ID}`);
    expect(btn().classList.contains('invisible')).toBe(true);
  });

  it('keeps the sign-up and "How it works" buttons exactly as they were, in the same bar', async () => {
    await render();
    const bar = host!.querySelector('[data-share-bar]')!;
    expect(bar.querySelector('[data-share-how]')).not.toBeNull();
    expect(bar.querySelector('[data-share-cta]')!.className).toContain('cta-glow');
    expect(bar.querySelector('[data-share-how] svg')).not.toBeNull();
  });
});

describe('the sheet', () => {
  it('opens on a tap with the title, the line, the link without its key on screen, and the three ways to send', async () => {
    await render();
    expect(sheet()).toBeNull();
    await openSheet();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Send this case to a colleague');
    expect(q('[data-forward-message]').textContent).toContain('A case shared with me on CaseCapture, worth a look:');
    expect(q('[data-forward-link]').textContent).toBe(`${window.location.host}/s/${ID}#…`);
    expect(q('[data-forward-link]').textContent).not.toContain(KEY);
    expect(q('[data-forward-whatsapp]').textContent).toBe('Send on WhatsApp');
    expect(q('[data-forward-copy]').textContent).toBe('Copy link');
    // opening it counts nothing: only a real send does
    expect(bodies().filter((b) => b.cta)).toHaveLength(0);
  });

  it('says plainly, once, how long the link works (the rule of the share dialog: 7 days after the last open)', async () => {
    await render();
    await openSheet();
    expect(q('[data-forward-lifetime]').textContent).toBe('The link stays open while people keep opening it, and ends 7 days after the last open.');
    expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain('—');
  });

  it('WhatsApp gets a ready line and the WHOLE link with its key; the key stays in the fragment', async () => {
    await render();
    await openSheet();
    const a = q('[data-forward-whatsapp]') as HTMLAnchorElement;
    expect(a.href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(a.target).toBe('_blank');
    expect(a.rel).toContain('noopener');
    expect(waText()).toBe(`A case shared with me on CaseCapture, worth a look:\n${FULL}`);
    expect(waText()).toContain(`#${KEY}`);
  });

  it('names the doctor when the case page does, in the line only', async () => {
    mocks.decrypt.mockImplementation(async () => DOCTOR_PAGE);
    await render();
    await openSheet();
    expect(waText()).toBe(`Dr. Sara Hassan shared this case with me on CaseCapture, worth a look:\n${FULL}`);
  });

  it('copies the whole link, says so on the button, and goes back to "Copy link" by itself', async () => {
    await render();
    await openSheet();
    await click(q('[data-forward-copy]'));
    expect(mocks.copy).toHaveBeenCalledWith(FULL);
    expect(q('[data-forward-copy]').textContent).toBe('Link copied');
    await act(async () => void (await new Promise((r) => setTimeout(r, 2400))));
    expect(q('[data-forward-copy]').textContent).toBe('Copy link');
  });

  it('when the browser refuses to copy, shows the whole link to copy by hand, and counts nothing', async () => {
    mocks.copy.mockResolvedValue(false);
    await render();
    await openSheet();
    await click(q('[data-forward-copy]'));
    const manual = q('[data-forward-manual] input') as HTMLInputElement;
    expect(manual.value).toBe(FULL);
    expect(manual.readOnly).toBe(true);
    expect(q('[data-forward-manual]').textContent).toContain('Select it and copy it by hand');
    expect(bodies().filter((b) => b.cta)).toHaveLength(0);
  });

  it('offers the system share sheet only where the phone or browser has one, with the same line and link', async () => {
    await render();
    await openSheet();
    expect(document.querySelector('[data-forward-native]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await render();
    await openSheet();
    await click(q('[data-forward-native]'));
    expect(share).toHaveBeenCalledWith({ title: 'A case shared with me on CaseCapture', text: 'A case shared with me on CaseCapture, worth a look:', url: FULL });
    expect(bodies().at(-1)).toMatchObject({ cta: 'forward' });
  });

  it('a closed system share sheet is not a forward', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError'));
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await render();
    await openSheet();
    await click(q('[data-forward-native]'));
    expect(bodies().filter((b) => b.cta)).toHaveLength(0);
  });

  it('Escape closes it and focus goes back to the Forward button', async () => {
    await render();
    btn().focus();
    await openSheet();
    expect(sheet()).not.toBeNull();
    expect(document.activeElement).not.toBe(btn());
    expect(document.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true); // focus moved into the sheet
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(EXIT_MS);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(btn());
  });
});

describe('the tap is counted as "forward", and only that', () => {
  it('WhatsApp: one beacon with the button name, valid for the server, nothing else added', async () => {
    await render();
    await openSheet();
    await click(q('[data-forward-whatsapp]'));
    const last = bodies().at(-1)!;
    expect(last).toMatchObject({ cta: 'forward' });
    expect(shareBeaconBodySchema.safeParse(last).success).toBe(true);
    expect(Object.keys(last).sort()).toEqual(['cta', 'device', 'scroll', 'seconds', 'visitor']); // the kind of screen is the one small addition of the Pro insights
  });

  it('Copy counts too', async () => {
    await render();
    await openSheet();
    await click(q('[data-forward-copy]'));
    expect(bodies().at(-1)).toMatchObject({ cta: 'forward' });
  });

  it('the link, the key and the doctor are in no request, no beacon, no visit call and no stored value of this browser (the tab keeps only its own key)', async () => {
    mocks.decrypt.mockImplementation(async () => DOCTOR_PAGE);
    const fetchSpy = vi.fn(async () => new Response('', { status: 204 }));
    vi.stubGlobal('fetch', fetchSpy);
    await render();
    await openSheet();
    await click(q('[data-forward-copy]'));
    await click(q('[data-forward-whatsapp]'));
    const everything = JSON.stringify([mocks.beacon.mock.calls, mocks.visit.mock.calls, mocks.fetch.mock.calls, fetchSpy.mock.calls, { ...localStorage }]);
    for (const secret of [KEY, '#', '/s/' + ID + '#', 'Sara', 'Hassan', 'Ali', 'wa.me', 'worth a look']) expect(everything, secret).not.toContain(secret);
    expect(localStorage.length).toBe(1); // only the anonymous visit id
  });
});

describe('never while a picture is open in the case', () => {
  it('the button cannot be used while a picture fills the screen, and an open sheet closes when one opens', async () => {
    await render();
    message({ t: 'cc-lb', on: true });
    expect(btn().disabled).toBe(true);
    message({ t: 'cc-lb', on: false });
    expect(btn().disabled).toBe(false);
    await openSheet();
    expect(sheet()).not.toBeNull();
    message({ t: 'cc-lb', on: true });
    await settle(EXIT_MS);
    expect(sheet()).toBeNull();
  });
});

describe('when the address has lost its key part', () => {
  it('the key the tab kept when it opened the link still builds the whole link', async () => {
    await render(); // opened properly: the tab keeps the key beside the page it keeps
    expect(sessionStorage.getItem(shareKeyKey(ID))).toBe(KEY);
    await act(async () => root!.unmount());
    host!.remove();
    await render(`/s/${ID}`); // the same tab, an address with no #
    expect(btn().classList.contains('invisible')).toBe(false);
    await openSheet();
    expect(waText().endsWith(`/s/${ID}#${KEY}`)).toBe(true);
  });

  it('works with storage blocked: the key in the address is used, nothing is stored', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await render();
    await openSheet();
    expect(waText().endsWith(`/s/${ID}#${KEY}`)).toBe(true);
    get.mockRestore();
    set.mockRestore();
  });
});

describe('Arabic', () => {
  it('stays English even when this browser once chose Arabic', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    await render();
    expect(btn().getAttribute('aria-label')).not.toBe('إعادة توجيه');
    await openSheet();
    expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain('أرسل هذه الحالة إلى زميل');
    expect(q('[data-forward-message]').getAttribute('dir')).toBe('ltr');
  });

  it('an old page built only in Arabic: the button, the sheet, the line that is sent and the lifetime sentence are in Arabic, and the sheet reads right to left with the link left to right', async () => {
    mocks.decrypt.mockImplementation(async () => PAGE.replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    expect(btn().getAttribute('aria-label')).toBe('إعادة توجيه');
    await openSheet();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('أرسل هذه الحالة إلى زميل');
    expect(q('[data-forward-whatsapp]').textContent).toBe('إرسال عبر واتساب');
    expect(q('[data-forward-copy]').textContent).toBe('نسخ الرابط');
    expect(q('[data-forward-lifetime]').textContent).toBe('يبقى الرابط مفتوحًا ما دام الناس يفتحونه، وينتهي بعد 7 أيام من آخر فتح.');
    expect(q('[data-forward-message]').getAttribute('dir')).toBe('rtl');
    expect(q('[data-forward-link]').getAttribute('dir')).toBe('ltr');
    expect(waText()).toBe(`حالة وصلتني عبر CaseCapture، تستحق أن تراها:\n${FULL}`);
    expect(dialog.textContent).not.toContain('—');
  });
});
