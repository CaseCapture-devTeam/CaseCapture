import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase, deleteCaseForever, deleteCasesForever, emptyTrash } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

beforeAll(async () => {
  await openUserDb('delete-drive-folder-test');
});
afterAll(async () => {
  await deleteUserDb('delete-drive-folder-test');
});
beforeEach(async () => {
  await db.cases.clear();
  await db.photos.clear();
  await db.snapshots.clear();
  await db.tombstones.clear();
});

async function seed(n: number, trashed = false) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = { ...blankCase(getSpecialty('endo')), ...(trashed ? { deletedAt: 5 } : {}) };
    await db.cases.add(c);
    ids.push(c.id);
  }
  return ids;
}

describe('"Also move the patient folder in Google Drive to the bin"', () => {
  it('by default nothing is asked of Drive: the deletion notes carry no such choice', async () => {
    const ids = await seed(2);
    await deleteCasesForever(ids);
    const notes = await db.tombstones.where('kind').equals('case').toArray();
    expect(notes).toHaveLength(2);
    expect(notes.every((n) => n.trashDriveFolder === undefined)).toBe(true);
  });

  it('the choice is kept with the deletion note of EVERY case of a bulk delete (so the backup does it on its next pass, even after a restart), and only on case notes', async () => {
    const ids = await seed(3);
    await db.photos.add({ id: 'p1', caseId: ids[0]!, name: 'x', category: 'extraoral', order: 0, cover: false, w: 1, h: 1, blob: {} as Blob, thumb: {} as Blob, mime: 'image/jpeg', createdAt: 1 });
    await deleteCasesForever(ids, { trashDriveFolder: true });
    const notes = await db.tombstones.where('kind').equals('case').toArray();
    expect(notes.map((n) => n.trashDriveFolder)).toEqual([true, true, true]);
    expect((await db.tombstones.where('kind').equals('photo').toArray()).every((n) => n.trashDriveFolder === undefined)).toBe(true);
  });

  it('a single delete and "empty the trash" pass the choice on too; emptying the trash without it asks nothing of Drive', async () => {
    const [one] = await seed(1);
    await deleteCaseForever(one!, { trashDriveFolder: true });
    expect((await db.tombstones.get(`case:${one}`))?.trashDriveFolder).toBe(true);
    await db.tombstones.clear();
    await seed(2, true);
    await emptyTrash({ trashDriveFolder: true });
    expect((await db.tombstones.where('kind').equals('case').toArray()).every((n) => n.trashDriveFolder === true)).toBe(true);
    await db.tombstones.clear();
    await seed(1, true);
    await emptyTrash();
    expect((await db.tombstones.where('kind').equals('case').toArray())[0]!.trashDriveFolder).toBeUndefined();
  });
});
