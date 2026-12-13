import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { thumbKey } from '@/features/photos/tiny';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { blankCase, duplicateCase } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `repo-tiny-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('duplicating a case and the display copy', () => {
  it('the copy of a case stores no display copy in its photo rows, and the original photo keeps its own', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    const base = { id: 'p1', caseId: c.id, name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: { size: 9, type: 'image/jpeg' } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1, driveFileId: 'f', driveSig: 's', driveSyncedAt: 1 } as PhotoRecord;
    await db.photos.put(base);
    await db.photoTiny.put({ id: 'p1', bytes: new ArrayBuffer(5), type: 'image/jpeg', of: thumbKey(base) });
    const copyId = (await duplicateCase(c.id))!;
    const [copy] = await db.photos.where('caseId').equals(copyId).toArray();
    expect(copy!.id).not.toBe('p1');
    expect(Object.keys(copy!).filter((k) => k.startsWith('tiny'))).toEqual([]);
    expect(copy).toMatchObject({ driveFileId: null, driveSig: null, driveSyncedAt: null });
    expect(copy!.updatedAt).toBeGreaterThan(1);
    // the filler makes the copy's own display copy later; the original's stays
    expect(await db.photoTiny.get('p1')).toBeDefined();
    expect(await db.photoTiny.count()).toBe(1);
  });
});
