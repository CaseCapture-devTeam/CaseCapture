import { describe, expect, it, vi } from 'vitest';
import { changedShare, dHashFromGray, hamming, hasNearMatch, hashPhotos, hashPhotosDetailed, photosReplaced } from './dhash';

/** A 9x8 grey picture from a function of (x, y). */
const picture = (f: (x: number, y: number) => number) => Array.from({ length: 72 }, (_, i) => f(i % 9, Math.floor(i / 9)));

const gradientRight = picture((x) => x * 20); // brightens to the right: every bit is 0
const gradientLeft = picture((x) => 200 - x * 20); // darkens to the right: every bit is 1

describe('dHashFromGray', () => {
  it('gives 16 hex characters and one bit per "brighter than the right neighbour"', () => {
    expect(dHashFromGray(gradientRight)).toBe('0000000000000000');
    expect(dHashFromGray(gradientLeft)).toBe('ffffffffffffffff');
    expect(dHashFromGray(picture((x, y) => ((x + y) % 2 === 0 ? 200 : 50)))).toMatch(/^[0-9a-f]{16}$/);
  });
  it('is the same after a brightness change or small noise, and different for a different picture', () => {
    const base = picture((x, y) => 100 + ((x * 37 + y * 91) % 120));
    const brighter = base.map((v) => v + 15);
    const noisy = base.map((v, i) => v + (i % 3) * 0.4);
    expect(hamming(dHashFromGray(base), dHashFromGray(brighter))).toBe(0);
    expect(hamming(dHashFromGray(base), dHashFromGray(noisy))).toBeLessThanOrEqual(2);
    expect(hamming(dHashFromGray(gradientRight), dHashFromGray(gradientLeft))).toBe(64);
  });
  it('needs all 72 values', () => {
    expect(() => dHashFromGray([1, 2, 3])).toThrow();
  });
});

