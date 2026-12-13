import { describe, expect, it } from 'vitest';
import type { Annotation, EditRecipe } from '@casecapture/shared';
import {
  ASPECT_PRESETS,
  CROP_HANDLES,
  EXPORT_MAX,
  FULL_CROP,
  adjustLut,
  annotationAt,
  annotationBounds,
  aspectRatio,
  cloneRecipe,
  constrainCrop,
  cropFits,
  cropForRatio,
  fitCropToRotation,
  flipHorizontal,
  frameSize,
  hitAnnotation,
  identityRecipe,
  insideRotated,
  isIdentityAdjust,
  isIdentityRecipe,
  largestInscribed,
  moveCrop,
  outputSize,
  outputToSource,
  recipesEqual,
  reprojectAnnotations,
  reshapeCrop,
  resizeCrop,
  rotateQuarter,
  setStraighten,
  sourceToOutput,
  translateAnnotation,
  withGeometry,
  type CropHandle,
} from './recipe';

const SRC = { w: 4000, h: 3000 };
const recipe = (over: Partial<EditRecipe> = {}): EditRecipe => ({ ...identityRecipe(), ...over });
const close = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(d);

describe('sizes', () => {
  it('swap width and height on an odd number of quarter turns', () => {
    expect(frameSize(SRC, 0)).toEqual({ w: 4000, h: 3000 });
    expect(frameSize(SRC, 1)).toEqual({ w: 3000, h: 4000 });
    expect(frameSize(SRC, 2)).toEqual({ w: 4000, h: 3000 });
    expect(frameSize(SRC, 3)).toEqual({ w: 3000, h: 4000 });
  });

  it('the output is the crop in pixels, capped on the long side and never enlarged', () => {
    expect(outputSize({ w: 2000, h: 1000 }, recipe())).toMatchObject({ w: 2000, h: 1000, scale: 1 });
    expect(outputSize({ w: 2000, h: 1000 }, recipe({ crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }))).toMatchObject({ w: 1000, h: 500, scale: 1 });
    const big = outputSize(SRC, recipe());
    expect(big.w).toBe(EXPORT_MAX);
    expect(big.h).toBe(1920);
    expect(big.scale).toBeCloseTo(0.64, 5);
    expect(outputSize(SRC, recipe({ rotate90: 1 }))).toMatchObject({ w: 1920, h: EXPORT_MAX });
    expect(outputSize({ w: 100, h: 50 }, recipe(), 480)).toMatchObject({ w: 100, h: 50 });
    expect(outputSize({ w: 2000, h: 1000 }, recipe(), 480)).toMatchObject({ w: 480, h: 240 });
  });

  it('a crop never makes a zero-pixel picture', () => {
    expect(outputSize({ w: 10, h: 10 }, recipe({ crop: { x: 0, y: 0, w: 0.02, h: 0.02 } }))).toEqual({ w: 1, h: 1, scale: 1 });
  });
});

describe('identity and equality', () => {
  it('the untouched recipe is the identity; any real change is not', () => {
    expect(isIdentityRecipe(identityRecipe())).toBe(true);
    expect(isIdentityRecipe(recipe({ rotate90: 1 }))).toBe(false);
    expect(isIdentityRecipe(recipe({ flipH: true }))).toBe(false);
    expect(isIdentityRecipe(recipe({ straighten: 0.5 }))).toBe(false);
    expect(isIdentityRecipe(recipe({ crop: { x: 0.1, y: 0, w: 0.9, h: 1 } }))).toBe(false);
    expect(isIdentityRecipe(recipe({ brightness: 1 }))).toBe(false);
    expect(isIdentityRecipe(recipe({ contrast: -1 }))).toBe(false);
    expect(isIdentityRecipe(recipe({ annotations: [{ type: 'pen', points: [[0, 0]], color: '#E53935', width: 0.004 }] }))).toBe(false);
  });

  it('rounding noise is still the identity', () => {
    expect(isIdentityRecipe(recipe({ straighten: 0.01, crop: { x: 0.0001, y: 0, w: 0.9999, h: 1 } }))).toBe(true);
  });

  it('two recipes are equal when they mean the same, ignoring mark ids and rounding', () => {
    const a = recipe({ straighten: 1.2, annotations: [{ type: 'text', id: 'x', x: 0.1, y: 0.2, text: 'a', color: '#111111', size: 0.04 }] });
    const b = cloneRecipe(a);
    (b.annotations[0] as { id: string }).id = 'other';
    b.straighten = 1.2000000004;
    expect(recipesEqual(a, b)).toBe(true);
    b.straighten = 1.3;
    expect(recipesEqual(a, b)).toBe(false);
  });
});

