import { beforeEach, describe, expect, it, vi } from 'vitest';

const proc = vi.hoisted(() => ({ decode: vi.fn(), dims: vi.fn(), drawResized: vi.fn() }));
vi.mock('./process', () => proc);

import { shrinkDataUrl, shrinkImage } from './shrink';

const bytes = (n: number) => new Uint8Array(n).fill(65);
const toDataUrl = (b: Uint8Array, type: string) => `data:${type};base64,${btoa(String.fromCharCode(...b))}`;

beforeEach(() => {
  proc.decode.mockReset().mockResolvedValue({ width: 4000, height: 3000 });
  proc.dims.mockReset().mockImplementation((s: { width: number; height: number }) => ({ w: s.width, h: s.height }));
  proc.drawResized.mockReset().mockResolvedValue({ blob: new Blob(['x'], { type: 'image/jpeg' }), w: 1024, h: 768 });
});

describe('shrinkImage', () => {
  it('re-draws a big picture at the given size, type and quality', async () => {
    const out = await shrinkImage(new Blob(['big'], { type: 'image/jpeg' }), 1024, 0.72);
    expect(out).toMatchObject({ w: 1024, h: 768 });
    expect(proc.drawResized).toHaveBeenCalledWith(expect.anything(), 1024, 'image/jpeg', 0.72);
  });

  it('keeps a JPEG that is already small enough', async () => {
    proc.decode.mockResolvedValue({ width: 900, height: 600 });
    const blob = new Blob(['small'], { type: 'image/jpeg' });
    const out = await shrinkImage(blob, 1024, 0.72);
    expect(out?.blob).toBe(blob);
    expect(proc.drawResized).not.toHaveBeenCalled();
  });

  it('answers null (never throws) when the picture cannot be read', async () => {
    proc.decode.mockRejectedValue(new Error('Cannot decode image'));
    expect(await shrinkImage(new Blob(['x']), 1024, 0.72)).toBeNull();
    proc.decode.mockResolvedValue({ width: 4000, height: 3000 });
    proc.drawResized.mockRejectedValue(new Error('encode failed'));
    expect(await shrinkImage(new Blob(['x']), 1024, 0.72)).toBeNull();
  });

  it('closes a decoded bitmap', async () => {
    const close = vi.fn();
    proc.decode.mockResolvedValue({ width: 4000, height: 3000, close });
    await shrinkImage(new Blob(['x'], { type: 'image/jpeg' }), 1024, 0.72);
    expect(close).toHaveBeenCalled();
  });
});

describe('shrinkDataUrl (the clinic logo)', () => {
  it('shrinks a big logo to 256 px as PNG when that is smaller', async () => {
    proc.drawResized.mockResolvedValue({ blob: new Blob(['tiny'], { type: 'image/png' }), w: 256, h: 128 });
    const big = toDataUrl(bytes(5000), 'image/png');
    const out = await shrinkDataUrl(big, 256);
    expect(proc.drawResized).toHaveBeenCalledWith(expect.anything(), 256, 'image/png', 0.9);
    expect(out).not.toBe(big);
    expect(out.length).toBeLessThan(big.length);
  });

  it('returns the original when it is already small, empty, not a data URL, or cannot be shrunk', async () => {
    proc.decode.mockResolvedValue({ width: 200, height: 100 });
    const small = toDataUrl(bytes(50), 'image/png');
    expect(await shrinkDataUrl(small, 256)).toBe(small);
    expect(await shrinkDataUrl('', 256)).toBe('');
    expect(await shrinkDataUrl('https://x.test/logo.png', 256)).toBe('https://x.test/logo.png');
    proc.decode.mockRejectedValue(new Error('no'));
    const big = toDataUrl(bytes(500), 'image/png');
    expect(await shrinkDataUrl(big, 256)).toBe(big);
  });
});
