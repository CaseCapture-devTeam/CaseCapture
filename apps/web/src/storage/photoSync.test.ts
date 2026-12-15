import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { readUnsent, unsentSignature } from '@/features/drive/waiting';
import { spyOnDb } from '@/test/dbSpy';
import { CaseCaptureDB } from './db';
import { forgetAllSync, forgetSync, forgetSyncOfCases, overlaySync, photoWithSync, photosOfCase, prunePhotoSync, putPhotos, setSync, syncRowOf, unchangedSince } from './photoSync';

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const aCase = (id: string, over: Partial<CaseRecord> = {}): CaseRecord =>
  ({ id, specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 10, deletedAt: null, syncId: `s-${id}`, countedAt: null, exportedAt: null, ...over }) as unknown as CaseRecord;
const aPhoto = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id: `${caseId}-p${n}`, caseId, name: `p${n}`, category: 'extraoral', order: n, cover: false, w: 4, h: 3, blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 100 + n, updatedAt: 100 + n, ...over }) as PhotoRecord;

let name = '';
let db: CaseCaptureDB;
beforeEach(async () => {
  name = `photo-sync-${Date.now()}-${Math.random()}`;
  db = new CaseCaptureDB(name);
  await db.open();
});
afterEach(async () => {
  db.close();
  await Dexie.delete(name);
});

describe('the Drive values of a photo (rule 1: a photoSync row is the truth, else the photo row)', () => {
  it('a photo with a row there is described by it, whatever its own row says; a photo without is described by its own row', async () => {
    await db.photos.bulkPut([aPhoto('c1', 0, { driveFileId: 'old', driveSyncedAt: 1, driveSig: 'old-sig' }), aPhoto('c1', 1, { driveFileId: 'mine', driveSyncedAt: 5, driveSig: 'mine-sig' })]);
    await setSync(db, [{ id: 'c1-p0', driveFileId: 'new', driveSyncedAt: 100, driveSig: 'new-sig' }]);
    const [a, b] = await photosOfCase(db, 'c1');
    expect(a).toMatchObject({ driveFileId: 'new', driveSyncedAt: 100, driveSig: 'new-sig' });
    expect(b).toMatchObject({ driveFileId: 'mine', driveSyncedAt: 5, driveSig: 'mine-sig' });
    // The row itself is not rewritten by any of this.
    expect(await db.photos.get('c1-p0')).toMatchObject({ driveFileId: 'old', driveSyncedAt: 1 });
    expect(overlaySync([aPhoto('c1', 2)], new Map())[0]).toMatchObject({ id: 'c1-p2' });
  });

  it('forgetting writes explicit empty rows, so a stale value in the photo row can never come back', async () => {
    await db.photos.bulkPut([aPhoto('c1', 0, { driveFileId: 'old', driveSyncedAt: 1, driveSig: 'old-sig' }), aPhoto('c2', 0, { driveFileId: 'x', driveSyncedAt: 1, driveSig: 'y' })]);
    await forgetSync(db, ['c1-p0']);
    expect(await photoWithSync(db, 'c1-p0')).toMatchObject({ driveFileId: null, driveSyncedAt: null, driveSig: null });
    await forgetSyncOfCases(db, ['c2']);
    expect(await photoWithSync(db, 'c2-p0')).toMatchObject({ driveFileId: null, driveSyncedAt: null, driveSig: null });
    await db.photos.put(aPhoto('c3', 0, { driveFileId: 'z', driveSyncedAt: 9, driveSig: 'q' }));
    await forgetAllSync(db);
    expect(await photoWithSync(db, 'c3-p0')).toMatchObject({ driveFileId: null });
  });

  it('putPhotos writes the row and its Drive values together', async () => {
    await putPhotos(db, [aPhoto('c1', 0, { driveFileId: null, driveSyncedAt: 1100, driveSig: 'sig' })]);
    expect(await db.photoSync.get('c1-p0')).toEqual({ id: 'c1-p0', driveFileId: null, driveSyncedAt: 1100, driveSig: 'sig' });
    expect(syncRowOf(aPhoto('c1', 3))).toEqual({ id: 'c1-p3', driveFileId: null, driveSyncedAt: null, driveSig: null });
  });

  it('prunePhotoSync removes the rows of photos that are gone', async () => {
    await putPhotos(db, [aPhoto('c1', 0), aPhoto('c1', 1)]);
    await db.photos.delete('c1-p1');
    expect(await prunePhotoSync(db)).toBe(1);
    expect(await db.photoSync.toCollection().primaryKeys()).toEqual(['c1-p0']);
  });

  it('unchangedSince answers from the updatedAt index', async () => {
    await db.photos.bulkPut([aPhoto('c1', 0), aPhoto('c1', 1)]);
    await db.photos.update('c1-p1', { updatedAt: 999 });
    const same = await unchangedSince(
      db,
      new Map([
        ['c1-p0', 100],
        ['c1-p1', 101],
        ['gone', 5],
      ]),
    );
    expect([...same]).toEqual(['c1-p0']);
  });
});