describe('moving between the cropped picture and the source picture', () => {
  const variants: EditRecipe[] = [
    recipe(),
    recipe({ rotate90: 1 }),
    recipe({ rotate90: 2, flipH: true }),
    recipe({ rotate90: 3, straighten: 7.5, crop: { x: 0.2, y: 0.1, w: 0.5, h: 0.6 } }),
    recipe({ flipH: true, straighten: -12, crop: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 } }),
  ];

  it('round-trips a point through every transform', () => {
    for (const r of variants) {
      for (const [x, y] of [[0, 0], [1, 1], [0.3, 0.8], [0.5, 0.5]] as const) {
        const s = outputToSource(SRC, r, x, y);
        const back = sourceToOutput(SRC, r, s.x, s.y);
        close(back.x, x);
        close(back.y, y);
      }
    }
  });

  it('a clockwise quarter turn sends the top-left corner of the source to the top-right of the output', () => {
    const p = sourceToOutput(SRC, recipe({ rotate90: 1 }), 0, 0);
    close(p.x, 1);
    close(p.y, 0);
    const q = sourceToOutput(SRC, recipe({ rotate90: 2 }), 0, 0);
    close(q.x, 1);
    close(q.y, 1);
    const r3 = sourceToOutput(SRC, recipe({ rotate90: 3 }), 0, 0);
    close(r3.x, 0);
    close(r3.y, 1);
  });

  it('the mirror swaps left and right', () => {
    const p = sourceToOutput(SRC, recipe({ flipH: true }), 0, 0);
    close(p.x, 1);
    close(p.y, 0);
  });

  it('a crop moves the origin: the crop corner is (0,0) of the output', () => {
    const r = recipe({ crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.5 } });
    const s = outputToSource(SRC, r, 0, 0);
    close(s.x, 1000);
    close(s.y, 1500);
    const e = outputToSource(SRC, r, 1, 1);
    close(e.x, 3000);
    close(e.y, 3000);
  });

  it('straightening by 90 degrees is a quarter turn (the maths agree)', () => {
    const turned = outputToSource({ w: 1000, h: 1000 }, recipe({ straighten: 15 }), 0.5, 0.5);
    close(turned.x, 500);
    close(turned.y, 500);
  });
});

