import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeAtMost } from './process';

/** A JPEG header only (start marker + frame header), enough for the size to be read. */
function jpegHeader(w: number, h: number): Blob {
  const b = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  return new Blob([b as BlobPart], { type: 'image/jpeg' });
}

const bitmap = (width: number, height: number) => ({ width, height, close: vi.fn() });

afterEach(() => vi.unstubAllGlobals());

describe('decodeAtMost: a big photo is decoded straight to the size needed', () => {
  it('asks the browser for the smaller size (the whole picture is never held), keeping the picture shape', async () => {
    const make = vi.fn(async (_f: Blob, o?: { resizeWidth?: number; resizeHeight?: number }) => bitmap(o?.resizeWidth ?? 0, o?.resizeHeight ?? 0));
    vi.stubGlobal('createImageBitmap', make);
    const src = (await decodeAtMost(jpegHeader(4000, 3000), 2560)) as { width: number; height: number };
    expect(make).toHaveBeenCalledTimes(1);
    expect(make.mock.calls[0]![1]).toMatchObject({ resizeWidth: 2560, resizeHeight: 1920, resizeQuality: 'high', imageOrientation: 'from-image' });
    expect([src.width, src.height]).toEqual([2560, 1920]);
  });

  it('a portrait photo is limited on its height', async () => {
    const make = vi.fn(async (_f: Blob, o?: { resizeWidth?: number; resizeHeight?: number }) => bitmap(o?.resizeWidth ?? 0, o?.resizeHeight ?? 0));
    vi.stubGlobal('createImageBitmap', make);
    await decodeAtMost(jpegHeader(3000, 4000), 1600);
    expect(make.mock.calls[0]![1]).toMatchObject({ resizeWidth: 1200, resizeHeight: 1600 });
  });

  it('a photo that is already small is decoded the plain way (no resize options)', async () => {
    const make = vi.fn(async () => bitmap(1200, 900));
    vi.stubGlobal('createImageBitmap', make);
    await decodeAtMost(jpegHeader(1200, 900), 2560);
    expect(make).toHaveBeenCalledTimes(1);
    expect((make.mock.calls[0] as unknown[])[1]).toEqual({ imageOrientation: 'from-image' });
  });

  it('a result with the wrong shape (a browser that resizes before it turns the picture) is thrown away and decoded plainly', async () => {
    const squashed = bitmap(1920, 2560);
    const plain = bitmap(4000, 3000);
    const make = vi.fn(async (_f: Blob, o?: { resizeWidth?: number }) => (o?.resizeWidth ? squashed : plain));
    vi.stubGlobal('createImageBitmap', make);
    const out = await decodeAtMost(jpegHeader(4000, 3000), 2560);
    expect(squashed.close).toHaveBeenCalled();
    expect(out).toBe(plain);
  });

  it('a browser that cannot resize while decoding falls back to the plain decode', async () => {
    const plain = bitmap(4000, 3000);
    const make = vi.fn(async (_f: Blob, o?: { resizeWidth?: number }) => {
      if (o?.resizeWidth) throw new Error('resize options not supported');
      return plain;
    });
    vi.stubGlobal('createImageBitmap', make);
    expect(await decodeAtMost(jpegHeader(4000, 3000), 2560)).toBe(plain);
  });
});
