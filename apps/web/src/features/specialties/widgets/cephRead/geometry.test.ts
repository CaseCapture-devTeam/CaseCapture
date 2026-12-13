// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  HANDLES,
  clampRect,
  handlePoint,
  initialRect,
  minSide,
  moveRect,
  nudgeRect,
  nudgeStep,
  padRect,
  pictureScale,
  resizeRect,
  roundRect,
  toPercent,
  toPicturePoint,
  toScreenRect,
} from './geometry';

const SIZE = { w: 1000, h: 600 };
const R = { x: 200, y: 100, w: 400, h: 300 };

describe('minSide', () => {
  it('is about 6% of the smaller side, never below 16 or above the picture', () => {
    expect(minSide(SIZE)).toBe(36);
    expect(minSide({ w: 100, h: 100 })).toBe(16);
    expect(minSide({ w: 10, h: 10 })).toBe(10);
    expect(minSide({ w: 6000, h: 5000 })).toBe(80);
  });
});

describe('clampRect / moveRect', () => {
  it('keeps the frame inside the picture and above the minimum size', () => {
    expect(clampRect({ x: -50, y: -10, w: 400, h: 300 }, SIZE)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(clampRect({ x: 900, y: 500, w: 400, h: 300 }, SIZE)).toEqual({ x: 600, y: 300, w: 400, h: 300 });
    expect(clampRect({ x: 10, y: 10, w: 5, h: 5 }, SIZE)).toEqual({ x: 10, y: 10, w: 36, h: 36 });
    expect(clampRect({ x: 0, y: 0, w: 5000, h: 5000 }, SIZE)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });

  it('slides without changing the size and stops at the edges', () => {
    expect(moveRect(R, 50, -20, SIZE)).toEqual({ x: 250, y: 80, w: 400, h: 300 });
    expect(moveRect(R, 9999, 9999, SIZE)).toEqual({ x: 600, y: 300, w: 400, h: 300 });
    expect(moveRect(R, -9999, -9999, SIZE)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });
});

describe('resizeRect', () => {
  it('moves only the edges the handle touches', () => {
    expect(resizeRect(R, 'e', 100, 50, SIZE)).toEqual({ x: 200, y: 100, w: 500, h: 300 });
    expect(resizeRect(R, 's', 100, 50, SIZE)).toEqual({ x: 200, y: 100, w: 400, h: 350 });
    expect(resizeRect(R, 'nw', -50, -30, SIZE)).toEqual({ x: 150, y: 70, w: 450, h: 330 });
    expect(resizeRect(R, 'se', 20, 20, SIZE)).toEqual({ x: 200, y: 100, w: 420, h: 320 });
    expect(resizeRect(R, 'w', 30, 999, SIZE)).toEqual({ x: 230, y: 100, w: 370, h: 300 });
  });

  it('never leaves the picture', () => {
    expect(resizeRect(R, 'se', 9999, 9999, SIZE)).toEqual({ x: 200, y: 100, w: 800, h: 500 });
    expect(resizeRect(R, 'nw', -9999, -9999, SIZE)).toEqual({ x: 0, y: 0, w: 600, h: 400 });
  });

  it('keeps the minimum size when a handle is pushed past the opposite edge', () => {
    const min = minSide(SIZE);
    expect(resizeRect(R, 'e', -9999, 0, SIZE)).toEqual({ x: 200, y: 100, w: min, h: 300 });
    expect(resizeRect(R, 'w', 9999, 0, SIZE)).toEqual({ x: 600 - min, y: 100, w: min, h: 300 });
    expect(resizeRect(R, 'n', 0, 9999, SIZE)).toEqual({ x: 200, y: 400 - min, w: 400, h: min });
    expect(resizeRect(R, 'sw', 9999, -9999, SIZE)).toEqual({ x: 600 - min, y: 100, w: min, h: min });
  });
});

describe('nudgeRect', () => {
  it('Arrow on the frame moves it by the step (arrows are physical, also in Arabic)', () => {
    expect(nudgeRect(R, 'ArrowRight', { step: 8 }, SIZE)).toEqual({ x: 208, y: 100, w: 400, h: 300 });
    expect(nudgeRect(R, 'ArrowLeft', { step: 8 }, SIZE)).toEqual({ x: 192, y: 100, w: 400, h: 300 });
    expect(nudgeRect(R, 'ArrowUp', { step: 8 }, SIZE)).toEqual({ x: 200, y: 92, w: 400, h: 300 });
    expect(nudgeRect(R, 'ArrowDown', { step: 8 }, SIZE)).toEqual({ x: 200, y: 108, w: 400, h: 300 });
  });

  it('Shift+Arrow on the frame resizes it from the bottom-right corner', () => {
    expect(nudgeRect(R, 'ArrowRight', { step: 8, shift: true }, SIZE)).toEqual({ x: 200, y: 100, w: 408, h: 300 });
    expect(nudgeRect(R, 'ArrowUp', { step: 8, shift: true }, SIZE)).toEqual({ x: 200, y: 100, w: 400, h: 292 });
  });

  it('Arrow on a handle moves that handle; Shift makes the step bigger', () => {
    expect(nudgeRect(R, 'ArrowLeft', { step: 8, handle: 'w' }, SIZE)).toEqual({ x: 192, y: 100, w: 408, h: 300 });
    expect(nudgeRect(R, 'ArrowDown', { step: 8, handle: 'n' }, SIZE)).toEqual({ x: 200, y: 108, w: 400, h: 292 });
    expect(nudgeRect(R, 'ArrowRight', { step: 8, handle: 'e', shift: true }, SIZE)).toEqual({ x: 200, y: 100, w: 432, h: 300 });
    // an arrow along the edge a handle does not own does nothing
    expect(nudgeRect(R, 'ArrowRight', { step: 8, handle: 'n' }, SIZE)).toEqual(R);
  });

  it('stops at the picture edge', () => {
    expect(nudgeRect({ x: 0, y: 0, w: 400, h: 300 }, 'ArrowLeft', { step: 8 }, SIZE)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });
});

describe('screen <-> picture', () => {
  // the picture is shown 500 x 300 at (40, 10): half its size
  const view = { left: 40, top: 10, width: 500, height: 300 };

  it('maps a screen point to picture pixels and clamps it to the picture', () => {
    expect(toPicturePoint({ x: 40, y: 10 }, view, SIZE)).toEqual({ x: 0, y: 0 });
    expect(toPicturePoint({ x: 290, y: 160 }, view, SIZE)).toEqual({ x: 500, y: 300 });
    expect(toPicturePoint({ x: 9999, y: -9999 }, view, SIZE)).toEqual({ x: 1000, y: 0 });
  });

  it('maps a rectangle to the screen and back to percentages', () => {
    expect(toScreenRect(R, view, SIZE)).toEqual({ x: 140, y: 60, w: 200, h: 150 });
    const p = toPercent(R, SIZE);
    expect(p.left).toBeCloseTo(20);
    expect(p.top).toBeCloseTo(100 / 6);
    expect(p.width).toBeCloseTo(40);
    expect(p.height).toBeCloseTo(50);
  });

  it('a keyboard step is 8 screen pixels whatever the zoom', () => {
    expect(pictureScale(view, SIZE)).toBe(2);
    expect(nudgeStep(view, SIZE)).toBe(16);
    expect(nudgeStep({ left: 0, top: 0, width: 2000, height: 1200 }, SIZE)).toBe(4);
    expect(nudgeStep({ left: 0, top: 0, width: 0, height: 0 }, SIZE)).toBe(8); // not laid out yet
  });
});

describe('handles', () => {
  it('there are eight, at the corners and the middle of each edge', () => {
    expect(HANDLES).toHaveLength(8);
    expect(handlePoint(R, 'nw')).toEqual({ x: 200, y: 100 });
    expect(handlePoint(R, 'n')).toEqual({ x: 400, y: 100 });
    expect(handlePoint(R, 'ne')).toEqual({ x: 600, y: 100 });
    expect(handlePoint(R, 'e')).toEqual({ x: 600, y: 250 });
    expect(handlePoint(R, 'se')).toEqual({ x: 600, y: 400 });
    expect(handlePoint(R, 's')).toEqual({ x: 400, y: 400 });
    expect(handlePoint(R, 'sw')).toEqual({ x: 200, y: 400 });
    expect(handlePoint(R, 'w')).toEqual({ x: 200, y: 250 });
  });
});

describe('initialRect', () => {
  it('is the whole picture without a survey box', () => {
    expect(initialRect(null, SIZE)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
    expect(initialRect({ x: 0, y: 0, w: 0, h: 0 }, SIZE)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });

  it('is the survey box padded a little and kept inside the picture', () => {
    const r = initialRect({ x: 100, y: 100, w: 500, h: 250 }, SIZE);
    expect(r).toEqual(padRect({ x: 100, y: 100, w: 500, h: 250 }, SIZE));
    expect(r.x).toBeLessThan(100);
    expect(r.w).toBeGreaterThan(500);
    const edge = initialRect({ x: 0, y: 0, w: 1000, h: 600 }, SIZE);
    expect(edge).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });

  it('rounds to whole pixels for the reader', () => {
    expect(roundRect({ x: 10.4, y: 20.6, w: 100.2, h: 50.5 })).toEqual({ x: 10, y: 21, w: 101, h: 50 });
    expect(roundRect({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }).w).toBe(1);
  });
});