describe('straightening: the largest rectangle that has no empty corners', () => {
  const frame = { w: 4000, h: 3000 };

  it('at 0 degrees it is the whole picture', () => {
    const c = largestInscribed(frame, 0);
    close(c.x, 0, 1e-9);
    close(c.y, 0, 1e-9);
    close(c.w, 1, 1e-9);
    close(c.h, 1, 1e-9);
  });

  it('keeps the shape of the picture and fits inside it at every angle', () => {
    for (const deg of [-15, -7.3, -1, 0.5, 3, 10, 15]) {
      const c = largestInscribed(frame, deg);
      expect(cropFits(c, frame, deg), `fits at ${deg}`).toBe(true);
      close((c.w * frame.w) / (c.h * frame.h), frame.w / frame.h, 1e-6);
      // It is the biggest: a hair larger around the same middle no longer fits.
      const grown = { x: c.x - 0.002, y: c.y - 0.002 * (frame.w / frame.h), w: c.w + 0.004, h: c.h + 0.004 * (frame.w / frame.h) };
      expect(cropFits(grown, frame, deg), `maximal at ${deg}`).toBe(false);
    }
  });

  it('gets smaller as the angle grows and is symmetric', () => {
    const a = largestInscribed(frame, 3);
    const b = largestInscribed(frame, 9);
    expect(b.w).toBeLessThan(a.w);
    expect(largestInscribed(frame, -9)).toEqual(b);
  });

  it('works for any wanted shape (square in a wide picture)', () => {
    const c = largestInscribed(frame, 5, 1);
    expect(cropFits(c, frame, 5)).toBe(true);
    close((c.w * frame.w) / (c.h * frame.h), 1, 1e-6);
    expect(c.h).toBeGreaterThan(0.8);
  });

  it('a full-frame crop has empty corners as soon as the picture is turned, a small central one does not', () => {
    expect(cropFits(FULL_CROP, frame, 0)).toBe(true);
    expect(cropFits(FULL_CROP, frame, 2)).toBe(false);
    expect(cropFits({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, frame, 15)).toBe(true);
    expect(cropFits({ x: -0.1, y: 0, w: 0.5, h: 0.5 }, frame, 0)).toBe(false);
  });

  it('insideRotated: the middle is always covered, a corner of the frame is not', () => {
    expect(insideRotated(frame, 10, 2000, 1500)).toBe(true);
    expect(insideRotated(frame, 10, 0, 0)).toBe(false);
    expect(insideRotated(frame, 0, 0, 0)).toBe(true);
  });

  it('a crop that no longer fits is shrunk towards the middle until it does, keeping its shape', () => {
    const wide = { x: 0.1, y: 0.2, w: 0.8, h: 0.6 };
    const fitted = fitCropToRotation(wide, frame, 8);
    expect(cropFits(fitted, frame, 8)).toBe(true);
    close((fitted.w * frame.w) / (fitted.h * frame.h), (wide.w * frame.w) / (wide.h * frame.h), 1e-3);
    expect(fitCropToRotation({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, frame, 8)).toEqual({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 });
  });

  it('constrainCrop stops at the edge of the picture instead of jumping', () => {
    const from = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 };
    const out = constrainCrop(from, { x: 1.4, y: 0.3, w: 0.2, h: 0.2 }, frame, 10);
    expect(cropFits(out, frame, 10)).toBe(true);
    expect(out.x).toBeGreaterThan(0.3);
    expect(out.x).toBeLessThan(1);
    // A wish that fits is granted as it is.
    expect(constrainCrop(from, { x: 0.35, y: 0.3, w: 0.2, h: 0.2 }, frame, 10)).toEqual({ x: 0.35, y: 0.3, w: 0.2, h: 0.2 });
  });
});

describe('crop shapes', () => {
  const frame = { w: 4000, h: 3000 };

  it('the presets and their orientation', () => {
    expect(aspectRatio('free', frame)).toBeNull();
    expect(aspectRatio('original', frame)).toBeCloseTo(4 / 3, 6);
    expect(aspectRatio('1:1', frame)).toBe(1);
    expect(aspectRatio('4:3', frame)).toBeCloseTo(4 / 3, 6);
    expect(aspectRatio('3:2', frame)).toBeCloseTo(1.5, 6);
    expect(aspectRatio('16:9', frame)).toBeCloseTo(16 / 9, 6);
    expect(aspectRatio('16:9', frame, true)).toBeCloseTo(9 / 16, 6);
    expect(ASPECT_PRESETS).toHaveLength(6);
  });

  it('a preset crop has the right shape and fits, also on a straightened picture', () => {
    for (const p of ASPECT_PRESETS) {
      const ratio = aspectRatio(p, frame);
      for (const deg of [0, 6]) {
        const c = cropForRatio(frame, deg, ratio);
        expect(cropFits(c, frame, deg)).toBe(true);
        if (ratio) close((c.w * frame.w) / (c.h * frame.h), ratio, 1e-6);
      }
    }
  });

  it('re-shaping a crop keeps its middle where the picture allows', () => {
    const c = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 };
    const sq = reshapeCrop(c, frame, 0, 1);
    close((sq.w * frame.w) / (sq.h * frame.h), 1, 1e-6);
    close(sq.x + sq.w / 2, 0.4, 1e-6);
    close(sq.y + sq.h / 2, 0.4, 1e-6);
    const huge = reshapeCrop({ x: 0, y: 0, w: 1, h: 1 }, frame, 5, 16 / 9);
    expect(cropFits(huge, frame, 5)).toBe(true);
    close((huge.w * frame.w) / (huge.h * frame.h), 16 / 9, 1e-6);
  });
});

