import { describe, expect, it, vi } from 'vitest';
import { renderPatientPage } from './template';
import type { PageContent, PageLine, PageTooth } from './content';
import { TranslationCancelled, getEngine, offerFor, phoneTags, targetCandidates, translatableNodes, translatePage, type TranslationEngine, type TranslatorLike } from './viewTranslate';
import { withLanguage } from './viewLang';

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const tooth: PageTooth = { fdi: '16', label: '16', name: 'Upper right first molar', state: 'now', found: [], plan: [], steps: [{ key: 's:p:0|crown', text: 'Crown', status: 'now' }], photos: [] };

const CONTENT: PageContent = {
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
  team: [{ name: 'Dr Khaled Nour', specialty: 'Endodontics', role: 'contributor', stages: ['First stage'] }],
} as unknown as PageContent;

const PAGE = renderPatientPage({ en: { ...CONTENT, lang: 'en' }, ar: { ...CONTENT, lang: 'ar' } }, {}, { origin: 'https://app.test' });
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const ARABIC_LETTER = /[؀-ۿ]/;

/** A translator that writes "[es] " before what it is given, and remembers what it was asked. */
function fake(over: Partial<TranslatorLike> = {}) {
  const asked: string[] = [];
  const t: TranslatorLike = {
    translate: async (s) => {
      asked.push(s);
      return `[es] ${s}`;
    },
    destroy: vi.fn(),
    ...over,
  };
  return { t, asked };
}

describe('the translator the browser has', () => {
  it('finds the current Translator, and maps its answers', async () => {
    const availability = vi.fn(async (_o: unknown) => 'downloadable');
    const create = vi.fn(async (_o: unknown) => ({ translate: async (s: string) => s }));
    const engine = getEngine({ Translator: { availability, create } })!;
    expect(await engine.availability('en', 'es')).toBe('downloadable');
    expect(availability).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'es' });
    await engine.create('en', 'es');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'es' }));
    expect(await getEngine({ Translator: { availability: async () => 'what', create } })!.availability('en', 'es')).toBe('unavailable');
  });

  it('reports a download as progress', async () => {
    const create = vi.fn(async (o: { monitor?: (m: EventTarget) => void }) => {
      const m = new EventTarget();
      o.monitor?.(m);
      m.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.4 }));
      m.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 7 }));
      return { translate: async (s: string) => s };
    });
    const seen: number[] = [];
    await getEngine({ Translator: { availability: async () => 'available', create } })!.create('en', 'es', (f) => seen.push(f));
    expect(seen).toEqual([0.4, 1]);
  });

  it('also understands the older translation.createTranslator shape', async () => {
    const canTranslate = vi.fn(async (_o: unknown) => 'after-download');
    const createTranslator = vi.fn(async (_o: unknown) => ({ translate: async (s: string) => s }));
    const engine = getEngine({ translation: { canTranslate, createTranslator } })!;
    expect(await engine.availability('en', 'es')).toBe('downloadable');
    canTranslate.mockResolvedValueOnce('readily').mockResolvedValueOnce('no');
    expect(await engine.availability('en', 'es')).toBe('available');
    expect(await engine.availability('en', 'es')).toBe('unavailable');
    await engine.create('en', 'es');
    expect(createTranslator).toHaveBeenCalled();
  });

  it('is nothing in a browser without one', () => {
    expect(getEngine({})).toBeNull();
    expect(getEngine({ Translator: {} as never })).toBeNull();
  });

  it('lists the phone languages whole and then by their main part, without repeats', () => {
    expect(targetCandidates(['es-419', 'es'])).toEqual(['es-419', 'es']);
    expect(targetCandidates(['pt_BR', 'en-US', 'en'])).toEqual(['pt-BR', 'pt', 'en-US', 'en']);
    expect(targetCandidates(['', '  '])).toEqual([]);
    expect(phoneTags({ language: 'fr-CA', languages: ['fr-CA', 'fr', 'en'] })).toEqual(['fr-CA', 'fr', 'en']);
  });
});

