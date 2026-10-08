import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { addPhotos, replacePhotoImage, updateCompositePhoto } from './service';
import { thumbKey } from './tiny';
import { tinyFields } from './tinyBuild';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({
  processInBackground: vi.fn(async () => ({ blob: { size: 900 } as unknown as Blob, thumb: { size: 40, type: 'image/jpeg' } as unknown as Blob, mime: 'image/jpeg', w: 100, h: 80, stats: null, features: [1, 2, 3] })),
}));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => 'abcdefabcdefabcd') }));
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

describe('the display copy and the photo service', () => {
  it('a photo that is added keeps the small copy of its thumbnail from the start, and its stamps are the ordinary ones', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.put(c);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    const stored = (await db.photos.get(added!.id))!;
    expect(stored.tiny?.byteLength).toBe(40);
    expect(stored.tinyOf).toBe(thumbKey(stored));
    expect(stored.updatedAt).toBe(stored.createdAt);
    expect(stored.hash).toBe('abcdefabcdefabcd');
  });

  it('adding still works (without a copy) when the copy cannot be made', async () => {
    vi.mocked(tinyFields).mockResolvedValueOnce(null);
    const c = blankCase(getSpecialty('endo'));
    await db.cases.put(c);
    const [added] = await addPhotos(c.id, c.specialty, photoCategoriesFor(getSpecialty(c.specialty)), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    const stored = (await db.photos.get(added!.id))!;
    expect(stored).toBeDefined();
    expect(stored.tiny).toBeUndefined();
  });

  const withCopy = (): PhotoRecord => ({
    id: 'p1', caseId: 'c1', name: 'p', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: { size: 9 } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob,
    mime: 'image/jpeg', createdAt: 1, updatedAt: 1, tiny: new ArrayBuffer(5), tinyType: 'image/jpeg', tinyOf: '5:image/jpeg:4x3',
  });

  it('a new picture for a photo (edit, before/after) takes the old copy away', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.put({ ...c, id: 'c1' });
    await db.photos.put(withCopy());
    await replacePhotoImage('p1', { size: 20 } as unknown as Blob, { size: 5, type: 'image/jpeg' } as unknown as Blob, 4, 3, 'image/jpeg');
    expect(Object.keys((await db.photos.get('p1'))!).filter((k) => k.startsWith('tiny'))).toEqual([]);

    await db.photos.put({ ...withCopy(), composite: { leftId: 'a', rightId: 'b' } as never });
    await updateCompositePhoto('p1', { category: 'extraoral', picture: { blob: { size: 8 } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob, w: 4, h: 3, mime: 'image/jpeg' }, composite: { leftId: 'a', rightId: 'b' } as never });
    expect(Object.keys((await db.photos.get('p1'))!).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });
});
