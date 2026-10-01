import { describe, expect, it } from 'vitest';
import { pruneSelection } from './selection';

describe('pruneSelection', () => {
  it('drops ids that are no longer on screen and keeps the rest', () => {
    const next = pruneSelection(new Set(['a', 'b', 'c']), ['a', 'c', 'z']);
    expect([...next].sort()).toEqual(['a', 'c']);
  });

  it('returns the very same Set when nothing changed (no needless re-render)', () => {
    const sel = new Set(['a']);
    expect(pruneSelection(sel, ['a', 'b'])).toBe(sel);
    const empty = new Set<string>();
    expect(pruneSelection(empty, [])).toBe(empty);
  });

  it('clears everything when the list is empty (e.g. after Empty trash)', () => {
    expect(pruneSelection(new Set(['a', 'b']), []).size).toBe(0);
  });
});
