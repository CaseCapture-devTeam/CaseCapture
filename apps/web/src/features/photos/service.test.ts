import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase, saveCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { hashBlob } from './dhash';
import { isBusy } from '@/app/busy';
import { addPhotos, deletePhoto, recategorize, reorderPhotos, replacePhotoImage, restorePhoto, setPhotoCategory, setPhotoCover } from './service';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async () => ({
    blob: { full: true } as unknown as Blob,
    thumb: { thumb: true } as unknown as Blob,
    mime: 'image/jpeg',
    w: 100,
    h: 80,
    stats: null,
    features: [1, 2, 3],
  })),
}));
// the sorter's engines (face finder, picture fingerprint) are tested apart (sorter/*.test.ts, service.sorter.test.ts)
vi.mock('./sorter/faceDetect', () => ({ faceCheck: () => ({ check: async () => null, warm: () => undefined }) }));
vi.mock('./sorter/embedPhoto', () => ({ photoEmbedder: () => ({ embed: async () => null, warm: () => undefined }) }));
vi.mock('./sorter/share', () => ({ loadSharedModel: async () => null, enqueueExample: async () => false }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn() }));

const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}`, category: 'extraoral', order: n, cover: false, w: 1, h: 1,
  blob: { full: true } as unknown as Blob, thumb: { n } as unknown as Blob, mime: 'image/jpeg', createdAt: 100, updatedAt: 100, ...over,
});

let userId: string;
let n = 0;
let clock = 1_000_000;
beforeEach(async () => {
  userId = `photo-service-${++n}`;
  await openUserDb(userId);
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 10));
  vi.mocked(hashBlob).mockReset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

async function caseWithPhotos(count = 3, caseUpdatedAt = 500) {
  const c = { ...blankCase(getSpecialty('endo')), updatedAt: caseUpdatedAt };
  await db.cases.put(c);
  await db.photos.bulkPut(Array.from({ length: count }, (_, i) => photo(c.id, i)));
  return c;
}
const caseStamp = async (id: string) => (await db.cases.get(id))!.updatedAt;

describe('adding photos', () => {
  const files = [new File(['x'], 'a.jpg', { type: 'image/jpeg' })];

  it('stores the fingerprint of the original thumbnail with the photo, stamps it, and moves the case forward', async () => {
    vi.mocked(hashBlob).mockResolvedValue('abcdefabcdefabcd');
    const c = await caseWithPhotos(0);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), files);
    const stored = (await db.photos.get(added!.id))!;
    expect(stored.hash).toBe('abcdefabcdefabcd');
    expect(stored.updatedAt).toBe(stored.createdAt);
    expect(hashBlob).toHaveBeenCalledWith(stored.thumb);
    expect(await caseStamp(c.id)).toBe(stored.updatedAt);
    expect(await caseStamp(c.id)).toBeGreaterThan(500);
  });

  it('counts as a long job while photos come in, and not after (even when one fails)', async () => {
    const seen: boolean[] = [];
    vi.mocked(hashBlob).mockImplementation(async () => {
      seen.push(isBusy());
      return 'abcdefabcdefabcd';
    });
    const c = await caseWithPhotos(0);
    const cats = photoCategoriesFor(getSpecialty(c.specialty));
    const pending = addPhotos(c.id, c.specialty, cats, files);
    expect(isBusy()).toBe(true);
    await pending;
    expect(seen).toEqual([true]);
    expect(isBusy()).toBe(false);
    vi.mocked(hashBlob).mockRejectedValue(new Error('boom'));
    await addPhotos(c.id, c.specialty, cats, files);
    expect(isBusy()).toBe(false);
  });

  it('stores no fingerprint when this browser cannot read the picture', async () => {
    vi.mocked(hashBlob).mockResolvedValue(null);
    const c = await caseWithPhotos(0);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), files);
    const stored = (await db.photos.get(added!.id))!;
    expect('hash' in stored).toBe(false);
    expect(stored.updatedAt).toBeGreaterThan(0);
  });

  it('puts the photos in the category it is told to, with no sorter guess, and ignores a category the specialty does not have', async () => {
    vi.mocked(hashBlob).mockResolvedValue(null);
    const c = await caseWithPhotos(0);
    const cats = photoCategoriesFor(getSpecialty(c.specialty));
    const [forced] = await addPhotos(c.id, c.specialty, cats, files, undefined, { category: 'steps' });
    expect(forced!.category).toBe('steps');
    expect((await db.photos.get(forced!.id))!.autoCategory).toBeUndefined();
    const [free] = await addPhotos(c.id, c.specialty, cats, files, undefined, { category: 'no-such-category' });
    expect(free!.category).not.toBe('no-such-category');
    expect(free!.autoCategory).toBe(free!.category);
  });
});

describe('changing photos leaves a mark on the photo and on its case', () => {
  it('moving to another category (with and without learning a correction)', async () => {
    const c = await caseWithPhotos();
    const p0 = (await db.photos.get(`${c.id}-p0`))!;
    await recategorize({ ...p0, autoCategory: 'extraoral' }, 'intraoral', c.specialty, photoCategoriesFor(getSpecialty(c.specialty)));
    const after = (await db.photos.get(p0.id))!;
    expect(after.category).toBe('intraoral');
    expect(after.updatedAt).toBeGreaterThan(100);
    expect(await caseStamp(c.id)).toBe(after.updatedAt);
    expect(await db.corrections.count()).toBe(1);

    await setPhotoCategory(`${c.id}-p1`, 'intraoral');
    expect((await db.photos.get(`${c.id}-p1`))!.updatedAt).toBeGreaterThan(after.updatedAt!);
    expect(await db.corrections.count()).toBe(1);
  });

  it('recategorizing to the same category changes nothing', async () => {
    const c = await caseWithPhotos();
    const p0 = (await db.photos.get(`${c.id}-p0`))!;
    await recategorize(p0, p0.category, c.specialty);
    expect((await db.photos.get(p0.id))!.updatedAt).toBe(100);
    expect(await caseStamp(c.id)).toBe(500);
  });

  it('cover on and off', async () => {
    const c = await caseWithPhotos();
    await setPhotoCover(`${c.id}-p2`, true);
    const p = (await db.photos.get(`${c.id}-p2`))!;
    expect(p.cover).toBe(true);
    expect(p.updatedAt).toBeGreaterThan(100);
    expect(await caseStamp(c.id)).toBe(p.updatedAt);
  });

  it('reordering stamps only the photos that moved', async () => {
    const c = await caseWithPhotos(3);
    await reorderPhotos([`${c.id}-p1`, `${c.id}-p0`, `${c.id}-p2`]);
    const rows = await db.photos.orderBy('id').toArray();
    expect(rows.map((p) => p.order)).toEqual([1, 0, 2]);
    expect(rows.map((p) => p.updatedAt! > 100)).toEqual([true, true, false]);
    expect(await caseStamp(c.id)).toBe(rows[0]!.updatedAt);
  });

  it('reordering to the same order changes nothing', async () => {
    const c = await caseWithPhotos(2);
    await reorderPhotos([`${c.id}-p0`, `${c.id}-p1`]);
    expect(await caseStamp(c.id)).toBe(500);
  });

  it('replacing the picture stamps it but keeps the original fingerprint', async () => {
    const c = await caseWithPhotos(1);
    await db.photos.update(`${c.id}-p0`, { hash: 'abcdefabcdefabcd' });
    await replacePhotoImage(`${c.id}-p0`, { b: 1 } as never, { t: 1 } as never, 5, 6, 'image/png');
    const p = (await db.photos.get(`${c.id}-p0`))!;
    expect(p).toMatchObject({ w: 5, h: 6, mime: 'image/png', hash: 'abcdefabcdefabcd' });
    expect(p.updatedAt).toBeGreaterThan(100);
    expect(await caseStamp(c.id)).toBe(p.updatedAt);
  });

  it('a case is only ever moved forward, never back', async () => {
    const c = await caseWithPhotos(1, 9_000_000_000);
    await setPhotoCover(`${c.id}-p0`, true);
    expect(await caseStamp(c.id)).toBe(9_000_000_000);
  });

  it('works on a photo that no longer exists without error', async () => {
    await setPhotoCover('nope', true);
    await setPhotoCategory('nope', 'x');
    await deletePhoto('nope');
    await reorderPhotos(['nope']);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('the editor can still save its own (older) copy of the case afterwards, and its stamp is later than the photo change', async () => {
    const c = await caseWithPhotos(1);
    const inMemory = structuredClone((await db.cases.get(c.id))!);
    await setPhotoCover(`${c.id}-p0`, true);
    const photoChange = await caseStamp(c.id);
    inMemory.patient.name = 'Typed after the cover change';
    await saveCase(inMemory);
    const saved = (await db.cases.get(c.id))!;
    expect(saved.patient.name).toBe('Typed after the cover change');
    expect(saved.updatedAt).toBeGreaterThan(photoChange);
    expect((await db.photos.get(`${c.id}-p0`))!.cover).toBe(true);
  });
});

describe('deleting and undoing', () => {
  it('delete leaves a tombstone newer than the photo and moves the case forward', async () => {
    const c = await caseWithPhotos();
    await deletePhoto(`${c.id}-p1`);
    expect(await db.photos.get(`${c.id}-p1`)).toBeUndefined();
    const t = (await db.tombstones.get(`photo:${c.id}-p1`))!;
    expect(t).toMatchObject({ kind: 'photo', refId: `${c.id}-p1`, caseId: c.id });
    expect(t.at).toBeGreaterThan(100);
    expect(await caseStamp(c.id)).toBe(t.at);
    expect(await db.photos.count()).toBe(2);
  });

  it('undo puts the photo back with a newer stamp and removes the tombstone', async () => {
    const c = await caseWithPhotos();
    const p = (await db.photos.get(`${c.id}-p1`))!;
    await deletePhoto(p.id);
    const t = (await db.tombstones.get(`photo:${p.id}`))!;
    await restorePhoto(p);
    const back = (await db.photos.get(p.id))!;
    expect(back.updatedAt).toBeGreaterThan(t.at);
    expect(back.name).toBe(p.name);
    expect(await db.tombstones.count()).toBe(0);
  });
});