describe('hamming', () => {
  it('counts differing bits', () => {
    expect(hamming('0000000000000000', '0000000000000000')).toBe(0);
    expect(hamming('0000000000000000', '0000000000000001')).toBe(1);
    expect(hamming('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hamming('f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f')).toBe(64);
    expect(hamming('00000000000000ff', '0000000000000000')).toBe(8);
  });
  it('is never close for a malformed hash', () => {
    expect(hamming('abc', '0000000000000000')).toBe(Number.POSITIVE_INFINITY);
    expect(hamming('zzzzzzzzzzzzzzzz', '0000000000000000')).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('near match and the replaced-photos decision', () => {
  const A = '0000000000000000';
  const near = '00000000000003ff'; // 10 bits away
  const far = '00000000000007ff'; // 11 bits away
  it('a match is at most 10 bits away', () => {
    expect(hamming(A, near)).toBe(10);
    expect(hasNearMatch(near, [A])).toBe(true);
    expect(hasNearMatch(far, [A])).toBe(false);
    expect(hasNearMatch(A, [])).toBe(false);
  });
  const stored = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f'];
  it('measures the share of current photos without a match', () => {
    expect(changedShare(stored, stored)).toBe(0);
    expect(changedShare(['0000000000000000', 'aaaaaaaaaaaaaaaa'], stored)).toBe(0.5);
    expect(changedShare([], stored)).toBe(0);
    expect(changedShare(stored, [])).toBe(0);
  });
  it('flags a case when at least the threshold share was replaced (fixes and extra shots stay free)', () => {
    const fix = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '5a5a5a5a5a5a5a5a']; // 1 of 4 replaced = 25%
    const half = ['0000000000000000', 'ffffffffffffffff', '5a5a5a5a5a5a5a5a', '3c3c3c3c3c3c3c3c']; // 2 of 4 = 50%
    const extra = [...stored, '5a5a5a5a5a5a5a5a']; // one added photo of five = 20%
    expect(photosReplaced(fix, stored, 50)).toBe(false);
    expect(photosReplaced(extra, stored, 50)).toBe(false);
    expect(photosReplaced(half, stored, 50)).toBe(true); // exactly the threshold counts
    expect(photosReplaced(half, stored, 51)).toBe(false);
    expect(photosReplaced(fix, stored, 25)).toBe(true);
  });
  it('never judges when there is nothing to compare', () => {
    expect(photosReplaced([], stored, 50)).toBe(false);
    expect(photosReplaced(stored, [], 50)).toBe(false);
  });
});

describe('hashPhotos prefers the stored fingerprint', () => {
  const STORED = 'abcdefabcdefabcd';
  const blobOf = (size: number) => ({ size }) as unknown as Blob;

  it('a photo with a stored hash reports it, even when its thumbnail changed later, without reading any picture', async () => {
    const read = vi.fn();
    vi.stubGlobal('createImageBitmap', read);
    try {
      expect(await hashPhotos([{ id: 'p-stored', thumb: blobOf(10), hash: STORED }])).toEqual([STORED]);
      // The same photo after its thumbnail was replaced by a different (bigger) one: still the stored fingerprint.
      expect(await hashPhotos([{ id: 'p-stored', thumb: blobOf(999), hash: STORED }])).toEqual([STORED]);
      expect(read).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a malformed stored hash is ignored and the thumbnail is read instead; photos without one are read once and remembered', async () => {
    // A fake browser: every picture decodes, and the 72x64 canvas gets a left-to-right darkening gradient (all 64 bits set).
    const W = 72;
    const H = 64;
    const px = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.fill(255 - x * 3, (y * W + x) * 4, (y * W + x) * 4 + 4);
    const decode = vi.fn(async () => ({ close() {} }));
    vi.stubGlobal('createImageBitmap', decode);
    const ctx = { drawImage() {}, getImageData: () => ({ data: px }), imageSmoothingEnabled: true, imageSmoothingQuality: 'high' };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    try {
      expect(await hashPhotos([{ id: 'p-old', thumb: blobOf(5) }])).toEqual(['ffffffffffffffff']);
      expect(await hashPhotos([{ id: 'p-old', thumb: blobOf(5) }])).toEqual(['ffffffffffffffff']);
      expect(decode).toHaveBeenCalledTimes(1); // the second call came from memory
      expect(await hashPhotos([{ id: 'p-bad', thumb: blobOf(6), hash: 'not-a-hash' }])).toEqual(['ffffffffffffffff']);
      expect(decode).toHaveBeenCalledTimes(2);
      // Mixed list keeps the order; a photo whose picture cannot be read is left out.
      expect(await hashPhotos([{ id: 'p-stored', thumb: blobOf(1), hash: STORED }, { id: 'p-old', thumb: blobOf(5) }])).toEqual([STORED, 'ffffffffffffffff']);
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe('hashPhotosDetailed does not remember a failure to READ a picture', () => {
  const bytes = (ok: boolean) => ({ size: 7, slice: () => ({ arrayBuffer: () => (ok ? Promise.resolve(new ArrayBuffer(1)) : Promise.reject(new Error('NotReadableError'))) }) }) as unknown as Blob;
  const grey = () => {
    const px = new Uint8ClampedArray(72 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 72; x++) px.fill(255 - x * 3, (y * 72 + x) * 4, (y * 72 + x) * 4 + 4);
    return { drawImage() {}, getImageData: () => ({ data: px }), imageSmoothingEnabled: true, imageSmoothingQuality: 'high' };
  };

  it('a picture that reads fine but cannot be turned into a hash is remembered as such (no reading it again)', async () => {
    const decode = vi.fn(async () => {
      throw new Error('cannot decode');
    });
    vi.stubGlobal('createImageBitmap', decode);
    try {
      const photo = { id: 'p-undecodable', thumb: bytes(true) };
      expect(await hashPhotosDetailed([photo])).toEqual({ hashes: [], readFailures: 0 });
      expect(await hashPhotosDetailed([photo])).toEqual({ hashes: [], readFailures: 0 });
      expect(decode).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a picture whose bytes cannot be read is counted, left out, and NOT remembered: when the device reads again, it gets its hash', async () => {
    let stuck = true;
    const decode = vi.fn(async () => {
      if (stuck) throw new Error('The source image cannot be decoded');
      return { close() {} };
    });
    vi.stubGlobal('createImageBitmap', decode);
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(grey() as never);
    try {
      expect(await hashPhotosDetailed([{ id: 'p-stuck', thumb: bytes(false) }])).toEqual({ hashes: [], readFailures: 1 });
      expect(await hashPhotos([{ id: 'p-stuck', thumb: bytes(false) }])).toEqual([]);
      stuck = false;
      expect(await hashPhotosDetailed([{ id: 'p-stuck', thumb: bytes(true) }])).toEqual({ hashes: ['ffffffffffffffff'], readFailures: 0 });
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('a photo with a stored fingerprint is never read, so a stuck device cannot cut its fingerprint out', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    try {
      expect(await hashPhotosDetailed([{ id: 'p-has', thumb: bytes(false), hash: 'abcdefabcdefabcd' }])).toEqual({ hashes: ['abcdefabcdefabcd'], readFailures: 0 });
      expect(decode).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
