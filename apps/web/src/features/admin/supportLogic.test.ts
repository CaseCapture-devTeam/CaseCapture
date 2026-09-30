// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CANNED_REPLIES, fillCanned, filterQuery, guessLang, insertCanned, isInboxFilter, mergeRefresh, shouldBeep, titleWithBadge } from './supportLogic';

describe('inbox filters', () => {
  it('maps each tab to the server query', () => {
    expect(filterQuery('all')).toEqual({});
    expect(filterQuery('unread')).toEqual({ status: 'open', unread: 1 });
    expect(filterQuery('needs')).toEqual({ needsHuman: 1 });
    expect(filterQuery('resolved')).toEqual({ status: 'resolved' });
    expect(isInboxFilter('needs')).toBe(true);
    expect(isInboxFilter('nope')).toBe(false);
  });
  it('a background refresh keeps conversations loaded beyond the first page', () => {
    const row = (id: string) => ({ id });
    expect(mergeRefresh([row('a'), row('b')], [row('b'), row('a'), row('c')]).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(mergeRefresh([row('a'), row('b'), row('c'), row('d')], [row('c'), row('a')]).map((x) => x.id)).toEqual(['c', 'a', 'd']); // b was on the first page and is gone from it: it is dropped, not left with stale counts
    expect(mergeRefresh([], [row('a')]).map((x) => x.id)).toEqual(['a']);
  });
});

describe('canned replies', () => {
  it('there are eight, each in both languages with the same placeholders', () => {
    expect(CANNED_REPLIES).toHaveLength(8);
    for (const c of CANNED_REPLIES) {
      expect(c.en.length).toBeGreaterThan(20);
      expect(c.ar.length).toBeGreaterThan(20);
      expect(c.en.includes('{name}')).toBe(c.ar.includes('{name}'));
    }
    expect(new Set(CANNED_REPLIES.map((c) => c.id)).size).toBe(8);
  });
  it('never invite patient names or photos', () => {
    for (const c of CANNED_REPLIES) expect(c.en.toLowerCase()).not.toMatch(/(?<!don't )(send|share|upload) (me )?(the |your )?(patient|photo)/);
  });
  it('fills in the first name, or drops the greeting when there is none', () => {
    const thanks = CANNED_REPLIES.find((c) => c.id === 'thanks')!;
    expect(fillCanned(thanks, 'en', 'Dr. Mona Hassan')).toBe('Hi Dr. Mona, thanks for reaching out to CaseCapture support. How can I help?');
    expect(fillCanned(thanks, 'ar', 'منى حسن')).toContain('د. منى');
    expect(fillCanned(thanks, 'en', '')).toBe('Hi, thanks for reaching out to CaseCapture support. How can I help?');
    const still = CANNED_REPLIES.find((c) => c.id === 'still_looking')!;
    expect(fillCanned(still, 'en', '')).not.toContain('{name}');
  });
  it('inserts into an empty box or on a new paragraph', () => {
    expect(insertCanned('', 'Hello')).toBe('Hello');
    expect(insertCanned('   ', 'Hello')).toBe('Hello');
    expect(insertCanned('Already typed  ', 'Hello')).toBe('Already typed\n\nHello');
  });
  it('guesses the language from the dentist’s own words', () => {
    expect(guessLang(['مرحبا، لا أستطيع التصدير'])).toBe('ar');
    expect(guessLang(['Hello, my export fails'])).toBe('en');
    expect(guessLang(['export مشكلة في التصدير الآن'])).toBe('ar');
    expect(guessLang([])).toBe('en');
  });
});

describe('tab title and sound', () => {
  it('puts the count in front, capped at 99+', () => {
    expect(titleWithBadge('Console', 0)).toBe('Console');
    expect(titleWithBadge('Console', 3)).toBe('(3) Console');
    expect(titleWithBadge('Console', 250)).toBe('(99+) Console');
  });
  it('beeps only when the count went up, the sound is on and the person has touched the page', () => {
    const on = { soundOn: true, gestured: true };
    expect(shouldBeep(1, 2, on)).toBe(true);
    expect(shouldBeep(2, 2, on)).toBe(false);
    expect(shouldBeep(3, 1, on)).toBe(false);
    expect(shouldBeep(null, 4, on)).toBe(false); // first look: no beep for what was already waiting
    expect(shouldBeep(1, 2, { soundOn: false, gestured: true })).toBe(false);
    expect(shouldBeep(1, 2, { soundOn: true, gestured: false })).toBe(false);
  });
});
