import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { addPhotos, deletePhoto, replacePhotoImage, restorePhoto, setPhotoCategory, updateCompositePhoto } from './service';
import { thumbKey } from './tiny';
import { tinyFields } from './tinyBuild';
import { withTiny } from './tinyStore';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async () => ({ blob: { size: 900 } as unknown as Blob, thumb: { size: 40, type: 'image/jpeg' } as unknown as Blob, mime: 'image/jpeg', w: 100, h: 80, stats: null, features: [1, 2, 3] })),
}));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => 'abcdefabcdefabcd') }));
vi.mock('./health/guard', () => ({ assertReadable: vi.fn(async () => undefined) }));
vi.mock('./tinyBuild', () => ({
  tinyFields: vi.fn(async (row: { thumb: { size: number; type: string }; w: number; h: number }) => ({ tiny: new ArrayBuffer(row.thumb.size), tinyType: row.thumb.type, tinyOf: `${row.thumb.size}:${row.thumb.type}:${row.w}x${row.h}` })),
}));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-service-tiny-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const tinyKeys = (p: object) => Object.keys(p).filter((k) => k.startsWith('tiny'));

describe('the display copy and the photo service', () => {
  it('a photo that is added keeps the copy of its thumbnail in the photoTiny table from the start; the photo row itself holds none', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.put(c);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    const stored = (await db.photos.get(added!.id))!;
    expect(tinyKeys(stored)).toEqual([]);
    expect(stored.updatedAt).toBe(stored.createdAt);
    expect(stored.hash).toBe('abcdefabcdefabcd');
    const copy = (await db.photoTiny.get(added!.id))!;
    expect(copy.bytes.byteLength).toBe(40);
    expect(copy.of).toBe(thumbKey(stored));
    // the photo handed back to the screen carries it in memory
    expect(added!.tiny?.byteLength).toBe(40);
  });

  it('adding still works (without a copy) when the copy cannot be made', async () => {
    vi.mocked(tinyFields).mockResolvedValueOnce(null);
    const c = blankCase(getSpecialty('endo'));
    await db.cases.put(c);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    expect(await db.photos.get(added!.id)).toBeDefined();
    expect(await db.photoTiny.count()).toBe(0);
  });

  const photo = (): PhotoRecord => ({
    id: 'p1', caseId: 'c1', name: 'p', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: { size: 9 } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob,
    mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
  });
  async function seeded() {
    await db.cases.put({ ...blankCase(getSpecialty('endo')), id: 'c1' });
    await db.photos.put(photo());
    await db.photoTiny.put({ id: 'p1', bytes: new ArrayBuffer(5), type: 'image/jpeg', of: '5:image/jpeg:4x3' });
  }

  it('a new picture for a photo (edit, before/after) takes the old copy away', async () => {
    await seeded();
    await replacePhotoImage('p1', { size: 20 } as unknown as Blob, { size: 5, type: 'image/jpeg' } as unknown as Blob, 4, 3, 'image/jpeg');
    expect(await db.photoTiny.get('p1')).toBeUndefined();

    await db.photos.put({ ...photo(), composite: { leftId: 'a', rightId: 'b' } as never });
    await db.photoTiny.put({ id: 'p1', bytes: new ArrayBuffer(5), type: 'image/jpeg', of: 'x' });
    await updateCompositePhoto('p1', { category: 'extraoral', picture: { blob: { size: 8 } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob, w: 4, h: 3, mime: 'image/jpeg' }, composite: { leftId: 'a', rightId: 'b' } as never });
    expect(await db.photoTiny.get('p1')).toBeUndefined();
  });

  it('a rename, move or reorder leaves the copy where it is', async () => {
    await seeded();
    await setPhotoCategory('p1', 'intraoral');
    expect(await db.photoTiny.get('p1')).toBeDefined();
  });

  it('undoing a delete puts the photo back WITHOUT the copy the screen was holding (a loaded photo is never stored with one)', async () => {
    await seeded();
    const [loaded] = await withTiny([(await db.photos.get('p1'))!]);
    expect(loaded!.tiny).toBeDefined();
    await deletePhoto('p1');
    await restorePhoto(loaded!);
    const stored = (await db.photos.get('p1'))!;
    expect(stored).toBeDefined();
    expect(tinyKeys(stored)).toEqual([]);
  });
});