describe('dragging the crop', () => {
  const frame = { w: 4000, h: 3000 };
  const start = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

  it('free handles move only their own edges', () => {
    const cases: [CropHandle, number, number, Partial<typeof start>][] = [
      ['w', 0.1, 0.4, { x: 0.35, w: 0.4 }],
      ['e', 0.1, 0.4, { w: 0.6 }],
      ['n', 0.4, 0.1, { y: 0.35, h: 0.4 }],
      ['s', 0.4, 0.1, { h: 0.6 }],
      ['nw', 0.1, 0.1, { x: 0.35, y: 0.35, w: 0.4, h: 0.4 }],
      ['ne', 0.1, 0.1, { y: 0.35, w: 0.6, h: 0.4 }],
      ['se', 0.1, 0.1, { w: 0.6, h: 0.6 }],
      ['sw', 0.1, 0.1, { x: 0.35, w: 0.4, h: 0.6 }],
    ];
    for (const [h, dx, dy, expected] of cases) {
      const out = resizeCrop(start, h, dx, dy, null, frame, 0);
      const want = { ...start, ...expected };
      for (const k of ['x', 'y', 'w', 'h'] as const) close(out[k], want[k], 1e-9);
    }
  });

  it('a handle cannot leave the picture or shrink below the smallest crop', () => {
    const out = resizeCrop(start, 'e', 5, 0, null, frame, 0);
    close(out.x + out.w, 1, 1e-9);
    const tiny = resizeCrop(start, 'e', -5, 0, null, frame, 0);
    expect(tiny.w).toBeCloseTo(0.05, 6);
    const nw = resizeCrop(start, 'nw', -5, -5, null, frame, 0);
    expect(nw.x).toBe(0);
    expect(nw.y).toBe(0);
  });

  it('with a locked shape every handle keeps the shape and the opposite side stays', () => {
    const ratio = 1;
    const sq = cropForRatio(frame, 0, ratio);
    const base = { x: 0.3, y: 0.2, w: sq.w / 2, h: sq.h / 2 };
    for (const h of CROP_HANDLES) {
      const out = resizeCrop(base, h, 0.05, 0.03, ratio, frame, 0);
      close((out.w * frame.w) / (out.h * frame.h), ratio, 1e-6);
      expect(cropFits(out, frame, 0), h).toBe(true);
      if (h.includes('e')) close(out.x, base.x, 1e-9);
      if (h.includes('w')) close(out.x + out.w, base.x + base.w, 1e-9);
      if (h.includes('s')) close(out.y, base.y, 1e-9);
      if (h.includes('n')) close(out.y + out.h, base.y + base.h, 1e-9);
    }
  });

  it('a locked corner also shrinks and grows when only one direction is asked for (arrow keys)', () => {
    const sq = { x: 0.2, y: 0.1, w: 0.375, h: 0.5 };
    const smaller = resizeCrop(sq, 'se', -0.02, 0, 1, frame, 0);
    expect(smaller.w).toBeLessThan(sq.w);
    close((smaller.w * frame.w) / (smaller.h * frame.h), 1, 1e-6);
    const bigger = resizeCrop(sq, 'nw', 0, -0.02, 1, frame, 0);
    expect(bigger.w).toBeGreaterThan(sq.w);
    close((bigger.w * frame.w) / (bigger.h * frame.h), 1, 1e-6);
  });

  it('moving keeps the crop inside the picture and on it when straightened', () => {
    const m = moveCrop(start, 3, -3, frame, 0);
    expect(m).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    const t = moveCrop({ x: 0.3, y: 0.3, w: 0.3, h: 0.3 }, 0.6, 0, frame, 12);
    expect(cropFits(t, frame, 12)).toBe(true);
    expect(t.x).toBeGreaterThan(0.3);
  });
});

