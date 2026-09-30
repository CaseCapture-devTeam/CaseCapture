import { describe, expect, it } from 'vitest';
import { coverPreview } from './coverStrip';

const cats = [
  { id: 'extraoral', kind: 'face' },
  { id: 'intraoral', kind: 'intra' },
  { id: 'opg', kind: 'opg' },
];
const pic = (id: string, category: string, order: number, cover = false) => ({ id, category, order, cover });

describe('coverPreview', () => {
  it('shows the ticked photos in gallery order', () => {
    const r = coverPreview([pic('b', 'intraoral', 2, true), pic('a', 'extraoral', 1, true), pic('c', 'opg', 3)], cats);
    expect(r.chosen.map((p) => p.id)).toEqual(['a', 'b']);
    expect(r.auto).toEqual([]);
  });

  it('caps the strip at five and reports how many did not fit', () => {
    const many = Array.from({ length: 7 }, (_, i) => pic(`p${i}`, 'intraoral', i, true));
    const r = coverPreview(many, cats);
    expect(r.chosen).toHaveLength(5);
    expect(r.over).toBe(2);
  });

  it('guesses like the export when nothing is ticked: face photos, then a few intraoral ones', () => {
    const r = coverPreview(
      [pic('x', 'opg', 0), pic('f1', 'extraoral', 1), ...[2, 3, 4, 5, 6].map((i) => pic(`i${i}`, 'intraoral', i))],
      cats,
    );
    expect(r.chosen).toEqual([]);
    expect(r.auto.map((p) => p.id)).toEqual(['f1', 'i2', 'i3', 'i4']);
  });

  it('ignores photos moved to "unused" and returns nothing for an empty case', () => {
    expect(coverPreview([pic('u', 'unused', 0, true)], cats).chosen).toEqual([]);
    expect(coverPreview([], cats)).toEqual({ chosen: [], auto: [], over: 0 });
  });
});
