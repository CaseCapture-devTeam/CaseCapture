import { describe, expect, it } from 'vitest';
import { peekSize, sizeOfJpeg, sizeOfPng } from './peekSize';

/** A JPEG header: start marker, an optional EXIF block with an orientation, then the frame header with the size. */
function jpeg(w: number, h: number, orientation?: number, little = true): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    const u16 = (v: number) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255]);
    const u32 = (v: number) => (little ? [v & 255, (v >> 8) & 255, 0, 0] : [0, 0, (v >> 8) & 255, v & 255]);
    const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = body.length + 2;
    out.push(0xff, 0xe1, len >> 8, len & 255, ...body);
  }
  // a comment segment, to be skipped by its length
  out.push(0xff, 0xfe, 0x00, 0x05, 1, 2, 3);
  out.push(0xff, 0xc0, 0x00, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  return new Uint8Array(out);
}

describe('peekSize', () => {
  it('reads the size of a JPEG from its header', () => {
    expect(sizeOfJpeg(jpeg(4000, 3000))).toEqual({ w: 4000, h: 3000 });
  });

  it('applies the camera turn note (orientation 6 and 8 swap, 1 and 3 do not), little or big endian', () => {
    expect(sizeOfJpeg(jpeg(4000, 3000, 6))).toEqual({ w: 3000, h: 4000 });
    expect(sizeOfJpeg(jpeg(4000, 3000, 8, false))).toEqual({ w: 3000, h: 4000 });
    expect(sizeOfJpeg(jpeg(4000, 3000, 1))).toEqual({ w: 4000, h: 3000 });
    expect(sizeOfJpeg(jpeg(4000, 3000, 3))).toEqual({ w: 4000, h: 3000 });
  });

  it('reads a PNG, and answers null for anything else or for a cut-off header', () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0f, 0xa0, 0, 0, 0x0b, 0xb8]);
    expect(sizeOfPng(png)).toEqual({ w: 4000, h: 3000 });
    expect(sizeOfJpeg(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(sizeOfJpeg(jpeg(10, 10).slice(0, 6))).toBeNull();
    expect(sizeOfPng(new Uint8Array(10))).toBeNull();
  });

  it('reads the first bytes of a Blob only', async () => {
    expect(await peekSize(new Blob([jpeg(1200, 900) as BlobPart]))).toEqual({ w: 1200, h: 900 });
    expect(await peekSize(new Blob(['not a picture']))).toBeNull();
  });
});
