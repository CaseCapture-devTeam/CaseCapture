import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { dropStamp, noteStamp, takeSaveStamp } from '@/features/syncnotes/bridge';
import { blankCase, saveCase } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * Change notes: the notes of an edit carry the version time of the case; the save that follows uses it, so the version Google Drive shows for the edit is the one the other devices already hold.
 * Without notes a save is stamped by the clock, exactly as before.
 */
let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `repo-save-stamp-${++n}`;
  await openUserDb(userId);
  vi.spyOn(Date, 'now').mockImplementation(() => 5_000_000);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const make = async (updatedAt = 1_000) => {
  const c = { ...blankCase(getSpecialty('endo')), updatedAt, driveSyncedAt: updatedAt };
  await db.cases.add(c);
  return c;
};

describe('the version time of a save', () => {
  it('is the clock without notes', async () => {
    const c = await make();
    await saveCase(structuredClone(c));
    expect((await db.cases.get(c.id))!.updatedAt).toBe(5_000_000);
  });

  it('is the time the notes carried, once; the next save is stamped by the clock again', async () => {
    const c = await make();
    noteStamp(c.id, 4_000_000);
    const first = structuredClone(c);
    await saveCase(first);
    expect((await db.cases.get(c.id))!.updatedAt).toBe(4_000_000);
    expect(first.updatedAt).toBe(4_000_000); // (the editor's copy follows)
    expect(takeSaveStamp(c.id)).toBeNull();
    await saveCase(structuredClone(c));
    expect((await db.cases.get(c.id))!.updatedAt).toBe(5_000_000);
  });

  it('is never older than the version it replaces (a merge written meanwhile can be newer than the tap)', async () => {
    const c = await make(4_500_000);
    noteStamp(c.id, 4_000_000);
    const copy = structuredClone(c);
    await saveCase(copy);
    expect((await db.cases.get(c.id))!.updatedAt).toBe(4_500_001);
    expect(copy.updatedAt).toBe(4_500_001);
  });

  it('a save that holds a change notes cannot carry drops the stamp: the clock decides', async () => {
    const c = await make();
    noteStamp(c.id, 4_000_000);
    dropStamp(c.id);
    await saveCase(structuredClone(c));
    expect((await db.cases.get(c.id))!.updatedAt).toBe(5_000_000);
  });

  it('keeps the newest of several stamps in one save', () => {
    noteStamp('x', 10);
    noteStamp('x', 30);
    noteStamp('x', 20);
    expect(takeSaveStamp('x')).toBe(30);
    expect(takeSaveStamp('x')).toBeNull();
  });
});