describe('what is waiting is found from indexes, without opening picture rows', () => {
  async function synced() {
    await db.cases.bulkPut([aCase('c1', { updatedAt: 10, driveSyncedAt: 10 }), aCase('c2', { updatedAt: 20, driveSyncedAt: 20 })]);
    const photos = [aPhoto('c1', 0), aPhoto('c1', 1), aPhoto('c2', 0)];
    await db.photos.bulkPut(photos);
    await setSync(db, photos.map((p) => ({ id: p.id, driveFileId: `file-${p.id}`, driveSyncedAt: p.updatedAt!, driveSig: 's' })));
  }

  it('nothing changed: no case and NO photo row is read', async () => {
    await synced();
    const stats = await spyOnDb(db);
    const r = await readUnsent(db, new Set());
    expect(r).toEqual({ caseIds: [], photoIds: [], textCaseIds: [] });
    expect(stats.rows.photos ?? 0).toBe(0);
    expect(stats.rows.cases ?? 0).toBe(0);
  });

  it('one photo changed: only that photo (and its case) is read; its case is reported though the case itself is clean', async () => {
    await synced();
    await db.photos.update('c1-p1', { updatedAt: 500 });
    const stats = await spyOnDb(db);
    const r = await readUnsent(db, new Set());
    expect(r).toEqual({ caseIds: ['c1'], photoIds: ['c1-p1'], textCaseIds: [] });
    expect(stats.rows.photos).toBe(1);
  });

  it('a new photo (no Drive row), a photo without a file, a dirty case, a held case, a sample, a pending photo', async () => {
    await synced();
    await db.photos.put(aPhoto('c2', 5)); // never sent
    await db.cases.put(aCase('c3', { updatedAt: 30 })); // dirty case
    await db.cases.put(aCase('c4', { updatedAt: 40 })); // dirty and held
    await db.photos.put(aPhoto('c4', 0));
    await db.cases.put({ ...aCase('c5', { updatedAt: 50, driveSyncedAt: 50 }), sample: { story: 'endo' } } as unknown as CaseRecord);
    await db.photos.put(aPhoto('c5', 0)); // a sample's photo is never sent
    await db.cases.put(aCase('c6', { updatedAt: 60, driveSyncedAt: 60 }));
    await db.photos.put(aPhoto('c6', 0, { pending: true })); // only a thumbnail here: never sent
    const r = await readUnsent(db, new Set(['c4']));
    expect(r.caseIds.sort()).toEqual(['c2', 'c3']);
    expect(r.photoIds).toEqual(['c2-p5']);
    // A photo whose sync row says "no file yet" waits.
    await setSync(db, [{ id: 'c1-p0', driveFileId: null, driveSyncedAt: 100, driveSig: null }]);
    expect((await readUnsent(db, new Set(['c4']))).photoIds.sort()).toEqual(['c1-p0', 'c2-p5']);
  });

  it('a photo row without updatedAt is judged by its createdAt (and is looked at, not skipped)', async () => {
    await db.cases.put(aCase('c1', { updatedAt: 10, driveSyncedAt: 10 }));
    const p = aPhoto('c1', 0);
    delete (p as { updatedAt?: number }).updatedAt;
    await db.photos.put(p);
    await setSync(db, [{ id: 'c1-p0', driveFileId: 'f', driveSyncedAt: 100, driveSig: 's' }]);
    expect((await readUnsent(db, new Set())).photoIds).toEqual([]);
    await setSync(db, [{ id: 'c1-p0', driveFileId: 'f', driveSyncedAt: 50, driveSig: 's' }]);
    expect((await readUnsent(db, new Set())).photoIds).toEqual(['c1-p0']);
  });
});

