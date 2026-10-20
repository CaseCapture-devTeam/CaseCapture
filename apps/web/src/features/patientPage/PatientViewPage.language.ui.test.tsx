import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { generateKey, encryptHtml, type ShareCrypto } from '@/features/share/crypto';
import PatientViewPage from './PatientViewPage';
import { renderPatientPage } from './template';
import type { PageContent, PageLine, PageTooth } from './content';
import { withLanguage } from './viewLang';

vi.setConfig({ testTimeout: 20000 });

/**
 * The language a patient's page opens in (as sent, else as the phone speaks), and "Read in your language": the phone's own translator, started only by
 * the patient's tap, working on text the page decrypted on the phone, with no request of ours.
 */

const ID = 'AbCdEfGhIjKlMnOp';
const c = webcrypto as unknown as ShareCrypto;
const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const tooth: PageTooth = { fdi: '16', label: '16', name: 'Upper right first molar', state: 'now', found: [], plan: [], steps: [{ key: 's:p:0|crown', text: 'Crown', status: 'now' }], photos: [] };
const CONTENT = {
  v: 1,
  lang: 'en',
  clinic: { name: 'Noor Dental', doctor: 'Dr Sara Hassan', logo: null },
  firstName: 'Mona',
  photos: [],
  found: [line('f:x', 'A cavity in a molar')],
  teeth: { system: 'FDI', dentition: 'permanent', items: [tooth] },
  stages: [{ id: 'p:0', title: line('t:p:0', 'First stage'), owner: 'Dr Khaled', state: 'current', steps: [{ ...line('s:p:0|crown', 'Crown'), status: 'now' }] }],
  progress: { done: 1, total: 4, percent: 25 },
  milestone: 'half',
  nextVisit: null,
  whatsapp: '201001234567',
  madeWith: true,
} as unknown as PageContent;
const PAGE = renderPatientPage({ en: { ...CONTENT, lang: 'en' }, ar: { ...CONTENT, lang: 'ar' } }, {}, { origin: 'https://app.test' });

let root: Root | null = null;
let host: HTMLElement | null = null;
let calls: string[] = [];
let bytes: Uint8Array;
let keyB64: string;
let phone = 'en-US';

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function render(hash: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/p/${ID}${hash}`]}>
        <Routes>
          <Route path="/p/:id" element={<PatientViewPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle(60);
}
const srcdoc = () => host!.querySelector('iframe')!.getAttribute('srcdoc')!;
const checked = (html: string) => (/<input\b[^>]*\bid="lg-ar"[^>]*\schecked/.test(html) ? 'ar' : /<input\b[^>]*\bid="lg-en"[^>]*\schecked/.test(html) ? 'en' : 'none');
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const globe = () => q<HTMLButtonElement>('[data-testid="pv-translate"]')!;
const sheet = () => q('[data-testid="pv-translate-sheet"]');
const sheetText = () => sheet()?.textContent ?? '';
async function openSheet() {
  await act(async () => globe().click());
  await settle(60);
}
const click = async (sel: string) => {
  await act(async () => q<HTMLButtonElement>(sel)!.click());
  await settle(60);
};

/** A phone whose browser has a translator: it writes "[es] " before every text. */
function withTranslator(availability = 'available', translate: (s: string) => Promise<string> = async (s) => `[es] ${s}`) {
  const asked: string[] = [];
  const translator = {
    translate: vi.fn(async (s: string) => {
      asked.push(s);
      return translate(s);
    }),
    destroy: vi.fn(),
  };
  const create = vi.fn(async (_o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: EventTarget) => void }) => translator);
  const check = vi.fn(async (_o: { sourceLanguage: string; targetLanguage: string }) => availability);
  vi.stubGlobal('Translator', { availability: check, create });
  return { asked, translator, create, check };
}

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
  phone = 'en-US';
  vi.spyOn(navigator, 'language', 'get').mockImplementation(() => phone);
  vi.spyOn(navigator, 'languages', 'get').mockImplementation(() => [phone]);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${url} ${JSON.stringify(init ?? {})}`);
      return new Response(bytes as BodyInit, { status: 200 });
    }),
  );
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the language the page opens in', () => {
  it.each([
    ['sent in Arabic, phone in English', 'ar', 'en-US', 'ar'],
    ['sent in English, phone in Arabic', 'en', 'ar-EG', 'en'],
    ['sent in English, phone in English', 'en', 'en-GB', 'en'],
    ['sent in Arabic, phone in Spanish', 'ar', 'es-ES', 'ar'],
    ['no language, phone in Arabic (an old or forwarded link)', null, 'ar-SA', 'ar'],
    ['no language, phone in Arabic (just "ar")', null, 'ar', 'ar'],
    ['no language, phone in English', null, 'en-US', 'en'],
    ['no language, phone in French', null, 'fr-FR', 'en'],
    ['a language we do not have, phone in Arabic', 'fr', 'ar-EG', 'ar'],
  ])('%s', async (_name, sent, phoneTag, shown) => {
    phone = phoneTag;
    await render(`#${keyB64}${sent ? `&l=${sent}` : ''}`);
    expect(checked(srcdoc())).toBe(shown);
    // only the mark moved: the page is otherwise the one the dentist's device built
    expect(srcdoc() === withLanguage(PAGE, shown as 'en' | 'ar')).toBe(true);
  });

  it('opens a link with a language exactly as one without (the key is just the part before the &), and the server hears neither the key nor the language', async () => {
    await render(`#${keyB64}&l=ar`);
    expect(host!.querySelector('[data-patient-view]')!.getAttribute('data-patient-view')).toBe('ready');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(`/v1/public/patient-page/${ID} `);
    expect(calls[0]).not.toContain(keyB64);
    expect(calls[0]).not.toContain('l=ar');
    expect(calls[0]).not.toContain('?');
  });

  it('still says "incomplete" for a link with a language but no key', async () => {
    await render('#&l=ar');
    expect(host!.querySelector('[data-patient-view]')!.getAttribute('data-patient-view')).toBe('noKey');
    expect(calls).toHaveLength(0);
  });
});