describe('what the phone can do for this page', () => {
  const engine = (answers: Record<string, string>): TranslationEngine => ({
    availability: async (_s, t) => {
      if (t === 'boom') throw new Error('bad tag');
      return (answers[t] ?? 'unavailable') as never;
    },
    create: async () => fake().t,
  });

  it('offers the first language of the phone it can do, from the copy being read', async () => {
    expect(await offerFor('en', ['es-419', 'es'], engine({ es: 'available' }))).toEqual({ kind: 'device', target: 'es', availability: 'available' });
    expect(await offerFor('en', ['es-419', 'es'], engine({ 'es-419': 'downloadable', es: 'available' }))).toEqual({ kind: 'device', target: 'es-419', availability: 'downloadable' });
    expect(await offerFor('en', ['boom', 'fr'], engine({ fr: 'downloading' }))).toEqual({ kind: 'device', target: 'fr', availability: 'downloading' });
    expect(await offerFor('ar', ['en-US', 'en'], engine({ en: 'available' }))).toEqual({ kind: 'device', target: 'en', availability: 'available' });
  });

  it('offers nothing when the phone speaks the language of the copy, has no translator, or cannot do the pair', async () => {
    expect(await offerFor('en', ['en-US', 'en'], engine({ en: 'available' }))).toEqual({ kind: 'none', reason: 'same-language' });
    expect(await offerFor('ar', ['ar-EG', 'ar'], engine({}))).toEqual({ kind: 'none', reason: 'same-language' });
    expect(await offerFor('en', [], null)).toEqual({ kind: 'none', reason: 'same-language' });
    expect(await offerFor('en', ['es'], null)).toEqual({ kind: 'none', reason: 'no-translator' });
    expect(await offerFor('en', ['es'], engine({}))).toEqual({ kind: 'none', reason: 'no-pair' });
  });
});

describe('the words of a copy that may be translated', () => {
  const copy = (html: string, lang: 'en' | 'ar') => doc(html).querySelector(`.L-${lang}`)!;

  it('leaves out names, tooth numbers, counts and blank text', () => {
    const texts = translatableNodes(copy(PAGE, 'en')).map((n) => n.nodeValue!.trim());
    expect(texts).toContain('A cavity in a molar');
    expect(texts).toContain('Your progress');
    expect(texts).toContain('Hello');
    for (const skipped of ['Noor Dental', 'Dr Sara Hassan', 'Mona', 'Dr Khaled', 'Dr Khaled Nour', '16']) expect(texts).not.toContain(skipped);
    expect(texts.some((x) => x.includes('Noor Dental') || x.includes('Dr Sara'))).toBe(false);
    expect(texts.every((x) => x !== '')).toBe(true);
    // the progress numbers are marked, the word between them is not
    expect(texts).toContain('of');
    expect(texts).not.toContain('1');
    expect(texts).not.toContain('4');
  });

  it('skips svg, style and script text whatever its place', () => {
    const d = doc('<div class="L-en"><p>keep</p><svg><title>t</title><text>no</text></svg><style>p{}</style><script>x()</script><span translate="no">a<b>b</b></span><span translate="yes">yes</span></div>');
    expect(translatableNodes(d.querySelector('.L-en')!).map((n) => n.nodeValue)).toEqual(['keep', 'yes']);
  });
});

