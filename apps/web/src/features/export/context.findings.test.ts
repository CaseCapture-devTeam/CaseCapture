import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContext, buildLivePreviewContext, buildPreviewContext } from './context';
import { fakeThumbs, findingPhotoCase, fixtureCase } from './preview/fixtures';

vi.setConfig({ testTimeout: 60000 });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
});
afterEach(() => vi.unstubAllGlobals());

describe('the findings with pictures in the real export context and the live preview one', () => {
  it('buildContext lists them like the preview does, drops a link to a photo in "Don\'t use" or one that is gone, and keeps the bucket rule', async () => {
    const f = findingPhotoCase('ortho', { plan: [2, 1], loose: 1 });
    f.photos.find((p) => p.id === 'fp1')!.category = 'unused'; // "Don't use": not in the file, so its link is dead
    f.photos = f.photos.filter((p) => p.id !== 'fp2'); // deleted
    const real = await buildContext(f.c, f.sp, f.photos);
    expect(real.findings!.map((x) => x.photos.map((p) => p.id))).toEqual([['fp0']]);
    expect(real.photos.some((p) => p.id === 'fp1')).toBe(false);
    const preview = buildPreviewContext(f.c, f.sp, f.photos);
    expect(preview.findings).toEqual(real.findings);
  });

  it('the live preview keeps the findings, whose pictures take their thumbnails', () => {
    const f = findingPhotoCase('ortho', { plan: [2] });
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    expect(ctx.findings![0]!.photos.map((p) => ctx.photos.find((q) => q.id === p.id)!.dataUrl)).toEqual(['blob:thumb-fp0', 'blob:thumb-fp1']);
  });

  it('a case with no linked picture has no `findings` key in either context', async () => {
    const f = fixtureCase('ortho');
    expect('findings' in (await buildContext(f.c, f.sp, f.photos))).toBe(false);
    expect('findings' in buildPreviewContext(f.c, f.sp, f.photos)).toBe(false);
  });
});
