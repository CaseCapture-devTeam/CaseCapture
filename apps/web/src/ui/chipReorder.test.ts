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

describe('indexFromPoint with the dragged chip (self)', () => {
  // Narrow screen: every chip fills a whole row, so the rows stack: 30px tall, 10px apart, all starting at x = 0.
  const stacked = (n: number) => Array.from({ length: n }, (_, i) => box(0, i * 40, 200));
  // The pointer moves straight down at a constant x, as a finger does.
  const down = (rects: Box[], self: Box, x: number, rtl: boolean) => {
    const seen = new Set<number>();
    for (let y = -20; y <= 200; y += 2) seen.add(indexFromPoint(rects, x, y, rtl, self));
    return [...seen].sort((p, q) => p - q);
  };

  it.each([false, true])('stacked rows: a constant x reaches every slot (rtl = %s)', (rtl) => {
    // A is lifted from the top, B and C are the other chips: A, B, C -> slots 0, 1, 2.
    const [a, b, c] = stacked(3);
    expect(down([b!, c!], a!, 100, rtl)).toEqual([0, 1, 2]);
    // A is lifted from the middle (its placeholder sits between B and C): same slots.
    expect(down([a!, c!], b!, 100, rtl)).toEqual([0, 1, 2]);
    // A is lifted from the bottom.
    expect(down([a!, b!], c!, 100, rtl)).toEqual([0, 1, 2]);
  });

  it.each([false, true])('stacked rows: the vertical middle of the nearest row decides (rtl = %s)', (rtl) => {
    const [a, b, c] = stacked(3);
    const others = [b!, c!]; // rows: B 40-70 (middle 55), C 80-110 (middle 95)
    expect(indexFromPoint(others, 100, 5, rtl, a)).toBe(0); // above B
    expect(indexFromPoint(others, 100, 54, rtl, a)).toBe(0);
    expect(indexFromPoint(others, 100, 56, rtl, a)).toBe(1);
    expect(indexFromPoint(others, 100, 94, rtl, a)).toBe(1);
    expect(indexFromPoint(others, 100, 96, rtl, a)).toBe(2);
    // x does not matter at all in a stack
    expect(indexFromPoint(others, -500, 96, rtl, a)).toBe(2);
    expect(indexFromPoint(others, 900, 54, rtl, a)).toBe(0);
  });

  it('same row: pressing the dragged chip in its lower half and not moving is not a move', () => {
    const a = box(0, 0);
    const b = box(60, 0);
    // A grabbed low at x = 10, y = 28 (lower half of a 30px row); B is the only other chip, a single-chip row.
    expect(indexFromPoint([b], 10, 28, false, a)).toBe(0);
    expect(indexFromPoint([b], 10, 29.9, false, a)).toBe(0);
    // Moving right past B's centre (85) puts A after B.
    expect(indexFromPoint([b], 100, 28, false, a)).toBe(1);
    expect(indexFromPoint([b], 86, 5, false, a)).toBe(1);
    // RTL mirrors it: B sits to the left of A there.
    const aR = box(60, 0);
    const bR = box(0, 0);
    expect(indexFromPoint([bR], 70, 28, true, aR)).toBe(0);
    expect(indexFromPoint([bR], 20, 28, true, aR)).toBe(1);
  });

  it('a multi-chip row keeps the x rule', () => {
    const [a, b, c] = [box(0, 0), box(60, 0), box(120, 0)];
    expect(indexFromPoint([b, c], 10, 28, false, a)).toBe(0);
    expect(indexFromPoint([b, c], 100, 28, false, a)).toBe(1);
    expect(indexFromPoint([b, c], 300, 5, false, a)).toBe(2);
  });

  it('a one-chip row apart from the dragged chip is decided by y, the row it sits in by x', () => {
    // Row one: A (lifted), B. Row two: C alone.
    const a = box(0, 0);
    const b = box(60, 0);
    const c = box(0, 40);
    expect(indexFromPoint([b, c], 10, 28, false, a)).toBe(0); // on A: no move
    expect(indexFromPoint([b, c], 10, 45, false, a)).toBe(1); // upper half of C: before C
    expect(indexFromPoint([b, c], 300, 58, false, a)).toBe(2); // lower half of C, any x: after C
  });

  it('below the last row the chip goes last', () => {
    const [a, b, c] = stacked(3);
    expect(indexFromPoint([b!, c!], 10, 500, false, a!)).toBe(2);
    // a last row of several chips: the x rule alone would put it at the start of that row
    const row = [box(0, 0), box(60, 0), box(120, 0), box(0, 40), box(60, 40)];
    expect(indexFromPoint(row, 10, 500, false, box(0, 80))).toBe(5);
    expect(indexFromPoint(row, 10, 71, false, box(0, 80))).toBe(5); // just under the last row's bottom (70)
    expect(indexFromPoint(row, 10, 70, false, box(0, 80))).toBe(3); // still on that row: x rule
  });

  it('without self nothing changes, including a stack and a pointer below the last row', () => {
    const [b, c] = [box(0, 40, 200), box(0, 80, 200)];
    // The old rule: nearest row, then x against the chip centre.
    expect(indexFromPoint([b, c], 10, 45, false)).toBe(0);
    expect(indexFromPoint([b, c], 150, 45, false)).toBe(1);
    expect(indexFromPoint([b, c], 10, 500, false)).toBe(1);
    expect(indexFromPoint([b, c], 150, 500, false)).toBe(2);
    expect(indexFromPoint([b, c], 10, 500, false, undefined)).toBe(1);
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
