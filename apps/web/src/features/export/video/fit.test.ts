import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, aspectOf, arrange, containFit, containRect, frameFor, framePad, photoPlacement, type Rect } from './fit';

const FORMATS: Record<string, { w: number; h: number }> = { '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 }, '16:9': { w: 1920, h: 1080 } };
/** A landscape photo, a portrait photo, a square one, a wide X-ray, a tall strip. */
const PHOTOS: Record<string, number> = { landscape: 3000 / 2000, portrait: 2000 / 3000, square: 1, panoramic: 4000 / 1800, strip: 0.3 };

const inside = (inner: Rect, outer: Rect, eps = 1e-6): boolean => inner.x >= outer.x - eps && inner.y >= outer.y - eps && inner.x + inner.w <= outer.x + outer.w + eps && inner.y + inner.h <= outer.y + outer.h + eps;

describe('contain fit: the whole picture, never stretched', () => {
  it('fits a picture inside a box and keeps its shape', () => {
    expect(containFit(3, 2, 300, 300)).toEqual({ w: 300, h: 200 });
    expect(containFit(2, 3, 300, 300)).toEqual({ w: 200, h: 300 });
    expect(containFit(1, 1, 400, 100)).toEqual({ w: 100, h: 100 });
    const r = containRect(2, { x: 10, y: 20, w: 400, h: 400 });
    expect(r).toEqual({ x: 10, y: 120, w: 400, h: 200 });
  });

  it('reads the shape of a picture, with a camera photo as the guess when the size is unknown', () => {
    expect(aspectOf(3000, 2000)).toBe(1.5);
    expect(aspectOf(0, 0)).toBeCloseTo(4 / 3);
    expect(aspectOf(NaN, 5)).toBeCloseTo(4 / 3);
  });

  it('gives a frame the shape of the picture, with limits for the very wide and the very tall', () => {
    const wide = frameFor(2.2, 1000, 1000);
    expect(wide.w / wide.h).toBeCloseTo(1.85);
    const tall = frameFor(0.3, 1000, 1000);
    expect(tall.w / tall.h).toBeCloseTo(0.62);
    const normal = frameFor(1.5, 900, 640);
    expect(normal.w / normal.h).toBeCloseTo(1.5);
    expect(normal.w).toBeLessThanOrEqual(900);
    expect(normal.h).toBeLessThanOrEqual(640);
  });
});

describe('a photo in its frame: never cut, in 9:16, 1:1 and 16:9', () => {
  for (const [fname, f] of Object.entries(FORMATS)) {
    for (const [pname, aspect] of Object.entries(PHOTOS)) {
      it(`${pname} in ${fname}: the whole picture is inside the frame at every moment of the camera move`, () => {
        // the frame the film gives the picture inside the formats's picture area
        const region: Rect = { x: f.w * 0.08, y: f.h * 0.25, w: f.w * 0.84, h: f.h * 0.6 };
        const size = frameFor(aspect, region.w, region.h);
        const frame: Rect = { x: region.x, y: region.y, ...size };
        for (const radius of [20, 40, 58]) {
          for (let k = 0; k <= 20; k++) {
            const p = photoPlacement(aspect, frame, radius, k / 20);
            // the destination (the whole picture) stays inside the frame's inner area, so no edge and no rounded corner reaches it
            expect(inside(p.dest, p.inner)).toBe(true);
            expect(inside(p.inner, frame)).toBe(true);
            // the shape of the picture is kept exactly (no stretch)
            expect(p.dest.w / p.dest.h).toBeCloseTo(aspect, 6);
            expect(p.zoom).toBeLessThanOrEqual(MAX_ZOOM + 1e-9);
          }
        }
      });
    }
  }

  it('the zoom is a slow move of at most 6 per cent, and the picture only grows around its centre', () => {
    const frame: Rect = { x: 100, y: 100, w: 900, h: 640 };
    const a = photoPlacement(1.5, frame, 40, 0);
    const b = photoPlacement(1.5, frame, 40, 1);
    expect(a.zoom).toBe(1);
    expect(b.zoom).toBeCloseTo(1.06);
    expect(b.dest.w / a.dest.w).toBeCloseTo(1.06);
    expect(a.dest.x + a.dest.w / 2).toBeCloseTo(b.dest.x + b.dest.w / 2);
    expect(a.dest.y + a.dest.h / 2).toBeCloseTo(b.dest.y + b.dest.h / 2);
    // out of range moves are held at the ends
    expect(photoPlacement(1.5, frame, 40, -3).zoom).toBe(1);
    expect(photoPlacement(1.5, frame, 40, 9).zoom).toBeCloseTo(1.06);
  });

  it('keeps the picture away from the rounded corners', () => {
    expect(framePad(40)).toBeGreaterThanOrEqual(40 * (1 - Math.SQRT1_2));
    expect(framePad(58)).toBeGreaterThanOrEqual(58 * (1 - Math.SQRT1_2));
    expect(framePad(10)).toBeGreaterThanOrEqual(8);
  });
});

describe('several pictures in one region', () => {
  const region: Rect = { x: 90, y: 600, w: 900, h: 1000 };
  it('one picture gets the biggest frame of its shape, centred', () => {
    const [r] = arrange(region, [1.5], { gap: 24 });
    expect(r!.w).toBeCloseTo(900);
    expect(r!.x + r!.w / 2).toBeCloseTo(region.x + region.w / 2);
    expect(r!.y + r!.h / 2).toBeCloseTo(region.y + region.h / 2);
  });

  for (let n = 2; n <= 4; n++) {
    it(`${n} pictures of different shapes: every frame is inside the region, none overlaps another, the shapes are kept`, () => {
      const aspects = [1.5, 0.67, 1, 2.2].slice(0, n);
      const rs = arrange(region, aspects, { gap: 24 });
      expect(rs).toHaveLength(n);
      rs.forEach((r, i) => {
        expect(inside(r, region, 1e-6)).toBe(true);
        expect(r.w / r.h).toBeCloseTo(Math.min(1.85, Math.max(0.62, aspects[i]!)), 5);
        rs.slice(i + 1).forEach((q) => {
          const apart = r.x + r.w <= q.x + 1e-6 || q.x + q.w <= r.x + 1e-6 || r.y + r.h <= q.y + 1e-6 || q.y + q.h <= r.y + 1e-6;
          expect(apart).toBe(true);
        });
      });
    });
  }

  it('puts two tall pictures side by side and two wide ones one above the other', () => {
    const tall = arrange(region, [0.7, 0.7], { gap: 24 });
    expect(tall[0]!.y).toBeCloseTo(tall[1]!.y);
    const wide = arrange(region, [1.8, 1.8], { gap: 24 });
    expect(wide[0]!.x).toBeCloseTo(wide[1]!.x);
  });

  it('returns nothing for nothing', () => {
    expect(arrange(region, [], { gap: 10 })).toEqual([]);
  });
});
