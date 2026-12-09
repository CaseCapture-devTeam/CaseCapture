import { describe, expect, it } from 'vitest';
import { isLive, parsePatientLink, parsePatientPage, patientPageUrl, saysOf } from './model';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const good = () => ({ id: 'AAAAAAAAAAAAAAAA', key: KEY, lang: 'en', photoIds: ['p1', 'p2'], showName: true, say: { 'f:x': 'My words' }, createdAt: 5, updatedAt: 9, hash: 'abc' });

describe('parsePatientPage', () => {
  it('keeps a good page exactly', () => {
    expect(parsePatientPage(good())).toEqual(good());
  });

  it('is no page without a well-formed id and key (so it can never become a link to another page)', () => {
    for (const bad of [null, 'x', 5, [], {}, { ...good(), id: 'short' }, { ...good(), id: 'AAAAAAAAAAAAAAA!' }, { ...good(), key: 'x'.repeat(43) + '!' }, { ...good(), key: KEY.slice(1) }, { ...good(), key: undefined }, { ...good(), key: 'B'.repeat(43) }]) {
      expect(parsePatientPage(bad)).toBeUndefined();
    }
  });

  it('repairs the rest: language, name switch, photo list, wording, times', () => {
    const page = parsePatientPage({ ...good(), lang: 'fr', showName: 'yes', photoIds: ['a', 'a', 5, '', 'b'], say: { 'f:y': '  spaced   out ', 'f:z': '', 'f:n': 7, '': 'no key' }, createdAt: 'x', updatedAt: -1, hash: 9 });
    expect(page).toEqual({ id: 'AAAAAAAAAAAAAAAA', key: KEY, lang: 'ar', showName: false, photoIds: ['a', 'b'], say: { 'f:y': 'spaced out' }, createdAt: 0, updatedAt: 0, hash: '' });
  });

  it('cuts a very long wording and a very long list', () => {
    const say = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`f:${i}`, 'x'.repeat(900)]));
    const page = parsePatientPage({ ...good(), say, photoIds: Array.from({ length: 100 }, (_, i) => `p${i}`) })!;
    expect(Object.keys(page.say)).toHaveLength(400);
    expect(Object.values(page.say).every((v) => v.length === 400)).toBe(true);
    expect(page.photoIds).toHaveLength(40);
  });
});

describe('parsePatientPage: the teeth chart switch', () => {
  it('keeps only an explicit "off", and a page without it stays exactly as it was', () => {
    expect(parsePatientPage({ ...good(), teeth: false })).toEqual({ ...good(), teeth: false });
    for (const v of [true, 'false', 0, null, undefined]) expect('teeth' in parsePatientPage({ ...good(), teeth: v })!).toBe(false);
  });
});

describe('parsePatientPage: the specialists switch', () => {
  it('keeps only an explicit "on", and a page without it (every older page) stays exactly as it was: off', () => {
    expect(parsePatientPage({ ...good(), specialists: true })).toEqual({ ...good(), specialists: true });
    for (const v of [false, 'true', 1, null, undefined]) expect('specialists' in parsePatientPage({ ...good(), specialists: v })!).toBe(false);
  });
});

describe('parsePatientPage: the treatment team switch', () => {
  it('keeps only an explicit "on", and a page without it (every older page) stays exactly as it was: off', () => {
    expect(parsePatientPage({ ...good(), team: true })).toEqual({ ...good(), team: true });
    for (const v of [false, 'true', 1, null, undefined]) expect('team' in parsePatientPage({ ...good(), team: v })!).toBe(false);
    expect(parsePatientPage({ ...good(), specialists: true, team: true })).toMatchObject({ specialists: true, team: true });
  });
});

