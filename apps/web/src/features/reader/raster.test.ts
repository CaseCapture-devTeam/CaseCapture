import { describe, expect, it } from 'vitest';
import { clampRect, planRender, rotatedSize, unmapPoint, unmapWord } from './raster';

describe('clampRect', () => {
  it('keeps the crop inside the picture', () => {
    expect(clampRect(undefined, 100, 50)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(clampRect({ x: -10, y: 40, w: 500, h: 500 }, 100, 50)).toEqual({ x: 0, y: 40, w: 100, h: 10 });
    expect(clampRect({ x: 500, y: 500, w: 5, h: 5 }, 100, 50)).toEqual({ x: 99, y: 49, w: 1, h: 1 });
  });
});

describe('rotatedSize', () => {
  it('is unchanged without a turn and holds the whole turned picture otherwise', () => {
    expect(rotatedSize(200, 100, 0)).toEqual({ width: 200, height: 100 });
    const r = rotatedSize(1000, 500, 3);
    expect(r.width).toBeGreaterThan(1000);
    expect(r.height).toBeGreaterThan(500);
    expect(rotatedSize(1000, 500, -3)).toEqual(r);
    expect(rotatedSize(200, 100, 90)).toEqual({ width: 100, height: 200 });
  });
});

describe('planRender', () => {
  it('scales the crop and sizes the result', () => {
    const p = planRender(1000, 800, { rect: { x: 100, y: 100, w: 400, h: 200 }, scale: 2 });
    expect([p.cropW, p.cropH, p.width, p.height, p.scale]).toEqual([800, 400, 800, 400, 2]);
    expect(p.rect).toEqual({ x: 100, y: 100, w: 400, h: 200 });
  });
  it('never makes more pixels than allowed (and the turn is counted too)', () => {
    const p = planRender(6000, 4000, { scale: 3, rotateDeg: 2, maxPixels: 8_000_000 });
    expect(p.width * p.height).toBeLessThanOrEqual(8_000_000 * 1.01);
    expect(p.scale).toBeLessThan(3);
    const big = planRender(6000, 4000, { scale: 1 });
    expect(big.width * big.height).toBeLessThanOrEqual(12_000_000 * 1.01);
  });
  it('repairs a silly scale', () => {
    expect(planRender(100, 100, { scale: 0 }).scale).toBe(1);
    expect(planRender(100, 100, { scale: -4 }).scale).toBe(1);
  });
});

describe('unmapPoint / unmapWord', () => {
  const plan = planRender(1000, 600, { rect: { x: 200, y: 100, w: 500, h: 300 }, scale: 2, rotateDeg: -2.5 });
  const rendered = { ...plan, rect: plan.rect };

  /** The forward map (what the canvas does): crop, scale, then turn clockwise about the centre. */
  const forward = (sx: number, sy: number) => {
    const a = (plan.rotateDeg * Math.PI) / 180;
    const x = (sx - plan.rect.x) * plan.scale - plan.cropW / 2;
    const y = (sy - plan.rect.y) * plan.scale - plan.cropH / 2;
    return { x: x * Math.cos(a) - y * Math.sin(a) + plan.width / 2, y: x * Math.sin(a) + y * Math.cos(a) + plan.height / 2 };
  };

  it('is the inverse of what the render does', () => {
    for (const [sx, sy] of [[200, 100], [450, 250], [699, 399], [300, 350]]) {
      const f = forward(sx, sy);
      const back = unmapPoint(rendered, f.x, f.y);
      expect(back.x).toBeCloseTo(sx, 6);
      expect(back.y).toBeCloseTo(sy, 6);
    }
  });

  it('is the identity for a plain full-size render', () => {
    const id = { width: 100, height: 50, rect: { x: 0, y: 0, w: 100, h: 50 }, scale: 1, rotateDeg: 0 };
    const w = { text: 'x', conf: 1, x0: 3, y0: 4, x1: 9, y1: 10 };
    expect(unmapWord(id, w)).toBe(w);
    expect(unmapPoint(id, 7, 8)).toEqual({ x: 7, y: 8 });
  });

  it('maps a word box to the box around its mapped corners and keeps the other fields', () => {
    const f0 = forward(300, 200);
    const f1 = forward(380, 220);
    const out = unmapWord(rendered, { text: 'SNA', conf: 77, x0: Math.min(f0.x, f1.x) - 2, y0: Math.min(f0.y, f1.y) - 2, x1: Math.max(f0.x, f1.x) + 2, y1: Math.max(f0.y, f1.y) + 2 });
    expect(out.text).toBe('SNA');
    expect(out.conf).toBe(77);
    expect(out.x0).toBeLessThan(300);
    expect(out.x1).toBeGreaterThan(380);
    expect(out.y0).toBeLessThan(200);
    expect(out.y1).toBeGreaterThan(220);
  });
});
