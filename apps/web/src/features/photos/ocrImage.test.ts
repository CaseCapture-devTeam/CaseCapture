import { describe, expect, it } from 'vitest';
import {
  binarize,
  histogram,
  invertImage,
  lumaStats,
  makeImage,
  otsuThreshold,
  planScale,
  preprocessForOcr,
  regionRect,
  shouldInvert,
  stretchContrast,
  toGrayscale,
  type OcrRegion,
} from './ocrImage';

/** A dark X-ray-like picture with a bright text strip, or a bright report with dark text. */
const overlay = (bg: number, ink: number, inkShare = 0.08) =>
  makeImage(100, 50, (x, y) => (x < 100 * inkShare * 3 && y % 5 < 2 ? ink : bg));
const px = (img: { data: Uint8ClampedArray }, i: number) => img.data[i * 4];

describe('grayscale', () => {
  it('uses perceptual weights and flattens colour', () => {
    const g = toGrayscale(makeImage(2, 1, (x) => (x === 0 ? [255, 0, 0] : [0, 255, 0])));
    expect(px(g, 0)).toBe(76);
    expect(px(g, 1)).toBe(150);
    expect(g.data[0]).toBe(g.data[1]);
    expect(g.data[3]).toBe(255);
  });
  it('treats transparent pixels as white', () => {
    const img = { data: new Uint8ClampedArray([0, 0, 0, 0]), width: 1, height: 1 };
    expect(px(toGrayscale(img), 0)).toBe(255);
  });
});

describe('inversion decision', () => {
  it('inverts white text on black', () => {
    expect(shouldInvert(overlay(10, 240))).toBe(true);
  });
  it('inverts yellow text on black', () => {
    const img = makeImage(100, 50, (x, y) => (x < 24 && y % 5 < 2 ? [255, 235, 0] : [8, 8, 8]));
    expect(shouldInvert(img)).toBe(true);
  });
  it('does not invert dark text on white (a printed report)', () => {
    expect(shouldInvert(overlay(250, 20))).toBe(false);
  });
  it('does not invert a mid-grey picture or a flat black one', () => {
    expect(shouldInvert(makeImage(40, 40, () => 128))).toBe(false);
    expect(shouldInvert(makeImage(40, 40, () => 0))).toBe(false);
  });
  it('does not invert a mostly bright region with a little dark text', () => {
    expect(shouldInvert(overlay(200, 30, 0.2))).toBe(false);
  });
});

describe('invert / stretch / binarize', () => {
  it('invert is its own inverse', () => {
    const a = overlay(10, 240);
    expect(Array.from(invertImage(invertImage(a)).data)).toEqual(Array.from(a.data));
  });

  it('stretches a narrow brightness range to the full range', () => {
    const img = makeImage(10, 10, (x) => (x < 5 ? 100 : 140));
    const s = stretchContrast(img, 0.01, 0.99);
    const st = lumaStats(s);
    expect(st.low).toBeLessThan(5);
    expect(st.high).toBeGreaterThan(250);
  });
  it('leaves a flat picture alone', () => {
    const flat = makeImage(5, 5, () => 90);
    expect(stretchContrast(flat)).toBe(flat);
  });

  it('Otsu separates two clusters and binarize makes pure black/white', () => {
    const img = makeImage(20, 10, (x) => (x < 5 ? 30 : 220));
    const t = otsuThreshold(img);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(220);
    const b = binarize(img, t);
    const h = histogram(b);
    expect(h[0] + h[255]).toBe(200);
  });
});

describe('preprocessForOcr', () => {
  it('turns a light-on-dark overlay into dark text on a light background', () => {
    const { image, inverted } = preprocessForOcr(overlay(10, 240));
    expect(inverted).toBe(true);
    const s = lumaStats(image);
    expect(s.median).toBeGreaterThan(200);
    expect(s.low).toBeLessThan(60);
  });
  it('leaves dark-on-white alone', () => {
    const { inverted, image } = preprocessForOcr(overlay(250, 20));
    expect(inverted).toBe(false);
    expect(lumaStats(image).median).toBeGreaterThan(200);
  });
  it('invert can be forced, switched off, or flipped', () => {
    expect(preprocessForOcr(overlay(250, 20), { invert: true }).inverted).toBe(true);
    expect(preprocessForOcr(overlay(10, 240), { invert: false }).inverted).toBe(false);
    expect(preprocessForOcr(overlay(10, 240), { invert: 'opposite' }).inverted).toBe(false);
    expect(preprocessForOcr(overlay(250, 20), { invert: 'opposite' }).inverted).toBe(true);
  });
  it('can binarize', () => {
    const { image, threshold } = preprocessForOcr(overlay(10, 240), { binarize: true });
    expect(threshold).toBeDefined();
    const h = histogram(image);
    expect(h[0] + h[255]).toBe(image.width * image.height);
  });
});

describe('regions and scale', () => {
  const regions: OcrRegion[] = ['top', 'bottom', 'left', 'right', 'corner-tl', 'corner-tr', 'corner-bl', 'corner-br', 'full'];
  it('every region stays inside the picture', () => {
    for (const size of [[3000, 1500], [800, 400], [10, 10], [1, 1]]) {
      for (const r of regions) {
        const c = regionRect(r, size[0], size[1]);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.w).toBeGreaterThanOrEqual(1);
        expect(c.h).toBeGreaterThanOrEqual(1);
        expect(c.x + c.w).toBeLessThanOrEqual(size[0]);
        expect(c.y + c.h).toBeLessThanOrEqual(size[1]);
      }
    }
  });
  it('top is a band across the top, corners are in their corners, full is everything', () => {
    expect(regionRect('top', 1000, 500)).toEqual({ x: 0, y: 0, w: 1000, h: 140 });
    expect(regionRect('full', 1000, 500)).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
    const br = regionRect('corner-br', 1000, 500);
    expect(br.x + br.w).toBe(1000);
    expect(br.y + br.h).toBe(500);
    const tl = regionRect('corner-tl', 1000, 500);
    expect([tl.x, tl.y]).toEqual([0, 0]);
  });
  it('small crops are enlarged (capped), big ones are left alone, pixels are bounded', () => {
    expect(planScale(800, 200)).toBe(2.5);
    expect(planScale(400, 100)).toBe(3);
    expect(planScale(3000, 840)).toBe(1);
    const huge = planScale(6000, 4000);
    expect(6000 * 4000 * huge * huge).toBeLessThanOrEqual(6_000_000 + 1);
  });
});
