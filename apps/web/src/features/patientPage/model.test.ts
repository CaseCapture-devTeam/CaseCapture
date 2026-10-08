import { describe, expect, it } from 'vitest';
import { parsePatientPage, patientPageUrl } from './model';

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

describe('patientPageUrl', () => {
  it('is the app address, /p/<id>, and the key after the #', () => {
    expect(patientPageUrl('https://app.test', 'AAAAAAAAAAAAAAAA', KEY)).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}`);
    expect(patientPageUrl('https://app.test///', 'AAAAAAAAAAAAAAAA', KEY)).toBe(`https://app.test/p/AAAAAAAAAAAAAAAA#${KEY}`);
  });
});
