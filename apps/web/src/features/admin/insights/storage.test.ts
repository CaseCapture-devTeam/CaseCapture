import { afterEach, describe, expect, it, vi } from 'vitest';
import { FOLD_IDS, JOURNEY_VIEWS, readList, toggleView, writeList } from './storage';

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('saved choices', () => {
  it('reads a saved list, keeping only known values', () => {
    window.localStorage.setItem('k', JSON.stringify(['river', 'bogus', 7, 'steps']));
    expect(readList('k', JOURNEY_VIEWS, ['steps'])).toEqual(['river', 'steps']);
  });
  it('falls back when nothing is saved, the JSON is broken or it is not a list', () => {
    expect(readList('none', FOLD_IDS, ['money'])).toEqual(['money']);
    window.localStorage.setItem('k', '{oops');
    expect(readList('k', FOLD_IDS, ['money'])).toEqual(['money']);
    window.localStorage.setItem('k', '{"a":1}');
    expect(readList('k', FOLD_IDS, ['money'])).toEqual(['money']);
  });
  it('an empty saved list is a real choice (every card closed)', () => {
    window.localStorage.setItem('k', '[]');
    expect(readList('k', FOLD_IDS, ['money'])).toEqual([]);
  });
  it('survives blocked storage on both sides', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readList('k', FOLD_IDS, ['money'])).toEqual(['money']);
    expect(() => writeList('k', ['money'])).not.toThrow();
  });
});

describe('turning a journey drawing on or off', () => {
  it('adds a drawing in the fixed order', () => {
    expect(toggleView(['river'], 'steps')).toEqual(['steps', 'river']);
    expect(toggleView(['steps'], 'hundred')).toEqual(['steps', 'hundred']);
  });
  it('removes one when others stay', () => {
    expect(toggleView(['steps', 'river'], 'steps')).toEqual(['river']);
  });
  it('ignores turning the last one off', () => {
    expect(toggleView(['river'], 'river')).toEqual(['river']);
  });
});