describe('the wording of each language', () => {
  it('a page made before the language switch keeps its one wording, and it belongs to the language the page was written in', () => {
    const arabic = parsePatientPage({ ...good(), lang: 'ar', say: { 'f:x': 'كلماتي' } })!;
    expect('sayBy' in arabic).toBe(false);
    expect(saysOf(arabic)).toEqual({ en: {}, ar: { 'f:x': 'كلماتي' } });
    const english = parsePatientPage(good())!;
    expect(saysOf(english)).toEqual({ en: { 'f:x': 'My words' }, ar: {} });
    // a record with no language at all was Arabic, the old default
    const none = parsePatientPage({ ...good(), lang: undefined })!;
    expect(none.lang).toBe('ar');
    expect(saysOf(none)).toEqual({ en: {}, ar: { 'f:x': 'My words' } });
  });

  it('keeps the wording per language when the page has it, and reads it before the old flat wording', () => {
    const raw = { ...good(), say: { 'f:x': 'My words' }, sayBy: { en: { 'f:x': 'My words' }, ar: { 'f:x': 'كلماتي' } } };
    const page = parsePatientPage(raw)!;
    expect(page).toEqual(raw);
    expect(saysOf(page)).toEqual({ en: { 'f:x': 'My words' }, ar: { 'f:x': 'كلماتي' } });
    // an empty record is still "the new shape": nothing is reworded, and the flat wording is not read into a language
    const empty = parsePatientPage({ ...good(), lang: 'en', say: { 'f:x': 'old' }, sayBy: {} })!;
    expect(saysOf(empty)).toEqual({ en: {}, ar: {} });
  });

  it('repairs each language on its own: tidy text, no empty edit, nothing that is not a string', () => {
    const page = parsePatientPage({ ...good(), sayBy: { en: { 'f:y': '  spaced   out ', 'f:z': '', 'f:n': 7, '': 'no key' }, ar: 'nope' } })!;
    expect(page.sayBy).toEqual({ en: { 'f:y': 'spaced out' }, ar: {} });
    for (const bad of [null, 'x', 5, []]) expect('sayBy' in parsePatientPage({ ...good(), sayBy: bad })!).toBe(false);
  });

  it('keeps at most 400 lines of 400 characters in EACH language', () => {
    const lots = () => Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`f:${i}`, 'x'.repeat(900)]));
    const page = parsePatientPage({ ...good(), sayBy: { en: lots(), ar: lots() } })!;
    for (const lang of ['en', 'ar'] as const) {
      expect(Object.keys(page.sayBy![lang]!)).toHaveLength(400);
      expect(Object.values(page.sayBy![lang]!).every((v) => v.length === 400)).toBe(true);
    }
  });

  it('a page this app writes (lang en, say = the English edits, sayBy = both) comes back the same, and an older app still reads it as an English page', () => {
    const written = { ...good(), lang: 'en', say: { 'f:x': 'English edit' }, sayBy: { en: { 'f:x': 'English edit' }, ar: { 'f:x': 'تعديل' } } };
    const back = parsePatientPage(JSON.parse(JSON.stringify(written)))!;
    expect(back).toEqual(written);
    // what an older app keeps of it: it knows only lang and say
    const { sayBy: _unknown, ...older } = back;
    void _unknown;
    expect(older).toMatchObject({ lang: 'en', say: { 'f:x': 'English edit' } });
  });
});

describe('patientPageUrl', () => {
  it('is the app address, /p/<id>, and the key after the #', () => {
    expect(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY)).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}`);
    expect(patientPageUrl('https://app.test///', 'AAAAAAAAAAAAAAAA', KEY)).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}`);
  });

  it('with a language, the dentist\'s language follows the key inside the # part: the id, and so the link, never change', () => {
    expect(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY, 'en')).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}&l=en`);
    expect(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY, 'ar')).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}&l=ar`);
    // nothing but the fragment differs, so the server (which never sees the fragment) cannot tell the two apart
    expect(new URL(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY, 'ar')).search).toBe('');
    expect(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY, 'ar').split('#')[0]).toBe(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY).split('#')[0]);
  });

  it('a link with a language still reads as the same page when it is pasted back', () => {
    expect(parsePatientLink(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}&l=ar`)).toEqual({ id: 'AAAAAAAAAAAAAAAA', key: KEY });
    expect(parsePatientLink(`AAAAAAAAAAAAAAAA#${KEY}&l=en`)).toEqual({ id: 'AAAAAAAAAAAAAAAA', key: KEY });
    expect(parsePatientLink(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}`)).toEqual({ id: 'AAAAAAAAAAAAAAAA', key: KEY });
  });
});

describe('a page that is switched off (stoppedAt)', () => {
  it('is read back as it was written, and only a real time counts', () => {
    expect(parsePatientPage({ ...good(), stoppedAt: 1234 })).toEqual({ ...good(), stoppedAt: 1234 });
    for (const bad of [0, -5, 'x', null, Number.NaN, {}]) expect(parsePatientPage({ ...good(), stoppedAt: bad })).toEqual(good());
  });

  it('is not live while switched off, however young; a page that is on is live for 90 days from its last update', () => {
    const now = 20_000_000_000;
    const on = { updatedAt: now - 1000 };
    expect(isLive(on, now)).toBe(true);
    expect(isLive({ ...on, stoppedAt: now - 500 }, now)).toBe(false);
    expect(isLive({ updatedAt: now - 91 * 86_400_000 }, now)).toBe(false);
  });
});