describe('translating the page', () => {
  it('translates only the copy being read, keeps spacing, and leaves names and numbers exactly as written', async () => {
    const { t, asked } = fake();
    const out = await translatePage(PAGE, 'en', 'es', t);
    const d = doc(out);
    const en = d.querySelector('.L-en')!;
    const ar = d.querySelector('.L-ar')!;
    // what the translator was given: real words, each once, none of the names or numbers
    expect(asked).toContain('A cavity in a molar');
    expect(asked.length).toBe(new Set(asked).size);
    for (const s of asked) {
      expect(s).toBe(s.trim());
      for (const never of ['Noor Dental', 'Dr Sara', 'Mona', 'Khaled', '16']) expect(s).not.toContain(never);
    }
    // the English copy changed, the names and numbers inside it did not
    expect(en.textContent).toContain('[es] A cavity in a molar');
    expect(en.textContent).toContain('Noor Dental');
    expect(en.textContent).toContain('Dr Sara Hassan');
    expect([...en.querySelectorAll('[translate="no"]')].every((e) => !e.textContent!.includes('[es]'))).toBe(true);
    expect(en.querySelector('bdi[dir="ltr"][translate="no"]')!.textContent).toBe('16');
    expect(en.querySelector('.rc b')!.textContent).toBe('1 [es] of 4');
    // the other copy is untouched
    expect(ar.outerHTML).toBe(doc(PAGE).querySelector('.L-ar')!.outerHTML);
    // the rest of the document (style, defs, radios, base) is still there
    expect(d.querySelector('style')!.textContent).toBe(doc(PAGE).querySelector('style')!.textContent);
    expect(d.querySelectorAll('input.lg')).toHaveLength(2);
    expect(out.startsWith('<!doctype html>')).toBe(true);
    expect(out).not.toContain('<script');
  });

  it('puts the target language and its direction on the copy', async () => {
    const es = doc(await translatePage(PAGE, 'en', 'es-419', fake().t)).querySelector('.L-en')!;
    expect([es.getAttribute('lang'), es.getAttribute('dir')]).toEqual(['es-419', 'ltr']);
    const ar = doc(await translatePage(PAGE, 'en', 'ar', fake().t)).querySelector('.L-en')!;
    expect([ar.getAttribute('lang'), ar.getAttribute('dir')]).toEqual(['ar', 'rtl']);
    const fa = doc(await translatePage(PAGE, 'ar', 'fa-IR', fake().t)).querySelector('.L-ar')!;
    expect(fa.getAttribute('dir')).toBe('rtl');
  });

  it('works on the Arabic copy, and on a page that opens in Arabic', async () => {
    const { t, asked } = fake();
    const out = await translatePage(withLanguage(PAGE, 'ar'), 'ar', 'en', t);
    expect(asked.some((s) => ARABIC_LETTER.test(s))).toBe(true);
    expect(doc(out).querySelector('#lg-ar')!.hasAttribute('checked')).toBe(true);
    expect(doc(out).querySelector('#lg-en')!.hasAttribute('checked')).toBe(false);
    expect(doc(out).querySelector('.L-en')!.outerHTML).toBe(doc(PAGE).querySelector('.L-en')!.outerHTML);
  });

  it('escapes what the translator returns instead of trusting it as markup', async () => {
    const out = await translatePage(PAGE, 'en', 'es', fake({ translate: async () => '<img src=x onerror=alert(1)>&amp;' }).t);
    expect(out).not.toContain('<img src=x');
    expect(doc(out).querySelector('.L-en img')).toBeNull();
    expect(doc(out).querySelector('.L-en')!.textContent).toContain('<img src=x onerror=alert(1)>&amp;');
  });

  it('keeps the original words of a string the translator fails on, and fails when it fails on all', async () => {
    let n = 0;
    const flaky = fake({ translate: async (s) => (n++ === 0 ? Promise.reject(new Error('x')) : `[es] ${s}`) }).t;
    const out = await translatePage(PAGE, 'en', 'es', flaky);
    expect(doc(out).querySelector('.L-en')!.textContent).toContain('[es]');
    await expect(translatePage(PAGE, 'en', 'es', fake({ translate: async () => Promise.reject(new Error('x')) }).t)).rejects.toThrow();
  });

  it('can be stopped, and reports its progress', async () => {
    const seen: number[] = [];
    await translatePage(PAGE, 'en', 'es', fake().t, { onProgress: (f) => seen.push(f) });
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    let calls = 0;
    await expect(translatePage(PAGE, 'en', 'es', fake().t, { cancelled: () => ++calls > 3 })).rejects.toBeInstanceOf(TranslationCancelled);
  });

  it('asks nothing of the network', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    try {
      await translatePage(PAGE, 'en', 'es', fake().t);
      expect(f).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses a page that has no copy in that language', async () => {
    await expect(translatePage('<html><body>x</body></html>', 'en', 'es', fake().t)).rejects.toThrow();
  });
});
