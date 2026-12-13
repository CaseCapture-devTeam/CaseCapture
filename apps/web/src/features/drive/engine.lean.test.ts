import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { photoWithSync } from '@/storage/photoSync';
import { spyOnDb } from '@/test/dbSpy';
import { createDriveEngine, type DriveEngine } from './engine';
import type { BackupProvider, PhotoPart } from './provider';

// The test database stores plain objects as pictures: the readability probe is told they are readable.
vi.mock('@/features/photos/health/probe', async (orig) => {
  const m = await orig<typeof import('@/features/photos/health/probe')>();
  return { ...m, unreadableOf: async () => [] };
});

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const photo = (caseId: string, n: number): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n,
});
const mkCase = (id: string, updatedAt = 5000): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id, updatedAt, createdAt: 1, charge: null });

/** The least a backup place must do for a pass to run. */
class Provider implements BackupProvider {
  async ensureRoot() {
    return { id: 'root-1', created: false, layout: '2' };
  }
  // eslint-disable-next-line require-yield
  async *listCases() {
    return;
  }
  async prepareCase(caseId: string) {
    return { folderId: `dir-${caseId}`, recreated: false };
  }
  async putCase(caseId: string) {
    return { folderId: `dir-${caseId}`, fileId: `f-${caseId}` };
  }
  async getCase() {
    return null;
  }
  async putPhoto(_caseId: string, photoId: string, part: PhotoPart) {
    return { fileId: `file-${photoId}-${part}` };
  }
  async getPhoto() {
    return null;
  }
  async deletePhoto() {}
  async markDeleted() {}
  async putLibrary() {}
  async getLibrary() {
    return null;
  }
}

let userId = '';
let n = 0;
let engine: DriveEngine;
let clock = 0;
beforeEach(async () => {
  userId = `drive-lean-${++n}`;
  await openUserDb(userId);
  clock = 10_000_000;
  engine = createDriveEngine({
    db,
    provider: new Provider(),
    refreshAuth: (async () => undefined) as unknown as () => Promise<unknown>,
    now: () => ++clock,
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 1,
    clearTimer: () => undefined,
    listen: false,
  });
  engine.start();
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a lean pass', () => {
  it('sends a case without rewriting any picture row: the stamps go to photoSync only, and a second pass opens no picture row at all', async () => {
    await db.cases.bulkPut([mkCase('c1')]);
    await db.photos.bulkPut([photo('c1', 0), photo('c1', 1), photo('c1', 2)]);
    const stats = await spyOnDb(db);
    await engine.runPass();

    // Nothing was written to the photos table, and the case is backed up.
    expect(stats.writes.photos ?? 0).toBe(0);
    expect(stats.writes.photoSync).toBeGreaterThan(0);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
    expect((await db.cases.get('c1'))!.dirty).toBe(0);
    for (const i of [0, 1, 2]) {
      expect(await photoWithSync(db, `c1-p${i}`)).toMatchObject({ driveFileId: `file-c1-p${i}-full`, driveSyncedAt: 1000 + i, driveSig: `${100 + i}:${10 + i}:4x3:image/jpeg` });
    }
    // The case's pictures were read once for the send (by the case index), not three times.
    expect(stats.queries.filter((q) => q === 'photos:caseId')).toHaveLength(1);

    // Nothing changed: the next look opens no picture row and no case row.
    stats.reset();
    await engine.runPass();
    expect(stats.rows.photos ?? 0).toBe(0);
    expect(stats.writes.photos ?? 0).toBe(0);
  });

  it('a picture edited meanwhile is not claimed as sent: it stays waiting', async () => {
    await db.cases.bulkPut([mkCase('c1')]);
    await db.photos.bulkPut([photo('c1', 0)]);
    const sent = vi.spyOn(Provider.prototype, 'putPhoto').mockImplementation(async (_c, photoId, part) => {
      if (part === 'full') await db.photos.update(photoId, { updatedAt: 9999 });
      return { fileId: `file-${photoId}-${part}` };
    });
    try {
      await engine.runPass();
    } finally {
      sent.mockRestore();
    }
    expect(await photoWithSync(db, 'c1-p0')).toMatchObject({ driveFileId: 'file-c1-p0-full', driveSyncedAt: null });
    const { readUnsent } = await import('./waiting');
    expect((await readUnsent(db, new Set())).photoIds).toEqual(['c1-p0']);
  });
});