describe('brightness and contrast', () => {
  it('no change is the identity table', () => {
    const lut = adjustLut(0, 0);
    for (let i = 0; i < 256; i++) expect(lut[i]).toBe(i);
    expect(isIdentityAdjust({ brightness: 0, contrast: 0 })).toBe(true);
    expect(isIdentityAdjust({ brightness: 3, contrast: 0 })).toBe(false);
  });

  it('brightness lifts and lowers every tone, and stays inside 0..255', () => {
    const up = adjustLut(50, 0);
    const down = adjustLut(-50, 0);
    expect(up[100]).toBeGreaterThan(100);
    expect(down[100]).toBeLessThan(100);
    expect(adjustLut(100, 0)[255]).toBe(255);
    expect(adjustLut(-100, 0)[0]).toBe(0);
  });

  it('contrast tilts around mid grey: darks darker and lights lighter, and the reverse', () => {
    const hi = adjustLut(0, 60);
    const lo = adjustLut(0, -60);
    expect(hi[60]).toBeLessThan(60);
    expect(hi[200]).toBeGreaterThan(200);
    expect(lo[60]).toBeGreaterThan(60);
    expect(lo[200]).toBeLessThan(200);
    expect(Math.abs(hi[128]! - 128)).toBeLessThanOrEqual(1);
  });

  it('never goes backwards (a brighter input is never darker)', () => {
    for (const [b, c] of [[0, 100], [0, -100], [100, 100], [-100, -100], [37, -63]] as const) {
      const lut = adjustLut(b, c);
      for (let i = 1; i < 256; i++) expect(lut[i]!).toBeGreaterThanOrEqual(lut[i - 1]!);
    }
  });
});