describe('"Read in your language": the globe', () => {
  it('is one small round 44 px button at the bottom-end corner, labelled in both languages, with no link and no header around the page', async () => {
    await render(`#${keyB64}&l=en`);
    const b = globe();
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('aria-label')).toBe('Read in your language · اقرأ بلغتك');
    expect(b.getAttribute('title')).toBe('Read in your language · اقرأ بلغتك');
    expect(b.className).toContain('rounded-full');
    expect(b.className).toContain('size-11');
    expect(b.className).toContain('end-4');
    expect(b.className).toContain('bottom-');
    expect(b.querySelector('svg')).not.toBeNull();
    expect(host!.querySelectorAll('button')).toHaveLength(1);
    expect(host!.querySelectorAll('a, header')).toHaveLength(0);
  });

  it('is labelled the other way round on an Arabic phone', async () => {
    phone = 'ar-EG';
    await render(`#${keyB64}`);
    expect(globe().getAttribute('aria-label')).toBe('اقرأ بلغتك · Read in your language');
  });

  it('is not there when the page could not be opened', async () => {
    await render('#nope');
    expect(q('[data-testid="pv-translate"]')).toBeNull();
  });

  it('does nothing by itself: no sheet, no question to the translator, until the patient taps', async () => {
    const t = withTranslator();
    await render(`#${keyB64}&l=en`);
    phone = 'es-ES';
    await settle(60);
    expect(sheet()).toBeNull();
    expect(t.check).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
    expect(t.translator.translate).not.toHaveBeenCalled();
  });
});

describe('when the phone has no translator of its own', () => {
  it('shows the browser steps and one honest line, in English first on an English phone, then Arabic', async () => {
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(sheet()!.getAttribute('data-state')).toBe('none');
    const blocks = [...sheet()!.querySelectorAll('[data-lang]')];
    expect(blocks.map((b) => b.getAttribute('data-lang'))).toEqual(['en', 'ar']);
    expect(blocks[0]!.getAttribute('dir')).toBe('ltr');
    expect(blocks[1]!.getAttribute('dir')).toBe('rtl');
    expect(blocks[0]!.textContent).toContain('Chrome: tap ⋮, then Translate.');
    expect(blocks[0]!.textContent).toContain('Safari: tap aA, then Translate.');
    expect(blocks[0]!.textContent).toContain('Nothing goes to CaseCapture.');
    expect(blocks[0]!.textContent).toContain("sends the page text to its maker's translation service");
    expect(blocks[1]!.textContent).toContain('ترجمة');
    expect(blocks[1]!.textContent).toContain('لا يصل شيء إلى CaseCapture');
    expect(q('[data-testid="pv-translate-go"]')).toBeNull();
  });

  it('speaks Arabic first, right to left, on an Arabic phone', async () => {
    phone = 'ar-EG';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    const blocks = [...sheet()!.querySelectorAll('[data-lang]')];
    expect(blocks.map((b) => b.getAttribute('data-lang'))).toEqual(['ar', 'en']);
    expect(blocks[0]!.getAttribute('dir')).toBe('rtl');
    expect(blocks[0]!.getAttribute('lang')).toBe('ar');
    expect(sheetText().indexOf('يستطيع متصفح هاتفك')).toBeLessThan(sheetText().indexOf("Your phone's browser can translate"));
  });

  it('gives the same steps when the phone speaks the language of the copy, even with a translator', async () => {
    withTranslator();
    phone = 'en-US';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(sheet()!.getAttribute('data-state')).toBe('none');
    expect(sheetText()).toContain('Chrome: tap');
  });

  it('gives the steps when the translator cannot do this pair of languages', async () => {
    withTranslator('unavailable');
    phone = 'es-ES';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(sheet()!.getAttribute('data-state')).toBe('none');
    expect(sheetText()).toContain('Chrome: tap');
  });

  it('sends nothing anywhere', async () => {
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(calls).toHaveLength(1);
  });
});

