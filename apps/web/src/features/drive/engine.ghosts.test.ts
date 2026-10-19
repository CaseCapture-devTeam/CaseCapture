import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase, deleteCasesForever, restoreCases, trashCases } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { repairDirtyMarks } from '@/storage/dirty';
import { createDriveEngine, type DriveEngine } from './engine';
import { KV } from './bookkeeping';
import type { BackupProvider, PhotoPart } from './provider';
import { readUnsent } from './waiting';

vi.mock('@/features/photos/health/probe', async (orig) => {
  const m = await orig<typeof import('@/features/photos/health/probe')>();
  return { ...m, unreadableOf: async () => [] };
});

/**
 * THE "273 CASES NOT SENT" GHOSTS. Emptying the trash writes ALL the deletion notes (one per case and one per picture) with the SAME time, and a pass sends only 25 of them.
 * The marker could not move past a time until every note of that time was sent, so the same first 25 were sent again on every pass for ever, the rest never left the device,
 * and every note was counted as "a case not sent yet". These tests lock the repaired behaviour: the notes drain, each goes once, and the count is cases only.
 */
const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const photo = (caseId: string, n: number): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n,
});
const mkCase = (id: string, over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id, updatedAt: 5000, createdAt: 1, charge: null, ...over });
const SAMPLE = { v: 1, at: 1, story: 'endo' } as unknown as CaseRecord['sample'];

const calls: string[] = [];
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
  async putPhoto(_c: string, photoId: string, part: PhotoPart) {
    return { fileId: `file-${photoId}-${part}` };
  }
  async getPhoto() {
    return null;
  }
  async deletePhoto(_c: string, photoId: string) {
    calls.push(`photo:${photoId}`);
  }
  async markDeleted(caseId: string) {
    calls.push(`case:${caseId}`);
  }
  async putLibrary() {}
  async getLibrary() {
    return null;
  }
}

let userId = '';
let n = 0;
let engine: DriveEngine;
let clock = 0;
let pending = -1;
const makeEngine = () =>
  createDriveEngine({
    db,
    provider: new Provider(),
    refreshAuth: (async () => undefined) as unknown as () => Promise<unknown>,
    now: () => ++clock,
    isOnline: () => true,
    onStatus: (s) => {
      if (s.pending !== undefined) pending = s.pending;
    },
    random: () => 1,
    setTimer: () => 1,
    clearTimer: () => undefined,
    listen: false,
  });