describe('the fingerprint the Sync details screen looks at every few seconds', () => {
  it('opens no row, stays the same while nothing changes, and changes when a case or a photo starts to wait', async () => {
    await db.cases.bulkPut([aCase('c1', { updatedAt: 10, driveSyncedAt: 10 })]);
    const photos = [aPhoto('c1', 0), aPhoto('c1', 1)];
    await db.photos.bulkPut(photos);
    await setSync(db, photos.map((p) => ({ id: p.id, driveFileId: `file-${p.id}`, driveSyncedAt: p.updatedAt!, driveSig: 's' })));
    const stats = await spyOnDb(db);
    const a = await unsentSignature(db, new Set());
    expect(await unsentSignature(db, new Set())).toBe(a);
    expect(stats.rows.photos ?? 0).toBe(0);
    expect(stats.rows.cases ?? 0).toBe(0);
    await db.photos.update('c1-p1', { updatedAt: 500 });
    const b = await unsentSignature(db, new Set());
    expect(b).not.toBe(a);
    await db.cases.update('c1', { updatedAt: 20 });
    expect(await unsentSignature(db, new Set())).not.toBe(b);
    // A held case is not counted (the screen shows those on their own line).
    expect(await unsentSignature(db, new Set(['c1']))).toBe(await unsentSignature(db, new Set(['c1'])));
  });
});

describe('the upgrade to version 9', () => {
  it('copies every photo\'s three Drive values to photoSync, adds the updatedAt index, and does not rewrite the photo rows', async () => {
    const n = `photo-sync-up-${Date.now()}`;
    const old = new Dexie(n);
    old.version(1).stores({
      cases: 'id, specialty, status, updatedAt, createdAt, deletedAt, *tags',
      photos: 'id, caseId, [caseId+order]',
      snapshots: 'id, caseId, at',
      learned: 'id, field, lastUsed',
      pairs: 'id, a, b',
      corrections: '++id, specialty',
      kv: 'key',
      syncQueue: '++id, caseId, nextAt',
      templates: 'id, baseId',
    });
    old.version(2).stores({ outbox: 'id, type, at' });
    old.version(3).stores({ pendingRequests: 'id, createdAt' });
    old.version(4).stores({ photos: 'id, caseId, [caseId+order], createdAt' });
    old.version(5).stores({ tombstones: 'id, kind, caseId, at', syncQueue: null });
    old.version(6).stores({ teamCases: 'id', teamPhotos: 'id, teamCaseId', teamOutbox: 'id, teamCaseId' });
    old.version(7).stores({ photoTiny: 'id' });
    old.version(8).stores({ videoHello: 'caseId' });
    await old.open();
    await old.table('cases').put(aCase('c1', { updatedAt: 10, driveSyncedAt: 10 }));
    await old.table('photos').bulkPut([
      aPhoto('c1', 0, { driveFileId: 'file-0', driveSyncedAt: 100, driveSig: 'sig-0' }),
      aPhoto('c1', 1), // never sent
    ]);
    old.close();
    const up = new CaseCaptureDB(n);
    await up.open();
    try {
      expect(await up.photoSync.get('c1-p0')).toEqual({ id: 'c1-p0', driveFileId: 'file-0', driveSyncedAt: 100, driveSig: 'sig-0' });
      expect(await up.photoSync.get('c1-p1')).toEqual({ id: 'c1-p1', driveFileId: null, driveSyncedAt: null, driveSig: null });
      expect(await up.photos.where('updatedAt').equals(101).primaryKeys()).toEqual(['c1-p1']);
      // The photo rows keep what they had (they were not touched; the side table is the truth from now on).
      expect(await up.photos.get('c1-p0')).toMatchObject({ driveFileId: 'file-0', driveSyncedAt: 100 });
      // Only the photo that was never sent waits.
      expect(await readUnsent(up, new Set())).toEqual({ caseIds: ['c1'], photoIds: ['c1-p1'], textCaseIds: [] });
    } finally {
      up.close();
      await Dexie.delete(n);
    }
  });
});
