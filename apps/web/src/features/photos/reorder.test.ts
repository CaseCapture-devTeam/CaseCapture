import { describe, expect, it } from 'vitest';
import { moveToCategory, reorderWithinCategory } from './reorder';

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

describe('moveToCategory', () => {
  it('puts the photo at the asked place among the photos of the other category', () => {
    const first = moveToCategory(all, 'c1', 'B', 0);
    expect(first).toEqual(['a1', 'c1', 'b1', 'a2', 'a3', 'b2']);
    const middle = moveToCategory(all, 'c1', 'B', 1);
    expect(middle.filter((id) => ['b1', 'c1', 'b2'].includes(id))).toEqual(['b1', 'c1', 'b2']);
    const last = moveToCategory(all, 'c1', 'B', 2);
    expect(last).toEqual(['a1', 'b1', 'a2', 'a3', 'b2', 'c1']);
  });
  it('keeps every other photo in its relative order, and the moved one where it stood when that already fits (nobody else shifts)', () => {
    expect(moveToCategory(all, 'c1', 'B', 1)).toEqual(['a1', 'b1', 'a2', 'c1', 'a3', 'b2']);
    // a1 stands first and is moved among C's only photo: it can stay first
    expect(moveToCategory(all, 'a1', 'C', 0)).toEqual(['a1', 'b1', 'a2', 'c1', 'a3', 'b2']);
  });
  it('an empty category, or a place past the end, goes last among its (no) members without shifting anything else', () => {
    expect(moveToCategory(all, 'a2', 'D', 0)).toEqual(['a1', 'b1', 'a2', 'c1', 'a3', 'b2']);
    expect(moveToCategory(all, 'a1', 'B', 99)).toEqual(['b1', 'a2', 'c1', 'a3', 'b2', 'a1']);
    expect(moveToCategory(all, 'a1', 'B', -5).slice(0, 2)).toEqual(['a1', 'b1']);
  });
  it('works from the stored `order`, and an unknown photo changes nothing', () => {
    expect(moveToCategory([...all].reverse(), 'c1', 'B', 0)).toEqual(['a1', 'c1', 'b1', 'a2', 'a3', 'b2']);
    expect(moveToCategory(all, 'zz', 'B', 0)).toEqual(all.map((x) => x.id));
  });
  it('the category of the moved photo is not looked at: only the other photos decide the neighbours', () => {
    const ids = moveToCategory(all, 'b1', 'A', 3);
    expect(ids.filter((id) => id.startsWith('a') || id === 'b1')).toEqual(['a1', 'a2', 'a3', 'b1']);
  });
});
