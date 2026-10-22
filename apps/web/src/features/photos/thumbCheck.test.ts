import { describe, expect, it } from 'vitest';
import { blobLooksWhole, bytesLookWhole, wholeOrNull } from './thumbCheck';

const jpegBytes = (n: number, ending: number[] = [0xff, 0xd9]) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(n).fill(7), ...ending]);
const blob = (b: Uint8Array) => new Blob([b as BlobPart]);

describe('is a picture file whole?', () => {
  it('a JPEG with both markers is whole, also with zero padding after the end marker', async () => {
    expect(await blobLooksWhole(blob(jpegBytes(100)))).toBe(true);
    expect(await blobLooksWhole(blob(jpegBytes(100, [0xff, 0xd9, 0, 0, 0])))).toBe(true);
  });

  it('a JPEG cut short (no end marker) is not whole', async () => {
    expect(await blobLooksWhole(blob(jpegBytes(100, [1, 2, 3])))).toBe(false);
    expect(await wholeOrNull(blob(jpegBytes(100, [1, 2, 3])))).toBeNull();
  });

  it('a PNG must end with its IEND chunk', async () => {
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const iend = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
    expect(await blobLooksWhole(blob(new Uint8Array([...head, ...new Array(50).fill(1), ...iend])))).toBe(true);
    expect(await blobLooksWhole(blob(new Uint8Array([...head, ...new Array(50).fill(1)])))).toBe(false);
  });

  it('a WebP must be as long as its header says', () => {
    const riff = (declared: number, extra: number) => new Uint8Array([0x52, 0x49, 0x46, 0x46, declared & 255, declared >> 8, 0, 0, 0x57, 0x45, 0x42, 0x50, ...new Array(extra).fill(0)]);
    const whole = riff(100, 100 - 4);
    expect(bytesLookWhole(whole.slice(0, 16), whole.slice(-16), whole.length)).toBe(true);
    const cut = riff(100, 20);
    expect(bytesLookWhole(cut.slice(0, 16), cut.slice(-16), cut.length)).toBe(false);
  });

  it('an empty file is not whole, and a file of a kind it does not know is not judged', async () => {
    expect(await blobLooksWhole(new Blob([]))).toBe(false);
    expect(await blobLooksWhole(null)).toBe(false);
    expect(await blobLooksWhole(new Blob(['thumb']))).toBe(true);
  });
});
