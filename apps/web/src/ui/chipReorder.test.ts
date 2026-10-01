import { describe, expect, it } from 'vitest';
import { autoScrollDelta, cancelsLongPress, indexFromPoint, keyboardTarget, moveItem, shouldStartDrag, type Box } from './chipReorder';

const box = (left: number, top: number, w = 50, h = 30): Box => ({ left, right: left + w, top, bottom: top + h });

describe('moveItem', () => {
  it('moves forward, backward and clamps', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, 99)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
  });
  it('does not mutate and ignores bad indexes', () => {
    const src = ['a', 'b'];
    expect(moveItem(src, 1, 1)).toEqual(['a', 'b']);
    expect(moveItem(src, 5, 0)).toEqual(['a', 'b']);
    expect(src).toEqual(['a', 'b']);
  });
});

describe('drag thresholds', () => {
  it('mouse starts after 4px, touch never via movement', () => {
    expect(shouldStartDrag('mouse', 2, 2)).toBe(false);
    expect(shouldStartDrag('mouse', 4, 0)).toBe(true);
    expect(shouldStartDrag('touch', 40, 40)).toBe(false);
  });
  it('a finger moving more than 8px cancels the long-press', () => {
    expect(cancelsLongPress(5, 5)).toBe(false);
    expect(cancelsLongPress(0, 9)).toBe(true);
  });
});

describe('indexFromPoint', () => {
  // Two rows of three chips: [0 1 2] / [3 4 5], each 50x30, 10px gaps.
  const rects = [0, 60, 120].map((x) => box(x, 0)).concat([0, 60, 120].map((x) => box(x, 40)));
  it('returns 0 for an empty list', () => expect(indexFromPoint([], 5, 5, false)).toBe(0));
  it('LTR: goes before the first sibling whose centre is ahead of the pointer', () => {
    expect(indexFromPoint(rects, 10, 10, false)).toBe(0);
    expect(indexFromPoint(rects, 100, 10, false)).toBe(2);
    expect(indexFromPoint(rects, 300, 10, false)).toBe(3); // after the last chip of row one
    expect(indexFromPoint(rects, 70, 50, false)).toBe(4);
  });
  it('picks the nearest row when the pointer is between or outside rows', () => {
    expect(indexFromPoint(rects, 10, 36, false)).toBe(3); // closer to row two
    expect(indexFromPoint(rects, 10, -50, false)).toBe(0);
    expect(indexFromPoint(rects, 300, 500, false)).toBe(6);
  });
  it('RTL: reading order runs right to left', () => {
    // DOM order 0,1,2 sits right to left: chip 0 is the rightmost.
    const rtl = [120, 60, 0].map((x) => box(x, 0));
    expect(indexFromPoint(rtl, 300, 10, true)).toBe(0);
    expect(indexFromPoint(rtl, 100, 10, true)).toBe(1);
    expect(indexFromPoint(rtl, -20, 10, true)).toBe(3);
  });
});

describe('autoScrollDelta / keyboardTarget', () => {
  it('scrolls only near the edges, faster the closer', () => {
    expect(autoScrollDelta(300, 0, 600)).toBe(0);
    expect(autoScrollDelta(0, 0, 600)).toBeLessThan(0);
    expect(autoScrollDelta(600, 0, 600)).toBeGreaterThan(0);
    expect(Math.abs(autoScrollDelta(5, 0, 600))).toBeGreaterThan(Math.abs(autoScrollDelta(40, 0, 600)));
  });
  it('stops at the ends', () => {
    expect(keyboardTarget(0, -1, 3)).toBeNull();
    expect(keyboardTarget(2, 1, 3)).toBeNull();
    expect(keyboardTarget(1, 1, 3)).toBe(2);
  });
});
