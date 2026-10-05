import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureCase } from './preview/fixtures';
import { buildContext } from './context';

const shrink = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/features/photos/shrink', async (orig) => ({ ...(await orig<typeof import('@/features/photos/shrink')>()), shrinkImage: (...a: unknown[]) => shrink.fn(...a) }));

beforeEach(() => {
  shrink.fn.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['logo']) })));
});
afterEach(() => vi.unstubAllGlobals());

describe('buildContext: pictures made smaller for a shared page', () => {
  it('leaves pictures exactly as they are when no size is asked for (every other export)', async () => {
    const f = fixtureCase('endo', { photoCount: 3 });
    const ctx = await buildContext(f.c, f.sp, f.photos);
    expect(shrink.fn).not.toHaveBeenCalled();
    expect(ctx.photos.map((p) => [p.w, p.h])).toEqual(f.photos.map((p) => [p.w, p.h]));
  });

  it('asks for the size and quality given (default quality 0.72) and keeps the new dimensions', async () => {
    const f = fixtureCase('endo', { photoCount: 2 });
    shrink.fn.mockResolvedValue({ blob: new Blob(['small'], { type: 'image/jpeg' }), w: 1024, h: 768 });
    const ctx = await buildContext(f.c, f.sp, f.photos, { photoMax: 1024 });
    expect(shrink.fn).toHaveBeenCalledTimes(2);
    expect(shrink.fn.mock.calls[0]!.slice(1)).toEqual([1024, 0.72]);
    expect(ctx.photos.every((p) => p.w === 1024 && p.h === 768 && p.dataUrl.startsWith('data:image/jpeg;base64,'))).toBe(true);
    await buildContext(f.c, f.sp, f.photos, { photoMax: 800, photoQuality: 0.5 });
    expect(shrink.fn.mock.calls.at(-1)!.slice(1)).toEqual([800, 0.5]);
  });

  it('a picture that cannot be made smaller is used as it is, not dropped', async () => {
    const f = fixtureCase('endo', { photoCount: 2 });
    shrink.fn.mockResolvedValue(null);
    const ctx = await buildContext(f.c, f.sp, f.photos, { photoMax: 1024 });
    expect(ctx.photos).toHaveLength(2);
    expect(ctx.photos.map((p) => [p.w, p.h])).toEqual(f.photos.map((p) => [p.w, p.h]));
    expect(ctx.photos[0]!.dataUrl).toMatch(/^data:/);
  });
});
