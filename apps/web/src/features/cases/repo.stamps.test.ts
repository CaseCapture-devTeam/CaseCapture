import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { deletePhoto, restorePhoto } from '@/features/photos/service';
import { blankCase, saveCase, deleteCaseForever, deleteCasesForever, duplicateCase, emptyTrash, purgeTrash, restoreCase, restoreCases, trashCase, trashCases } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));

const photo = (caseId: string, order: number): PhotoRecord => ({
  id: `${caseId}-p${order}`, caseId, name: 'x', category: 'extraoral', order, cover: false, w: 1, h: 1,
  blob: { full: true } as unknown as Blob, thumb: { n: order } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1, hash: 'abcdefabcdefabcd',
});

let userId: string;
let n = 0;
let clock = 5_000_000;
beforeEach(async () => {
  userId = `repo-stamps-${++n}`;
  await openUserDb(userId);
  clock = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 100));
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

async function seed(count: number, photosEach = 2) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const c = { ...blankCase(getSpecialty('endo')), updatedAt: 1000 + i };
    await db.cases.add(c);
    for (let k = 0; k < photosEach; k++) await db.photos.add(photo(c.id, k));
    ids.push(c.id);
  }
  return ids;
}

describe('trash and restore leave a mark', () => {
  it('one case: trashing and restoring both move updatedAt forward', async () => {
    const [id] = await seed(1);
    await trashCase(id!);
    const trashed = (await db.cases.get(id!))!;
    expect(trashed.deletedAt).not.toBeNull();
    expect(trashed.updatedAt).toBe(trashed.deletedAt);
    expect(trashed.updatedAt).toBeGreaterThan(1000);

    await restoreCase(id!);
    const restored = (await db.cases.get(id!))!;
    expect(restored.deletedAt).toBeNull();
    expect(restored.updatedAt).toBeGreaterThan(trashed.updatedAt);
  });

  it('several cases at once, and only the ones asked for', async () => {
    const ids = await seed(3);
    await trashCases([ids[0]!, ids[1]!]);
    const rows = await db.cases.orderBy('id').toArray();
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(ids[0]!)!.updatedAt).toBeGreaterThan(1000);
    expect(byId.get(ids[1]!)!.updatedAt).toBe(byId.get(ids[0]!)!.updatedAt);
    expect(byId.get(ids[2]!)!.updatedAt).toBe(1002);

    const trashedAt = byId.get(ids[0]!)!.updatedAt;
    await restoreCases([ids[0]!, ids[1]!]);
    for (const id of [ids[0]!, ids[1]!]) {
      const r = (await db.cases.get(id))!;
      expect(r.deletedAt).toBeNull();
      expect(r.updatedAt).toBeGreaterThan(trashedAt);
    }
    expect((await db.cases.get(ids[2]!))!.updatedAt).toBe(1002);
  });
});