describe('marks', () => {
  const OUT = { w: 1000, h: 500 };
  const arrow: Annotation = { type: 'arrow', id: 'a', from: { x: 0.1, y: 0.2 }, to: { x: 0.6, y: 0.2 }, color: '#E53935', width: 0.008 };
  const ellipse: Annotation = { type: 'ellipse', id: 'e', cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2, color: '#1E88E5', width: 0.008 };
  const pen: Annotation = { type: 'pen', id: 'p', points: [[0.1, 0.8], [0.3, 0.9], [0.5, 0.8]], color: '#00C853', width: 0.008 };
  const text: Annotation = { type: 'text', id: 't', x: 0.7, y: 0.1, text: 'Caries', color: '#111111', size: 0.05 };

  it('hit-testing finds the mark under a point, topmost first', () => {
    expect(hitAnnotation(arrow, OUT, 300, 100, 4)).toBe(true);
    expect(hitAnnotation(arrow, OUT, 300, 140, 4)).toBe(false);
    expect(hitAnnotation(ellipse, OUT, 500, 250, 4)).toBe(true);
    expect(hitAnnotation(ellipse, OUT, 900, 450, 4)).toBe(false);
    expect(hitAnnotation(pen, OUT, 300, 450, 6)).toBe(true);
    expect(hitAnnotation(pen, OUT, 300, 100, 6)).toBe(false);
    expect(hitAnnotation(text, OUT, 720, 60, 4)).toBe(true);
    expect(annotationAt([arrow, ellipse, pen, text], OUT, 500, 250, 4)?.id).toBe('e');
    expect(annotationAt([arrow, ellipse], OUT, 990, 10, 4)).toBeNull();
  });

  it('bounds hold the whole mark', () => {
    const b = annotationBounds(ellipse, OUT);
    close(b.x, 400 - 8);
    close(b.w, 200 + 16);
    const pb = annotationBounds(pen, OUT);
    expect(pb.x).toBeLessThan(100);
    expect(pb.x + pb.w).toBeGreaterThan(500);
  });

  it('moving a mark moves every point of it', () => {
    const m = translateAnnotation(arrow, 0.1, -0.1) as typeof arrow;
    close(m.from.x, 0.2);
    close(m.to.y, 0.1);
    const p = translateAnnotation(pen, 0.1, 0) as typeof pen;
    close(p.points[2]![0], 0.6);
    expect((translateAnnotation(text, 0, 0.1) as typeof text).y).toBeCloseTo(0.2, 9);
    expect((translateAnnotation(ellipse, 0.1, 0.1) as typeof ellipse).cx).toBeCloseTo(0.6, 9);
  });

  it('marks stay on the same part of the picture when the geometry changes', () => {
    const base = recipe({ annotations: [arrow, ellipse, pen, text] });
    const spot = (r: EditRecipe, nx: number, ny: number) => outputToSource(SRC, r, nx, ny);
    const targets = [
      recipe({ rotate90: 1 }),
      recipe({ flipH: true }),
      recipe({ straighten: 6, crop: largestInscribed(SRC, 6) }),
      recipe({ crop: { x: 0.1, y: 0.2, w: 0.7, h: 0.6 } }),
      recipe({ rotate90: 3, flipH: true, straighten: -4, crop: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 } }),
    ];
    for (const to of targets) {
      const moved = reprojectAnnotations(base.annotations, SRC, base, to);
      const a0 = arrow as Extract<Annotation, { type: 'arrow' }>;
      const a1 = moved[0] as typeof a0;
      const before = spot(base, a0.from.x, a0.from.y);
      const after = spot({ ...to, annotations: [] }, a1.from.x, a1.from.y);
      close(before.x, after.x, 1e-6);
      close(before.y, after.y, 1e-6);
    }
  });

  it('there and back again gives the same marks', () => {
    const base = recipe({ annotations: [arrow, ellipse, pen, text] });
    const to = recipe({ rotate90: 2, flipH: true, straighten: 5, crop: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 } });
    const there = reprojectAnnotations(base.annotations, SRC, base, to);
    const back = reprojectAnnotations(there, SRC, to, base);
    expect(JSON.stringify(back, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v))).toBe(JSON.stringify(base.annotations, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
  });

  it('turning the picture a quarter swaps the radii of a circle and keeps its size in pixels', () => {
    const base = recipe({ annotations: [ellipse] });
    const to = recipe({ rotate90: 1 });
    const out = reprojectAnnotations(base.annotations, SRC, base, to)[0] as typeof ellipse;
    const before = { w: ellipse.rx * 4000, h: ellipse.ry * 3000 };
    close(out.rx * 3000, before.h, 1e-6);
    close(out.ry * 4000, before.w, 1e-6);
  });

  it('a crop makes marks bigger on the output (their width follows the picture, not the output)', () => {
    const base = recipe({ annotations: [arrow] });
    const to = recipe({ crop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    const out = reprojectAnnotations(base.annotations, SRC, base, to)[0] as typeof arrow;
    close(out.width, arrow.width / 0.5, 1e-9);
    expect(reprojectAnnotations([], SRC, base, to)).toEqual([]);
  });
});

describe('turning and mirroring what the dentist sees', () => {
  const marks: Annotation[] = [{ type: 'arrow', id: 'a', from: { x: 0.1, y: 0.2 }, to: { x: 0.6, y: 0.7 }, color: '#E53935', width: 0.008 }];
  const start = recipe({ crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, annotations: marks });
  const spotOf = (r: EditRecipe) => outputToSource(SRC, r, (r.annotations[0] as Extract<Annotation, { type: 'arrow' }>).from.x, (r.annotations[0] as Extract<Annotation, { type: 'arrow' }>).from.y);

  it('four clockwise turns bring everything back', () => {
    let r = start;
    for (let i = 0; i < 4; i++) r = rotateQuarter(r, SRC, 1);
    expect(r.rotate90).toBe(0);
    for (const k of ['x', 'y', 'w', 'h'] as const) close(r.crop[k], start.crop[k], 1e-9);
    const a = r.annotations[0] as Extract<Annotation, { type: 'arrow' }>;
    close(a.from.x, 0.1, 1e-9);
    close(a.to.y, 0.7, 1e-9);
  });

  it('clockwise then anticlockwise is no change, with and without the mirror', () => {
    for (const flipped of [false, true]) {
      const base = recipe({ ...start, flipH: flipped, straighten: flipped ? 0 : 0 });
      const r = rotateQuarter(rotateQuarter(base, SRC, 1), SRC, -1);
      expect(r.rotate90).toBe(base.rotate90);
      for (const k of ['x', 'y', 'w', 'h'] as const) close(r.crop[k], base.crop[k], 1e-9);
    }
  });

  it('the crop and the marks keep their place on the picture through a turn', () => {
    for (const flipped of [false, true]) {
      const base = recipe({ ...start, flipH: flipped });
      const turned = rotateQuarter(base, SRC, 1);
      const a = spotOf(base);
      const b = spotOf(turned);
      close(a.x, b.x, 1e-6);
      close(a.y, b.y, 1e-6);
      // The crop's top-left corner is still the same source point after the turn (now the top-right corner of the new crop).
      const cornerBefore = outputToSource(SRC, base, 0, 0);
      const cornerAfter = outputToSource(SRC, turned, 1, 0);
      close(cornerBefore.x, cornerAfter.x, 1e-6);
      close(cornerBefore.y, cornerAfter.y, 1e-6);
    }
  });

  it('a clockwise turn on screen is a step back in the recipe once the picture is mirrored', () => {
    expect(rotateQuarter(recipe({ flipH: true }), SRC, 1).rotate90).toBe(3);
    expect(rotateQuarter(recipe(), SRC, 1).rotate90).toBe(1);
    expect(rotateQuarter(recipe(), SRC, -1).rotate90).toBe(3);
  });

  it('mirroring twice is no change; once it flips the crop, the marks and the angle', () => {
    const tilted = recipe({ ...start, straighten: 3, crop: largestInscribed(SRC, 3, 1.2) });
    const once = flipHorizontal(tilted, SRC);
    expect(once.flipH).toBe(true);
    expect(once.straighten).toBe(-3);
    close(once.crop.x, 1 - tilted.crop.x - tilted.crop.w, 1e-9);
    const a = spotOf(tilted);
    const b = spotOf(once);
    close(a.x, b.x, 1e-6);
    close(a.y, b.y, 1e-6);
    const twice = flipHorizontal(once, SRC);
    expect(twice.flipH).toBe(false);
    expect(twice.straighten).toBe(3);
    for (const k of ['x', 'y', 'w', 'h'] as const) close(twice.crop[k], tilted.crop[k], 1e-9);
  });

  it('straightening shrinks the crop to fit and clamps the angle', () => {
    const r = setStraighten(recipe(), SRC, 8.04);
    expect(r.straighten).toBe(8);
    expect(cropFits(r.crop, frameSize(SRC, 0), 8)).toBe(true);
    expect(r.crop.w).toBeLessThan(1);
    expect(setStraighten(recipe(), SRC, 99).straighten).toBe(15);
    expect(setStraighten(r, SRC, 0).crop.w).toBeLessThanOrEqual(1);
  });

  it('withGeometry leaves the original recipe alone', () => {
    const before = JSON.stringify(start);
    withGeometry(start, SRC, (d) => {
      d.straighten = 5;
    });
    expect(JSON.stringify(start)).toBe(before);
  });
});
