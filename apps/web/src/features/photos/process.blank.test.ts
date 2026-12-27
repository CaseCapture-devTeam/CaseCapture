import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlankPictureError } from './flat';

// Whether each drawing "came out empty" is decided by this list, one answer per drawing of a full copy or a thumbnail.
const h = vi.hoisted(() => ({ flatAnswers: [] as boolean[], size: { w: 4000, h: 3000 } as { w: number; h: number } | null }));
vi.mock('./flat', async (orig) => ({
  ...(await orig<typeof import('./flat')>()),
  looksFlat: vi.fn(() => h.flatAnswers.shift() ?? false),
}));
vi.mock('./peekSize', () => ({ peekSize: vi.fn(async () => h.size) }));

import { processWithRetry } from './process';

class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    const n = this.width * this.height;
    return { fillStyle: '', imageSmoothingQuality: '', fillRect: vi.fn(), drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(n * 4).fill(128) }) };
  }
  async convertToBlob() {
    return new Blob([new Uint8Array(10)], { type: 'image/jpeg' });
  }
}

const bitmap = (width: number, height: number) => ({ width, height, close: vi.fn() });
const make = vi.fn(async (_f: Blob, o?: { resizeWidth?: number; resizeHeight?: number }) => bitmap(o?.resizeWidth ?? 4000, o?.resizeHeight ?? 3000));
const file = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

beforeEach(() => {
  h.flatAnswers = [];
  h.size = { w: 4000, h: 3000 };
  make.mockClear();
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('createImageBitmap', make);
});
afterEach(() => vi.unstubAllGlobals());

describe('a new photo that comes out empty is made again, and never returned empty', () => {
  it('empty once, fine the second time: the second result is the photo', async () => {
    h.flatAnswers = [true];
    const out = await processWithRetry(file());
    expect(out.blob.size).toBe(10);
    expect(make).toHaveBeenCalledTimes(2);
    // the second try decodes smaller (1600 on the long side)
    expect(make.mock.calls[1]![1]).toMatchObject({ resizeWidth: 1600, resizeHeight: 1200 });
  });

  it('an empty thumbnail is caught too (not only the full copy)', async () => {
    h.flatAnswers = [false, true];
    await processWithRetry(file());
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('empty twice: the third try decodes the plain way (no resizing while decoding) when the picture is small enough to hold whole', async () => {
    h.size = { w: 1600, h: 1200 };
    h.flatAnswers = [true, true];
    await processWithRetry(file());
    expect(make).toHaveBeenCalledTimes(3);
    expect((make.mock.calls[2] as unknown[])[1]).toEqual({ imageOrientation: 'from-image' });
  });

  it('empty three times: refused with BlankPictureError (the caller keeps the original file)', async () => {
    h.size = { w: 1600, h: 1200 };
    h.flatAnswers = [true, true, true];
    await expect(processWithRetry(file())).rejects.toBeInstanceOf(BlankPictureError);
  });

  it('a big picture empty twice is never decoded whole (that would stop the worker on a device short of memory): refused as empty at once', async () => {
    h.flatAnswers = [true, true];
    await expect(processWithRetry(file())).rejects.toBeInstanceOf(BlankPictureError);
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('any other failure is tried once more only, as before (no third try)', async () => {
    const failing = vi.fn(async () => {
      throw new Error('out of memory');
    });
    vi.stubGlobal('createImageBitmap', failing);
    const err = await processWithRetry(file()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BlankPictureError);
    // two tries, each a resized decode then the plain decode it falls back to: 4 calls, never a third try
    expect(failing).toHaveBeenCalledTimes(4);
  });
});
