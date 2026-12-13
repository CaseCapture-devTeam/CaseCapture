import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase, journeyCase } from './preview/fixtures';
import { buildContext, buildPreviewContext } from './context';

const probe = vi.hoisted(() => ({ active: 0, maxActive: 0, order: [] as string[] }));
vi.mock('@/features/photos/service', async (orig) => ({
  ...(await orig<typeof import('@/features/photos/service')>()),
  // A slow, observable stand-in for turning a picture into base64: how many run at the same moment, and which.
  blobToDataUrl: async (b: Blob) => {
    const what = await b.text();
    // only the case's photos are watched (the two small wordmark pictures are read next to each other, on purpose)
    if (!what.startsWith('ph')) return 'data:image/png;base64,logo';
    probe.active++;
    probe.maxActive = Math.max(probe.maxActive, probe.active);
    probe.order.push(what);
    await new Promise((r) => setTimeout(r, 5));
    probe.active--;
    return `data:image/jpeg;base64,${probe.order.length}`;
  },
}));

beforeEach(() => {
  probe.active = 0;
  probe.maxActive = 0;
  probe.order = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['logo']) })));
});
afterEach(() => vi.unstubAllGlobals());

/** A case whose photos all carry their own id as their content, so the test can tell which were encoded. */
function caseWithPhotos(categories: string[]) {
  const f = fixtureCase('endo', { photoCount: categories.length });
  f.photos.forEach((p, i) => {
    p.category = categories[i]!;
    p.cover = false;
    p.blob = new Blob([p.id]);
  });
  f.c.heroId = null;
  f.c.beforeIds = [];
  f.c.afterIds = [];
  return f;
}

describe('building the export context uses little memory', () => {
  it('turns pictures into text one at a time, in order', async () => {
    const f = caseWithPhotos(['x', 'x', 'x', 'x', 'x']);
    const real = photoCategoriesFor(f.sp).filter((c) => !['unused', 'profile', 'steps'].includes(c.id));
    f.photos.forEach((p, i) => (p.category = real[i % real.length]!.id));
    // the order of the list is by `order`, not by position: shuffle the array
    const shuffled = [f.photos[3]!, f.photos[0]!, f.photos[4]!, f.photos[1]!, f.photos[2]!];
    const ctx = await buildContext(f.c, f.sp, shuffled);
    expect(ctx.photos).toHaveLength(5);
    expect(probe.maxActive).toBe(1);
    expect(probe.order).toEqual(['ph0', 'ph1', 'ph2', 'ph3', 'ph4']);
  });

  it('skips photos in "Don\'t use" and photos of a category the specialty does not have', async () => {
    const f = caseWithPhotos(['unused', 'no-such-category', 'unused']);
    const ctx = await buildContext(f.c, f.sp, f.photos);
    expect(ctx.photos).toHaveLength(0);
    expect(probe.order).toEqual([]);
  });

  it('still encodes an unused photo that the case names: the cover strip, the hero, or the before / after pair', async () => {
    const f = caseWithPhotos(['unused', 'unused', 'unused', 'unused', 'unused']);
    f.photos[1]!.cover = true;
    f.c.heroId = 'ph2';
    f.c.beforeIds = ['ph3'];
    f.c.afterIds = ['ph4'];
    const ctx = await buildContext(f.c, f.sp, f.photos);
    expect(ctx.photos.map((p) => p.id)).toEqual(['ph1', 'ph2', 'ph3', 'ph4']);
    expect(probe.order).toEqual(['ph1', 'ph2', 'ph3', 'ph4']);
    expect(ctx.photos.find((p) => p.id === 'ph1')!.cover).toBe(true);
  });

  it('keeps what the files show: photos of real categories come through with their category', async () => {
    const f = caseWithPhotos(['unused', 'unused', 'unused', 'unused', 'unused']);
    const real = photoCategoriesFor(f.sp).filter((c) => !['unused', 'profile', 'steps'].includes(c.id));
    f.photos[1]!.category = real[0]!.id;
    f.photos[3]!.category = real[1]!.id;
    const ctx = await buildContext(f.c, f.sp, f.photos);
    expect(ctx.photos.map((p) => [p.id, p.category])).toEqual([
      ['ph1', real[0]!.id],
      ['ph3', real[1]!.id],
    ]);
  });
});

describe('the treatment journey in the export context', () => {
  it('is derived with the resolved specialty, and the phases follow it (the real context and the preview one agree)', async () => {
    const f = journeyCase('ortho', { stages: 4 });
    f.photos = [];
    const real = await buildContext(f.c, f.sp, f.photos);
    expect(real.journey.started).toBe(true);
    expect(real.phases.map((p) => p.kind)).toEqual(['phase', 'phase', 'phase', 'added']);
    expect(real.phases).toEqual(buildPreviewContext(f.c, f.sp, f.photos).phases);
    expect(real.journey).toEqual(buildPreviewContext(f.c, f.sp, f.photos).journey);
  });

  it('reads as not started when the owner switched the journey off, and the phases are the old ones', async () => {
    const f = journeyCase('ortho', { stages: 4 });
    f.photos = [];
    const off = await buildContext(f.c, f.sp, f.photos, { journey: false });
    expect(off.journey.started).toBe(false);
    expect(off.journey.stages.every((s) => s.kind === 'phase')).toBe(true);
    expect(off.phases.every((p) => p.kind === 'phase' && p.steps.every((s) => s.status === 'planned'))).toBe(true);
  });
});