describe('deleting for good leaves tombstones', () => {
  it('writes one note for the case and one for each of its photos, newer than the case, in the same step as the delete', async () => {
    const [a, b] = await seed(2, 2);
    await trashCase(a!);
    const stamp = (await db.cases.get(a!))!.updatedAt;
    expect(await deleteCasesForever([a!])).toBe(1);

    expect(await db.cases.get(a!)).toBeUndefined();
    expect(await db.photos.where('caseId').equals(a!).count()).toBe(0);
    const notes = await db.tombstones.orderBy('id').toArray();
    expect(notes.map((t) => t.id).sort()).toEqual([`case:${a}`, `photo:${a}-p0`, `photo:${a}-p1`].sort());
    for (const t of notes) {
      expect(t.caseId).toBe(a);
      expect(t.at).toBeGreaterThan(stamp);
      expect(t.id).toBe(`${t.kind}:${t.refId}`);
    }
    // The other case is untouched, and has no notes.
    expect(await db.cases.get(b!)).toBeDefined();
    expect(await db.photos.where('caseId').equals(b!).count()).toBe(2);
    expect(notes.some((t) => t.caseId === b)).toBe(false);
  });

  it('the note is newer than the case even when the clock is behind', async () => {
    const [id] = await seed(1);
    const stamp = (await db.cases.get(id!))!.updatedAt;
    vi.spyOn(Date, 'now').mockReturnValue(stamp - 5_000);
    await deleteCaseForever(id!);
    expect((await db.tombstones.get(`case:${id}`))!.at).toBeGreaterThan(stamp);
  });

  it('several cases in one go, and nothing is written for an id that does not exist', async () => {
    const ids = await seed(3, 1);
    expect(await deleteCasesForever([...ids, 'missing'])).toBe(3);
    const notes = await db.tombstones.toArray();
    expect(notes.filter((t) => t.kind === 'case').map((t) => t.refId).sort()).toEqual([...ids].sort());
    expect(notes.filter((t) => t.kind === 'photo')).toHaveLength(3);
    expect(notes.some((t) => t.refId === 'missing')).toBe(false);
  });

  it('empty trash and the 30-day purge write them too', async () => {
    const [a, b, c] = await seed(3, 1);
    await trashCases([a!]);
    expect(await emptyTrash()).toBe(1);
    expect(await db.tombstones.get(`case:${a}`)).toBeDefined();
    expect(await db.tombstones.get(`photo:${a}-p0`)).toBeDefined();

    // b was trashed 40 days ago, c is not trashed
    await db.cases.update(b!, { deletedAt: Date.now() - 40 * 86400_000 });
    await purgeTrash();
    expect(await db.cases.get(b!)).toBeUndefined();
    expect(await db.tombstones.get(`case:${b}`)).toBeDefined();
    expect(await db.tombstones.get(`photo:${b}-p0`)).toBeDefined();
    expect(await db.cases.get(c!)).toBeDefined();
    expect(await db.tombstones.get(`case:${c}`)).toBeUndefined();
  });

  it('nothing is written when there is nothing to delete', async () => {
    expect(await deleteCasesForever([])).toBe(0);
    expect(await db.tombstones.count()).toBe(0);
  });
});

describe('the photos of a duplicate are new photos', () => {
  it('get their own stamp and are not marked as on Drive, but keep the fingerprint', async () => {
    const [id] = await seed(1, 1);
    await db.photos.update(`${id}-p0`, { driveSyncedAt: 42, driveFileId: 'f1' });
    const copyId = (await duplicateCase(id!, false))!;
    const [p] = await db.photos.where('caseId').equals(copyId).toArray();
    expect(p).toMatchObject({ driveFileId: null, driveSyncedAt: null, hash: 'abcdefabcdefabcd' });
    expect(p!.updatedAt).toBeGreaterThan(1);
  });
});

describe('the Drive bookkeeping of a case', () => {
  it('saving an older copy of the case from the editor does not wipe it', async () => {
    const [id] = await seed(1, 0);
    const editorCopy = (await db.cases.get(id!))!; // loaded before the backup ran
    await db.cases.update(id!, { driveFolderId: 'folder-1', driveSyncedAt: 1000 });
    await saveCase({ ...editorCopy, patient: { ...editorCopy.patient, name: 'Edited' } });
    const row = (await db.cases.get(id!))!;
    expect(row).toMatchObject({ driveFolderId: 'folder-1', driveSyncedAt: 1000 });
    // The edit is newer than the copy in Drive, so it is waiting for backup.
    expect(row.updatedAt).toBeGreaterThan(row.driveSyncedAt!);
  });
});

describe('a photo brought back by undo', () => {
  it('is uploaded to Drive again (its Drive copy was deleted when the deletion was backed up)', async () => {
    const [id] = await seed(1, 1);
    const photoId = `${id}-p0`;
    await db.photos.update(photoId, { driveFileId: 'f1', driveSyncedAt: 5, driveSig: 'sig' });
    const p = (await db.photos.get(photoId))!;
    await deletePhoto(p.id);
    await restorePhoto(p);
    expect(await db.photos.get(p.id)).toMatchObject({ driveFileId: null, driveSyncedAt: null, driveSig: null });
  });

  it('a duplicate of a case does not carry the "already uploaded" signature either', async () => {
    const [id] = await seed(1, 1);
    await db.photos.update(`${id}-p0`, { driveFileId: 'f1', driveSyncedAt: 5, driveSig: 'sig' });
    const copyId = (await duplicateCase(id!, false))!;
    const [p] = await db.photos.where('caseId').equals(copyId).toArray();
    expect(p!.driveSig).toBeNull();
  });
});
