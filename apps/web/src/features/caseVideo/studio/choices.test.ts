import { describe, expect, it } from 'vitest';
import { DEFAULT_CHOICES, choicesOf, clearEdits, editCount, sameChoices, setCover, setFlag, setPhotoOrder, setText, setWipe, studioOf } from './choices';

describe('the studio choices and the small steps that change them', () => {
  it('start from the defaults: a story, the clean look, short, calm music, the CaseCapture line on, nothing changed', () => {
    expect(choicesOf(undefined)).toEqual(DEFAULT_CHOICES);
    expect(choicesOf('garbage')).toEqual(DEFAULT_CHOICES);
    expect(DEFAULT_CHOICES).toMatchObject({ format: 'story', style: 'clean', length: 'short', mood: 'calm', brandLine: true, edits: {} });
  });

  it('read what the case remembers, and keep a good value whole', () => {
    const remembered = { at: 9, format: 'wide', style: 'warm', length: 'full', mood: 'none', brandLine: false, edits: { off: ['a'], text: { t: 'Hello' } } };
    expect(choicesOf(remembered)).toEqual({ format: 'wide', style: 'warm', length: 'full', mood: 'none', brandLine: false, characters: false, edits: { off: ['a'], text: { t: 'Hello' } } });
  });

  it('remembers the animated characters switch (off by default, kept only when on), and a new look by name', () => {
    expect(DEFAULT_CHOICES.characters).toBe(false);
    expect(choicesOf({ at: 1, characters: true, style: 'journey' })).toMatchObject({ characters: true, style: 'journey' });
    expect(studioOf({ ...DEFAULT_CHOICES, characters: true, style: 'documentary' }, 5)).toMatchObject({ characters: true, style: 'documentary' });
    expect(studioOf(DEFAULT_CHOICES, 5)).not.toHaveProperty('characters');
    expect(choicesOf({ at: 1, style: 'neon', characters: 'yes' })).toMatchObject({ style: 'clean', characters: false });
    // a part that cannot be read falls back on its own
    expect(choicesOf({ at: 9, style: 'neon', mood: 'calm' })).toEqual({ ...DEFAULT_CHOICES, mood: 'calm' });
  });

  it('write back only what is set, with the time, and drop empty parts of the edits', () => {
    const s = studioOf({ ...DEFAULT_CHOICES, style: 'bold', edits: { off: [], on: ['x'], text: {}, photoOrder: {}, wipe: {} } }, 123);
    expect(s).toEqual({ at: 123, format: 'story', style: 'bold', length: 'short', mood: 'calm', brandLine: true, edits: { on: ['x'] } });
    expect(studioOf(DEFAULT_CHOICES, 5).edits).toBeUndefined();
    expect(studioOf({ ...DEFAULT_CHOICES, edits: { cover: null } }, 5).edits).toEqual({ cover: null });
  });

  it('knows when nothing changed (so opening the studio never saves anything)', () => {
    expect(sameChoices(DEFAULT_CHOICES, choicesOf(undefined))).toBe(true);
    expect(sameChoices(DEFAULT_CHOICES, { ...DEFAULT_CHOICES, edits: { off: [] } })).toBe(true);
    expect(sameChoices(DEFAULT_CHOICES, { ...DEFAULT_CHOICES, brandLine: false })).toBe(false);
    expect(sameChoices(DEFAULT_CHOICES, { ...DEFAULT_CHOICES, edits: setFlag({}, 'a', false) })).toBe(false);
  });

  it('an id is never switched off and on at once: the last choice wins', () => {
    let e = setFlag({}, 'scene', false);
    expect(e).toEqual({ off: ['scene'], on: [] });
    e = setFlag(e, 'scene', true);
    expect(e).toEqual({ off: [], on: ['scene'] });
    e = setFlag(setFlag(e, 'scene', false), 'scene', false);
    expect(e.off).toEqual(['scene']);
    expect(e.on).toEqual([]);
  });

  it('rewrites a line, and puts the original back with null', () => {
    const e = setText({}, 'l1', 'My words');
    expect(e.text).toEqual({ l1: 'My words' });
    expect(setText(e, 'l1', null).text).toEqual({});
  });

  it('keeps the order of the pictures of each scene or row, the cover, and the two sides of the reveal', () => {
    let e = setPhotoOrder({}, 's1', ['b', 'a']);
    e = setPhotoOrder(e, 's2', ['c']);
    expect(e.photoOrder).toEqual({ s1: ['b', 'a'], s2: ['c'] });
    expect(setCover(e, 'ph1').cover).toBe('ph1');
    expect(setCover(e, null).cover).toBeNull();
    const w = setWipe(setWipe({}, 'before', 'p1'), 'after', 'p2');
    expect(w.wipe).toEqual({ before: 'p1', after: 'p2' });
  });

  it('counts what was changed and "start again" clears the lines and pictures only', () => {
    const e = setWipe(setCover(setPhotoOrder(setText(setFlag({}, 'a', false), 'l', 'x'), 's', ['p']), 'c'), 'before', 'b');
    expect(editCount(e)).toBe(5);
    expect(editCount(clearEdits())).toBe(0);
    expect(editCount({})).toBe(0);
  });
});