describe('when the phone translates by itself', () => {
  async function ready(over: Parameters<typeof withTranslator> = []) {
    const t = withTranslator(...over);
    phone = 'es-ES';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    return t;
  }

  it('offers it in the phone\'s language, and starts only when the patient taps the button', async () => {
    const t = await ready();
    expect(sheet()!.getAttribute('data-state')).toBe('device');
    expect(t.check).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'es-ES' });
    expect(sheetText()).toContain('Translate to español');
    expect(sheetText()).toContain('nothing is sent anywhere');
    expect(sheetText()).not.toContain('downloads the language');
    expect(t.create).not.toHaveBeenCalled();
    expect(t.translator.translate).not.toHaveBeenCalled();
    expect(srcdoc() === PAGE).toBe(true);
  });

  it('translates the text of the copy being read, leaves names, tooth numbers and counts as written, and shows "Show original"', async () => {
    const t = await ready();
    await click('[data-testid="pv-translate-go"]');
    expect(t.create).toHaveBeenCalledTimes(1);
    expect(t.create.mock.calls[0]![0]).toMatchObject({ sourceLanguage: 'en', targetLanguage: 'es-ES' });
    const html = srcdoc();
    expect(html === PAGE).toBe(false);
    const d = new DOMParser().parseFromString(html, 'text/html');
    const en = d.querySelector('.L-en')!;
    expect(en.textContent).toContain('[es] A cavity in a molar');
    expect(en.textContent).toContain('[es] Your progress');
    // what the translator was given: words only
    expect(t.asked).toContain('A cavity in a molar');
    for (const s of t.asked) for (const never of ['Noor Dental', 'Dr Sara', 'Mona', 'Khaled', '16']) expect(s).not.toContain(never);
    // names, the tooth number and the counts are as written
    expect(en.querySelector('header.clinic strong')!.textContent).toBe('Noor Dental');
    expect(en.querySelector('header.clinic span bdi')!.textContent).toBe('Dr Sara Hassan');
    expect(en.querySelector('.kicker bdi bdi')!.textContent).toBe('Mona');
    expect(en.querySelector('a.tchip bdi[translate="no"]')!.textContent).toBe('16');
    expect(en.querySelector('.rc b')!.textContent).toBe('1 [es] of 4');
    expect([...en.querySelectorAll('[translate="no"]')].some((e) => e.textContent!.includes('[es]'))).toBe(false);
    // the Arabic copy and the language switch are untouched; English is still the copy that shows
    expect(d.querySelector('.L-ar')!.outerHTML).toBe(new DOMParser().parseFromString(PAGE, 'text/html').querySelector('.L-ar')!.outerHTML);
    expect(checked(html)).toBe('en');
    expect(en.getAttribute('lang')).toBe('es-ES');
    // the sheet says so, and offers the way back
    expect(sheet()!.getAttribute('data-state')).toBe('translated');
    expect(sheetText()).toContain('Translated by your phone');
    expect(sheetText()).toContain('Show original');
    expect(globe().getAttribute('data-translated')).toBe('true');
    expect(t.translator.destroy).toHaveBeenCalled();
    // and not a single request of ours
    expect(calls).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('"Show original" puts the page back exactly as it was sent', async () => {
    await ready();
    await click('[data-testid="pv-translate-go"]');
    expect(srcdoc() === PAGE).toBe(false);
    await click('[data-testid="pv-original"]');
    expect(srcdoc() === PAGE).toBe(true);
    expect(globe().getAttribute('data-translated')).toBeNull();
    expect(sheet()!.getAttribute('data-state')).toBe('device');
    expect(sheetText()).toContain('Translate to español');
    // and the patient can translate again
    await click('[data-testid="pv-translate-go"]');
    expect(srcdoc()).toContain('[es] A cavity in a molar');
  });

  it('keeps the translation when the sheet is closed and opened again, and the sheet still offers the way back', async () => {
    await ready();
    await click('[data-testid="pv-translate-go"]');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(300);
    expect(srcdoc()).toContain('[es] A cavity in a molar');
    await openSheet();
    expect(sheet()!.getAttribute('data-state')).toBe('translated');
    expect(q('[data-testid="pv-original"]')).not.toBeNull();
  });

  it('says first that the language will be downloaded, and shows how far the download is', async () => {
    let finish!: () => void;
    const t = withTranslator('downloadable');
    t.create.mockImplementation(async (o) => {
      const m = new EventTarget();
      o.monitor?.(m);
      m.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.5 }));
      await new Promise<void>((r) => (finish = r));
      return t.translator;
    });
    phone = 'es-ES';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(sheetText()).toContain('The first time, your phone downloads the language');
    await click('[data-testid="pv-translate-go"]');
    expect(q('[data-testid="pv-working"]')!.textContent).toContain('Downloading the language… 50%');
    expect(srcdoc() === PAGE).toBe(true);
    await act(async () => finish());
    await settle(80);
    expect(sheet()!.getAttribute('data-state')).toBe('translated');
  });

  it('says it could not translate when the phone fails, keeps the page as it was, and lets the patient try again', async () => {
    await ready([ 'available', async () => Promise.reject(new Error('no')) ]);
    await click('[data-testid="pv-translate-go"]');
    expect(sheetText()).toContain('Could not translate. Try again.');
    expect(srcdoc() === PAGE).toBe(true);
    expect(q('[data-testid="pv-translate-go"]')).not.toBeNull();
  });

  it('stops quietly when the sheet is closed in the middle, and does not change the page afterwards', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = withTranslator('available', async (s) => {
      await gate;
      return `[es] ${s}`;
    });
    phone = 'es-ES';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    await act(async () => q<HTMLButtonElement>('[data-testid="pv-translate-go"]')!.click());
    await settle(30);
    expect(q('[data-testid="pv-working"]')).not.toBeNull();
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(300);
    await act(async () => release());
    await settle(100);
    expect(srcdoc() === PAGE).toBe(true);
    expect(t.translator.destroy).toHaveBeenCalled();
  });

  it('translates the Arabic copy of a page sent in Arabic, for a phone in English', async () => {
    const t = withTranslator();
    phone = 'en-GB';
    await render(`#${keyB64}&l=ar`);
    await openSheet();
    expect(t.check).toHaveBeenCalledWith({ sourceLanguage: 'ar', targetLanguage: 'en-GB' });
    // an English phone reading the Arabic copy is offered English
    expect(sheetText()).toContain('Translate to English');
    await click('[data-testid="pv-translate-go"]');
    const d = new DOMParser().parseFromString(srcdoc(), 'text/html');
    expect(d.querySelector('.L-ar')!.getAttribute('dir')).toBe('ltr');
    expect(d.querySelector('.L-ar')!.textContent).toContain('[es] ');
    expect(checked(srcdoc())).toBe('ar');
  });

  it('keeps the sheet in the right direction on an Arabic phone and offers Arabic', async () => {
    const t = withTranslator();
    phone = 'ar-EG';
    await render(`#${keyB64}&l=en`);
    await openSheet();
    expect(t.check).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'ar-EG' });
    const blocks = [...sheet()!.querySelectorAll('[data-lang]')];
    expect(blocks.map((b) => b.getAttribute('data-lang'))).toEqual(['ar', 'en']);
    expect(blocks[0]!.getAttribute('dir')).toBe('rtl');
    expect(sheetText()).toContain('ترجم إلى');
    await click('[data-testid="pv-translate-go"]');
    const d = new DOMParser().parseFromString(srcdoc(), 'text/html');
    expect(d.querySelector('.L-en')!.getAttribute('dir')).toBe('rtl');
    expect(sheetText()).toContain('تُرجمت بواسطة هاتفك');
    expect(sheetText()).toContain('عرض الأصل');
  });
});
