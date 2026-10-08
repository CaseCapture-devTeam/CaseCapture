import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { PicturesUnreadableError } from './health/guard';
import { bindHealth } from './health/signal';
import { deletePhoto, restorePhoto } from './service';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({ processInBackground: vi.fn() }));
// A Blob that went through the (fake) database is a plain object, so the reader is decided by a tag the rows carry.
const h = vi.hoisted(() => ({ canRead: vi.fn(async (b: unknown) => (b as { tag?: string } | null)?.tag !== 'bad') }));
vi.mock('./health/probe', async (orig) => ({ ...(await orig<typeof import('./health/probe')>()), canRead: h.canRead }));

const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}`, category: 'extraoral', order: n, cover: false, w: 1, h: 1,
  blob: { tag: 'ok' } as unknown as Blob, thumb: { tag: 'ok' } as unknown as Blob, mime: 'image/jpeg', createdAt: 100, updatedAt: 100, ...over,
});

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-service-health-${++n}`;
  await openUserDb(userId);
  bindHealth(null);
  h.canRead.mockClear();
});
afterEach(async () => {
  bindHealth(null);
  closeUserDb();
  await deleteUserDb(userId);
});

async function caseWithPhotos(over: Partial<PhotoRecord> = {}) {
  const c = { ...blankCase(getSpecialty('endo')), updatedAt: 500 };
  await db.cases.put(c);
  await db.photos.bulkPut([photo(c.id, 0, over), photo(c.id, 1)]);
  return c;
}

describe('deleting a photo while pictures cannot be read', () => {
  it('deletes as before when the photo can be read', async () => {
    const c = await caseWithPhotos();
    await deletePhoto(`${c.id}-p0`);
    expect(await db.photos.get(`${c.id}-p0`)).toBeUndefined();
    expect(await db.tombstones.count()).toBe(1);
  });

  it.each(['blob', 'thumb', 'orig'] as const)('refuses when its %s cannot be read: nothing is deleted, no tombstone, the case does not move', async (part) => {
    const c = await caseWithPhotos({ [part]: { tag: 'bad' } as unknown as Blob });
    await expect(deletePhoto(`${c.id}-p0`)).rejects.toBeInstanceOf(PicturesUnreadableError);
    expect(await db.photos.count()).toBe(2);
    expect(await db.tombstones.count()).toBe(0);
    expect((await db.cases.get(c.id))!.updatedAt).toBe(500);
  });

  it('refuses while the device is known to be stuck, even if this photo happens to answer, and asks for a check', async () => {
    const c = await caseWithPhotos();
    const check = vi.fn();
    bindHealth({ check, stuck: () => true });
    await expect(deletePhoto(`${c.id}-p0`)).rejects.toBeInstanceOf(PicturesUnreadableError);
    expect(await db.photos.count()).toBe(2);
    expect(check).toHaveBeenCalledWith('guard');
  });

  it('asks for a health check whenever it meets an unreadable picture', async () => {
    const c = await caseWithPhotos({ blob: { tag: 'bad' } as unknown as Blob });
    const check = vi.fn();
    bindHealth({ check, stuck: () => false });
    await expect(deletePhoto(`${c.id}-p0`)).rejects.toBeInstanceOf(PicturesUnreadableError);
    expect(check).toHaveBeenCalledWith('guard');
  });

  it('a photo that is already gone is still just a no-op', async () => {
    await expect(deletePhoto('nope')).resolves.toBeUndefined();
  });
});

describe('undoing a delete', () => {
  it('puts the photo back and removes the tombstone', async () => {
    const c = await caseWithPhotos();
    const p = (await db.photos.get(`${c.id}-p0`))!;
    await deletePhoto(p.id);
    expect(await db.tombstones.count()).toBe(1);
    await restorePhoto(p);
    expect(await db.photos.get(p.id)).toBeTruthy();
    expect(await db.tombstones.count()).toBe(0);
  });

  it('refuses to store a photo whose pictures cannot be read now, and leaves the database as it was', async () => {
    const c = await caseWithPhotos();
    const p = (await db.photos.get(`${c.id}-p0`))!;
    await deletePhoto(p.id);
    await expect(restorePhoto({ ...p, thumb: { tag: 'bad' } as unknown as Blob })).rejects.toBeInstanceOf(PicturesUnreadableError);
    expect(await db.photos.get(p.id)).toBeUndefined();
    expect(await db.tombstones.count()).toBe(1);
  });
});
