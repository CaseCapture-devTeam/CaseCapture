import { describe, expect, it } from 'vitest';
import { adaptiveThreshold, binarize, makeImage, preprocessForOcr } from './ocrImage';

const px = (img: { data: Uint8ClampedArray }, i: number) => img.data[i * 4];

describe('adaptive threshold', () => {
  // dark strokes (every 6th column, 2 px wide) on a background that darkens from 235 (left) to 95 (right)
  const W = 120;
  const H = 40;
  const bg = (x: number) => Math.round(235 - (140 * x) / (W - 1));
  const isInk = (x: number, y: number) => x % 6 < 2 && y > 10 && y < 30;
  const shaded = () => makeImage(W, H, (x, y) => (isInk(x, y) ? Math.max(0, bg(x) - 70) : bg(x)));
  const wrongShare = (img: { data: Uint8ClampedArray }) => {
    let wrong = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((px(img, y * W + x) === 0) !== isInk(x, y)) wrong++;
    return wrong / (W * H);
  };

  it('keeps the strokes black and the shaded background white everywhere, where one global threshold loses the dark side', () => {
    const local = wrongShare(adaptiveThreshold(shaded()));
    const global = wrongShare(binarize(shaded()));
    expect(local).toBeLessThan(0.05);
    expect(global).toBeGreaterThan(local * 3);
  });

  it('returns a pure black and white picture of the same size', () => {
    const out = adaptiveThreshold(shaded(), { window: 25 });
    expect([out.width, out.height]).toEqual([W, H]);
    for (let i = 0; i < W * H; i++) expect([0, 255]).toContain(px(out, i));
  });

  it('turns a flat background white (no speckle from noise-free paper)', () => {
    const out = adaptiveThreshold(makeImage(40, 40, () => 200));
    for (let i = 0; i < 1600; i++) expect(px(out, i)).toBe(255);
  });

  it('the plain-mean method also separates strokes on a gradient', () => {
    const out = adaptiveThreshold(shaded(), { method: 'mean', window: 31 });
    expect(px(out, 20 * W + 0)).toBe(0); // a stroke at the bright end
    expect(px(out, 20 * W + 3)).toBe(255); // paper next to it
    expect(px(out, 20 * W + 114)).toBe(0); // a stroke at the dark end
    expect(px(out, 20 * W + 117)).toBe(255);
  });

  it('is reachable through preprocessForOcr (binarize: "adaptive") and copes with tiny pictures', () => {
    const r = preprocessForOcr(shaded(), { binarize: 'adaptive', contrast: false });
    expect(r.image.width).toBe(W);
    expect(wrongShare(r.image)).toBeLessThan(0.05);
    expect(adaptiveThreshold(makeImage(1, 1, () => 10)).data[3]).toBe(255);
    expect(adaptiveThreshold(makeImage(2, 3, (x) => x * 100)).width).toBe(2);
  });
});
