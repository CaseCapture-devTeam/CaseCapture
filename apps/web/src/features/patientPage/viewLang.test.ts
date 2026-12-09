import { describe, expect, it } from 'vitest';
import { parseViewHash, phoneLanguage, pickLanguage, withLanguage } from './viewLang';
import { renderPatientPage } from './template';
import type { PageContent } from './content';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

describe('the address of a patient page: key, then the language it was sent in', () => {
  it('reads the key alone, with or without the #', () => {
    expect(parseViewHash(`#${KEY}`)).toEqual({ key: KEY, lang: null });
    expect(parseViewHash(KEY)).toEqual({ key: KEY, lang: null });
  });

  it('reads the language after the key', () => {
    expect(parseViewHash(`#${KEY}&l=ar`)).toEqual({ key: KEY, lang: 'ar' });
    expect(parseViewHash(`#${KEY}&l=en`)).toEqual({ key: KEY, lang: 'en' });
    expect(parseViewHash(`#${KEY}&x=1&l=ar`)).toEqual({ key: KEY, lang: 'ar' });
    expect(parseViewHash(`#${KEY}&l=AR`)).toEqual({ key: KEY, lang: 'ar' });
  });

  it('treats anything else as no language and never as part of the key', () => {
    for (const junk of ['&l=fr', '&l=', '&l', '&=ar', '&ll=ar', '&l=ar-EG', '&&&', '&l=ar%00']) {
      const r = parseViewHash(`#${KEY}${junk}`);
      expect(r.key).toBe(KEY);
      expect(r.lang).toBeNull();
    }
    expect(parseViewHash('')).toEqual({ key: '', lang: null });
    expect(parseViewHash('#')).toEqual({ key: '', lang: null });
    expect(parseViewHash('#&l=ar')).toEqual({ key: '', lang: 'ar' });
  });
});

describe('the language of the phone', () => {
  it('is Arabic for any Arabic setting and English for everything else', () => {
    for (const l of ['ar', 'ar-EG', 'ar_SA', 'AR-ae']) expect(phoneLanguage(l)).toBe('ar');
    for (const l of ['en', 'en-US', 'fr-FR', 'es', 'zh-CN', '', 'arx', 'ara']) expect(phoneLanguage(l)).toBe('en');
    expect(phoneLanguage(['ar-SA', 'en'])).toBe('ar');
    expect(phoneLanguage(['en', 'ar'])).toBe('en');
    expect(phoneLanguage([])).toBe('en');
    expect(phoneLanguage(null)).toBe('en');
  });
});

describe('which language the page opens in', () => {
  it('opens as it was sent; a link that says nothing opens as the phone speaks', () => {
    expect(pickLanguage('ar', 'en')).toBe('ar');
    expect(pickLanguage('en', 'ar')).toBe('en');
    expect(pickLanguage(null, 'ar')).toBe('ar');
    expect(pickLanguage(null, 'en')).toBe('en');
  });
});

describe('moving the checked language of a page', () => {
  const RADIOS =
    '<input class="sr lg" type="radio" name="lg" id="lg-en" value="en" autocomplete="off" aria-describedby="lg-d" checked>' +
    '<input class="sr lg" type="radio" name="lg" id="lg-ar" value="ar" autocomplete="off" aria-describedby="lg-d">';
  const checkedIds = (html: string) => [...html.matchAll(/<input\b[^>]*\bid="(lg-(?:en|ar))"[^>]*>/g)].filter((m) => /\schecked\b/.test(m[0])).map((m) => m[1]);

  it('leaves a page that is already in that language exactly as it is', () => {
    expect(withLanguage(RADIOS, 'en')).toBe(RADIOS);
  });

  it('moves the mark to Arabic and takes it off English', () => {
    const out = withLanguage(RADIOS, 'ar');
    expect(checkedIds(out)).toEqual(['lg-ar']);
    expect(out).toContain('id="lg-ar" value="ar" autocomplete="off" aria-describedby="lg-d" checked>');
    expect(out).toContain('id="lg-en" value="en" autocomplete="off" aria-describedby="lg-d">');
  });

  it('can go back and forth and always has exactly one language checked', () => {
    const back = withLanguage(withLanguage(withLanguage(RADIOS, 'ar'), 'en'), 'ar');
    expect(checkedIds(back)).toEqual(['lg-ar']);
    expect(checkedIds(withLanguage(withLanguage(RADIOS, 'ar'), 'en'))).toEqual(['lg-en']);
  });

  it('copes with a mark written as checked="" or at another place, and with a self-closing tag', () => {
    expect(checkedIds(withLanguage('<input id="lg-en" checked="" type="radio"><input type="radio" id="lg-ar"/>', 'ar'))).toEqual(['lg-ar']);
  });

  it('changes nothing else, and a page without the radios comes back as it was', () => {
    const html = `<html><body><p id="lg-en">hello</p>${RADIOS}<div class="L L-en" checked>x</div></body></html>`;
    const out = withLanguage(html, 'ar');
    expect(out.replace(/ checked>/g, '>')).toBe(html.replace(/ checked>/g, '>'));
    expect(out).toContain('<div class="L L-en" checked>');
    const bare = '<html><body><h1>no radios</h1></body></html>';
    expect(withLanguage(bare, 'ar')).toBe(bare);
  });

  it('works on the real page: Arabic is checked, English is not, and nothing else moved', () => {
    const c: PageContent = {
      v: 1,
      lang: 'en',
      clinic: { name: 'Noor Dental', doctor: 'Dr Sara', logo: null },
      firstName: null,
      photos: [],
      found: [{ key: 'f:x', text: 'A cavity', source: 'plain', auto: 'A cavity' }],
      stages: [],
      progress: { done: 0, total: 0, percent: 0 },
      nextVisit: null,
      whatsapp: null,
      madeWith: false,
    } as unknown as PageContent;
    const html = renderPatientPage({ en: c, ar: { ...c, lang: 'ar' } }, {}, { origin: '' });
    expect(checkedIds(html)).toEqual(['lg-en']);
    const out = withLanguage(html, 'ar');
    expect(checkedIds(out)).toEqual(['lg-ar']);
    expect(out.length).toBe(html.length);
    expect(withLanguage(out, 'en')).toBe(html);
  });
});
