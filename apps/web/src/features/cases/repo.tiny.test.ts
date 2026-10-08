import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { hasFreshTiny, thumbKey } from '@/features/photos/tiny';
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
  it('the copy of a case keeps the small copy of each thumbnail (same thumbnail, so it is still true), with new stamps and no Drive state', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    const base = { id: 'p1', caseId: c.id, name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 4, h: 3, blob: { size: 9, type: 'image/jpeg' } as unknown as Blob, thumb: { size: 5, type: 'image/jpeg' } as unknown as Blob, mime: 'image/jpeg', createdAt: 1, updatedAt: 1 };
    await db.photos.put({ ...base, tiny: new ArrayBuffer(5), tinyType: 'image/jpeg', tinyOf: thumbKey(base), driveFileId: 'f', driveSig: 's', driveSyncedAt: 1 } as PhotoRecord);
    const copyId = (await duplicateCase(c.id))!;
    const [copy] = await db.photos.where('caseId').equals(copyId).toArray();
    expect(copy!.id).not.toBe('p1');
    expect(hasFreshTiny(copy!)).toBe(true);
    expect(copy).toMatchObject({ driveFileId: null, driveSig: null, driveSyncedAt: null });
    expect(copy!.updatedAt).toBeGreaterThan(1);
  });
});
