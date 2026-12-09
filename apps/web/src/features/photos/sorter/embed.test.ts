// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EMBED_B64_RE, EMBED_DIM, compact, cosine, fromB64, toB64 } from './embed';

/** A long "model embedding" made of a pattern plus a little noise (the real model gives 1024 numbers). */
function fake(pattern: number, noise: number, seed: number): number[] {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * (pattern + 1) * 0.37) + noise * rnd());
}

describe('the fingerprint', () => {
  it('is 64 whole numbers between -127 and 127, the same every time', () => {
    const a = compact(fake(1, 0, 1))!;
    expect(a).toHaveLength(EMBED_DIM);
    expect(a.every((v) => Number.isInteger(v) && v >= -127 && v <= 127)).toBe(true);
    expect([...compact(fake(1, 0, 1))!]).toEqual([...a]);
  });

  it('keeps like pictures close and unlike pictures far apart', () => {
    const a1 = compact(fake(1, 0.3, 1))!;
    const a2 = compact(fake(1, 0.3, 2))!;
    const b = compact(fake(5, 0.3, 3))!;
    expect(cosine(a1, a2)).toBeGreaterThan(0.85);
    expect(cosine(a1, b)).toBeLessThan(0.6);
  });

  it('refuses what is not a usable embedding', () => {
    expect(compact([])).toBeNull();
    expect(compact(new Array(1024).fill(0))).toBeNull();
    expect(compact([1, 2, NaN, 4, 5, 6, 7, 8])).toBeNull();
    expect(compact(new Array(2000).fill(1))).toBeNull();
  });

  it('cannot be turned back into a picture: it is 64 numbers, and a picture needs far more', () => {
    // information-wise: 64 bytes can not hold even a 16x16 grey thumbnail (256 bytes)
    expect(compact(fake(2, 0.1, 9))!.byteLength).toBe(64);
  });
});

describe('the text form (stored on the photo, in the library file and sent to the shared sorter)', () => {
  it('round-trips and always matches the shared format', () => {
    const v = compact(fake(3, 0.2, 4))!;
    const text = toB64(v);
    expect(text).toMatch(EMBED_B64_RE);
    expect([...fromB64(text)!]).toEqual([...v]);
  });

  it('refuses anything that is not exactly 64 numbers', () => {
    expect(fromB64('')).toBeNull();
    expect(fromB64('abc')).toBeNull();
    expect(fromB64(5)).toBeNull();
    expect(fromB64(btoa('x'.repeat(63)))).toBeNull();
  });
});

describe('cosine', () => {
  it('is 1 for the same, -1 for opposite, 0 for nothing', () => {
    const a = Int8Array.from([10, 20, 30]);
    expect(cosine(a, a)).toBeCloseTo(1);
    expect(cosine(a, Int8Array.from([-10, -20, -30]))).toBeCloseTo(-1);
    expect(cosine(a, Int8Array.from([0, 0, 0]))).toBe(0);
  });
});
