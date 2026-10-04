import { describe, expect, it } from 'vitest';
import { reorderWithinCategory } from './reorder';

const p = (id: string, category: string, order: number) => ({ id, category, order });
// gallery order: a1 b1 a2 c1 a3 b2
const all = [p('a1', 'A', 0), p('b1', 'B', 1), p('a2', 'A', 2), p('c1', 'C', 3), p('a3', 'A', 4), p('b2', 'B', 5)];

describe('reorderWithinCategory', () => {
  it('moves one photo among its category mates; the other categories keep their places', () => {
    expect(reorderWithinCategory(all, 'A', 0, 2)).toEqual(['a2', 'b1', 'a3', 'c1', 'a1', 'b2']);
    expect(reorderWithinCategory(all, 'A', 2, 0)).toEqual(['a3', 'b1', 'a1', 'c1', 'a2', 'b2']);
    expect(reorderWithinCategory(all, 'B', 1, 0)).toEqual(['a1', 'b2', 'a2', 'c1', 'a3', 'b1']);
  });
  it('one place: a neighbour swap', () => {
    expect(reorderWithinCategory(all, 'A', 0, 1)).toEqual(['a2', 'b1', 'a1', 'c1', 'a3', 'b2']);
  });
  it('the same place, or a place out of range, changes nothing or clamps', () => {
    expect(reorderWithinCategory(all, 'A', 1, 1)).toEqual(all.map((x) => x.id));
    expect(reorderWithinCategory(all, 'A', 0, 99)).toEqual(['a2', 'b1', 'a3', 'c1', 'a1', 'b2']);
  });
  it('works from the stored `order`, not from the array order', () => {
    expect(reorderWithinCategory([...all].reverse(), 'A', 0, 1)).toEqual(['a2', 'b1', 'a1', 'c1', 'a3', 'b2']);
  });
  it('a category with one photo, or an unknown one, is left alone', () => {
    expect(reorderWithinCategory(all, 'C', 0, 1)).toEqual(all.map((x) => x.id));
    expect(reorderWithinCategory(all, 'Z', 0, 1)).toEqual(all.map((x) => x.id));
  });
});
