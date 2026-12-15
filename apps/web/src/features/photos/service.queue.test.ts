import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { importIdle } from './importQueue';
import { addPhotos } from './service';

const h = vi.hoisted(() => ({ active: 0, peak: 0, order: [] as string[], failName: '' }));
vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async (f: File) => {
    h.active++;
    h.peak = Math.max(h.peak, h.active);
    h.order.push(f.name);
    // the first photos take longest: the stored order must still be the order the photos were given in
    await new Promise((r) => setTimeout(r, f.name === 'p0.jpg' ? 30 : 5));
    h.active--;
    if (f.name === h.failName) throw new Error('cannot decode');
    return { blob: { full: true } as unknown as Blob, thumb: { thumb: f.name } as unknown as Blob, mime: 'image/jpeg', w: 100, h: 80, stats: null, features: [1, 2, 3] };
  }),
}));
const sorter = vi.hoisted(() => ({ embed: vi.fn(async () => null), warm: vi.fn() }));
vi.mock('./sorter/faceDetect', () => ({ faceCheck: () => ({ check: async () => null, warm: () => undefined }) }));
vi.mock('./sorter/embedPhoto', () => ({ photoEmbedder: () => ({ embed: sorter.embed, warm: sorter.warm }) }));
vi.mock('./sorter/share', () => ({ loadSharedModel: async () => null, enqueueExample: async () => false }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => null) }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-queue-${++n}`;
  await openUserDb(userId);
  h.active = 0;
  h.peak = 0;
  h.order = [];
  h.failName = '';
  sorter.embed.mockClear();
});
afterEach(async () => {
  Reflect.deleteProperty(navigator, 'deviceMemory');
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const files = (count: number) => Array.from({ length: count }, (_, i) => new File(['x'], `p${i}.jpg`, { type: 'image/jpeg' }));
async function run(count: number, onProgress?: (d: number, t: number) => void) {
  const c = blankCase(getSpecialty('endo'));
  await db.cases.put(c);
  return addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), files(count), onProgress);
}

describe('bringing photos in: a couple at a time', () => {
  it('never makes more than two photos at once, keeps the order the photos were given in, and reports progress for each', async () => {
    const progress: number[] = [];
    const out = await run(9, (d) => progress.push(d));
    expect(h.peak).toBe(2);
    expect(out.map((p) => p.name)).toEqual(Array.from({ length: 9 }, (_, i) => `p${i}.jpg`));
    expect(out.map((p) => p.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(importIdle()).toBe(true);
  });

  it('one at a time on a device with 4 GB or less, and the picture fingerprint model is left alone there', async () => {
    Object.defineProperty(navigator, 'deviceMemory', { value: 4, configurable: true });
    await run(5);
    expect(h.peak).toBe(1);
    expect(sorter.embed).not.toHaveBeenCalled();
  });

  it('a photo that cannot be made does not stall the others', async () => {
    h.failName = 'p2.jpg';
    const progress: number[] = [];
    const out = await run(6, (d) => progress.push(d));
    expect(out.map((p) => p.name)).toEqual(['p0.jpg', 'p1.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg']);
    expect(progress).toHaveLength(6);
    expect(importIdle()).toBe(true);
  });

  it('on a larger device the fingerprint model is used as before', async () => {
    Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
    await run(2);
    expect(sorter.embed).toHaveBeenCalledTimes(2);
  });
});
