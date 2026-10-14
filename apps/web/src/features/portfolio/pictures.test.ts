import { describe, expect, it } from 'vitest';
import { PORTFOLIO_PICTURE_MAX_BYTES } from '@casecapture/shared';
import { PictureError, hasMetadata, reencode, stripMetadata, type Painter } from './pictures';

const bytes = (...parts: number[][]): Uint8Array<ArrayBuffer> => Uint8Array.from(parts.flat());
/** A JPEG header with an EXIF segment (APP1 "Exif") in it, as a phone camera writes it. */
const WITH_EXIF = bytes([0xff, 0xd8], [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00], [0xff, 0xda, 0x00, 0x02], [1, 2, 3]);
const CLEAN = bytes([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46], [0xff, 0xda, 0x00, 0x02], [1, 2, 3]);

describe('hasMetadata', () => {
  it('sees EXIF, XMP and profile segments and not a plain JPEG', () => {
    expect(hasMetadata(WITH_EXIF)).toBe(true);
    expect(hasMetadata(CLEAN)).toBe(false);
    expect(hasMetadata(bytes([0xff, 0xd8], [0xff, 0xed, 0x00, 0x04, 1, 2], [0xff, 0xda]))).toBe(true);
    expect(hasMetadata(new Uint8Array(3))).toBe(false);
  });
});

/** A painter that records what it was asked and writes a clean JPEG of a size that depends on the pixels and the quality. */
function painter(sizeOf: (w: number, h: number, q: number) => number, dirty = false): Painter & { asked: { w: number; h: number; q: number }[] } {
  const asked: { w: number; h: number; q: number }[] = [];
  const p = (async (_src, w, h) => ({
    width: w,
    height: h,
    toJpeg: async (q: number) => {
      asked.push({ w, h, q });
      const n = sizeOf(w, h, q);
      const out = new Uint8Array(n);
      out.set(dirty ? WITH_EXIF : CLEAN);
      return new Blob([out], { type: 'image/jpeg' });
    },
  })) as Painter & { asked: typeof asked };
  p.asked = asked;
  return p;
}
const measure = async () => ({ width: 4000, height: 3000 });

describe('stripMetadata', () => {
  const withProfile = bytes([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46], [0xff, 0xe2, 0x00, 0x05, 1, 2, 3], [0xff, 0xe1, 0x00, 0x04, 9, 9], [0xff, 0xfe, 0x00, 0x04, 7, 7], [0xff, 0xdb, 0x00, 0x04, 5, 5], [0xff, 0xda, 0x00, 0x02], [0xff, 0xe1, 0xff, 0xd9]);
  it('keeps the JFIF header, the tables and the picture, and drops profiles, EXIF and comments', () => {
    const out = stripMetadata(withProfile);
    expect([...out]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xdb, 0x00, 0x04, 5, 5, 0xff, 0xda, 0x00, 0x02, 0xff, 0xe1, 0xff, 0xd9]);
    expect(hasMetadata(withProfile)).toBe(true);
    expect(hasMetadata(out)).toBe(false);
  });
  it('leaves what is not a JPEG, and a cut-off file, as they are', () => {
    expect(stripMetadata(new Uint8Array([1, 2, 3, 4, 5]))).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
    const cut = bytes([0xff, 0xd8], [0xff, 0xe1, 0x00, 0x40, 1, 2]);
    expect(stripMetadata(cut)).toBe(cut);
  });
});

describe('re-encoding a picture for the public page', () => {
  it('draws it again at 1280 px on the long side, quality 0.8, and returns only what the canvas wrote', async () => {
    const paint = painter(() => 90_000);
    const original = new Blob([WITH_EXIF], { type: 'image/jpeg' });
    const out = await reencode(original, paint, measure);
    expect(paint.asked[0]).toEqual({ w: 1280, h: 960, q: 0.8 });
    expect(out.size).toBe(90_000);
    // The bytes are the canvas's, not the original's: the original's camera data is not in them.
    expect(hasMetadata(new Uint8Array(await out.arrayBuffer()))).toBe(false);
    expect(out).not.toBe(original);
  });

  it('goes smaller (quality, then pixels) until it fits 350 KB', async () => {
    const paint = painter((w, _h, q) => Math.round(w * 400 * q));
    const out = await reencode(new Blob([CLEAN]), paint, measure);
    expect(out.size).toBeLessThanOrEqual(PORTFOLIO_PICTURE_MAX_BYTES);
    expect(paint.asked.length).toBeGreaterThan(1);
  });

  it('cuts away what the browser wrote around the picture (a colour profile, an EXIF block), and refuses a picture that cannot be made small enough', async () => {
    const out = await reencode(new Blob([CLEAN]), painter(() => 1000, true), measure);
    expect(hasMetadata(new Uint8Array(await out.arrayBuffer()))).toBe(false);
    expect(out.size).toBeLessThan(1000);
    await expect(reencode(new Blob([CLEAN]), painter(() => PORTFOLIO_PICTURE_MAX_BYTES * 3), measure)).rejects.toBeInstanceOf(PictureError);
  });

  it('says unreadable when the picture cannot be opened', async () => {
    await expect(reencode(new Blob([CLEAN]), painter(() => 10), async () => Promise.reject(new Error('bad')))).rejects.toMatchObject({ reason: 'unreadable' });
  });

  it('never makes a small picture bigger', async () => {
    const paint = painter(() => 5000);
    await reencode(new Blob([CLEAN]), paint, async () => ({ width: 600, height: 400 }));
    expect(paint.asked[0]).toMatchObject({ w: 600, h: 400 });
  });
});