beforeEach(async () => {
  calls.length = 0;
  pending = -1;
  userId = `ghosts-${++n}`;
  await openUserDb(userId);
  clock = 10_000_000;
  engine = makeEngine();
  engine.start();
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

const seed = async (count: number, photos = 3) => {
  const ids = Array.from({ length: count }, (_, i) => `c${i}`);
  await db.cases.bulkPut(ids.map((id) => mkCase(id)));
  await db.photos.bulkPut(ids.flatMap((id) => Array.from({ length: photos }, (_, k) => photo(id, k))));
  await engine.runPass();
  return ids;
};

/** Writes `dirty: 1` straight into IndexedDB, past the hooks (what an old copy of the app or the old upgrade could have left behind). */
async function forceDirty(ids: string[]): Promise<void> {
  const tx = db.backendDB().transaction('cases', 'readwrite');
  const store = tx.objectStore('cases');
  for (const id of ids) {
    const row = await new Promise<CaseRecord>((ok) => {
      const r = store.get(id);
      r.onsuccess = () => ok(r.result as CaseRecord);
    });
    store.put({ ...row, dirty: 1 });
  }
  await new Promise<void>((ok) => {
    tx.oncomplete = () => ok();
  });
}

describe('deletion notes that share one time', () => {
  it('emptying a big trash drains: every note is sent once, in a few passes, and nothing is counted afterwards', async () => {
    const ids = await seed(30);
    await trashCases(ids);
    await engine.runPass();
    await deleteCasesForever(ids, {});
    expect(await db.tombstones.count()).toBe(120);
    expect(new Set((await db.tombstones.toArray()).map((t) => t.at)).size).toBe(1);

    for (let i = 0; i < 6; i++) await engine.runPass();
    // 30 cases + 90 pictures, each exactly once (before: the same first 25 for ever).
    expect(calls).toHaveLength(120);
    expect(new Set(calls).size).toBe(120);
    // A case's pictures go before its note.
    for (const id of ids) expect(calls.indexOf(`photo:${id}-p0`)).toBeLessThan(calls.indexOf(`case:${id}`));
    expect(((await db.kv.get(KV.lastTombstoneAt))?.value as number) ?? 0).toBeGreaterThan(0);
    expect(await db.kv.get(KV.tombstoneCursor)).toBeUndefined();

    calls.length = 0;
    await engine.runPass();
    await engine.runPass();
    expect(calls).toEqual([]);
    expect(pending).toBe(0);
  });

  it('the sync card counts CASES, not notes: 10 deleted cases with 3 pictures each are 10, then 0', async () => {
    const ids = await seed(10);
    await deleteCasesForever(ids, {});
    await engine.runPass();
    expect(pending).toBe(10);
    for (let i = 0; i < 4; i++) await engine.runPass();
    expect(pending).toBe(0);
  });

  it('a pass that stops in the middle of a group goes on after the note it reached (the cursor), also after the app was reopened', async () => {
    const ids = await seed(8);
    await deleteCasesForever(ids, {});
    await engine.runPass();
    expect(calls).toHaveLength(25);
    const cursor = (await db.kv.get(KV.tombstoneCursor))?.value as { at: number } | undefined;
    expect(cursor?.at).toBeGreaterThan(0);
    // A new engine (the app was reopened) goes on where the last one stopped.
    engine.stop();
    engine = makeEngine();
    engine.start();
    await engine.runPass();
    expect(calls).toHaveLength(32);
    expect(new Set(calls).size).toBe(32);
  });
});

describe('the dirty mark never counts a case that will not be sent', () => {
  it('a trashed case is sent like any other and is clean afterwards; a restored one too', async () => {
    const ids = await seed(5);
    await trashCases(ids.slice(0, 3));
    expect((await readUnsent(db, new Set())).caseIds.sort()).toEqual(['c0', 'c1', 'c2']);
    await engine.runPass();
    expect((await readUnsent(db, new Set())).caseIds).toEqual([]);
    await restoreCases(['c0']);
    await engine.runPass();
    expect((await readUnsent(db, new Set())).caseIds).toEqual([]);
    expect(await db.cases.where('dirty').equals(1).count()).toBe(0);
  });

  it('the made-up sample is never dirty', async () => {
    await db.cases.put(mkCase('sample-1', { sample: SAMPLE }));
    expect((await db.cases.get('sample-1'))!.dirty).toBe(0);
    expect(await db.cases.where('dirty').equals(1).count()).toBe(0);
  });

  it('a case deleted for good is not a row, so it is never dirty', async () => {
    const ids = await seed(3);
    await trashCases(ids);
    await deleteCasesForever(ids, {});
    expect(await db.cases.where('dirty').equals(1).count()).toBe(0);
    expect((await readUnsent(db, new Set())).caseIds).toEqual([]);
  });

  it('a ghost mark is put right by the first look (and never counted), and by the one-time repair', async () => {
    await db.cases.bulkPut([mkCase('a', { driveSyncedAt: 5000 }), mkCase('b', { driveSyncedAt: 5000 }), mkCase('s', { sample: SAMPLE }), mkCase('real')]);
    await forceDirty(['a', 'b', 's']);
    expect(await db.cases.where('dirty').equals(1).count()).toBe(4);

    expect((await readUnsent(db, new Set())).caseIds).toEqual(['real']);
    expect(await db.cases.where('dirty').equals(1).primaryKeys()).toEqual(['real']);

    // The one-time repair (the version-10 upgrade) does the same for every case, and again changes nothing.
    await forceDirty(['a']);
    expect(await repairDirtyMarks(db.cases)).toBe(1);
    expect(await repairDirtyMarks(db.cases)).toBe(0);
    expect(await db.cases.where('dirty').equals(1).primaryKeys()).toEqual(['real']);
  });
});
