import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CaseCaptureDB } from './db';
import type { CaseRecord } from '@/domain/types';

const base = (id: string, over: Partial<CaseRecord> = {}): CaseRecord =>
  ({ id, specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 10, deletedAt: null, syncId: `sync-${id}`, countedAt: null, exportedAt: null, ...over }) as unknown as CaseRecord;

let name = '';
let db: CaseCaptureDB;
beforeEach(async () => {
  name = `dirty-${Date.now()}-${Math.random()}`;
  db = new CaseCaptureDB(name);
  await db.open();
});
afterEach(async () => {
  db.close();
  await Dexie.delete(name);
});

const dirtyIds = async () => ((await db.cases.where('dirty').equals(1).primaryKeys()) as string[]).sort();
const cleanIds = async () => ((await db.cases.where('dirty').equals(0).primaryKeys()) as string[]).sort();

describe('the dirty mark of a case stays right through every write door', () => {
  it('add / put / bulkPut: a new case is dirty until it matches its backup', async () => {
    await db.cases.add(base('a'));
    await db.cases.put(base('b', { driveSyncedAt: 10 }));
    await db.cases.bulkPut([base('c'), base('d', { driveSyncedAt: 99 })]);
    expect(await dirtyIds()).toEqual(['a', 'c']);
    expect(await cleanIds()).toEqual(['b', 'd']);
  });

  it('update / modify: a stamp makes it clean, an edit makes it dirty again', async () => {
    await db.cases.add(base('a'));
    await db.cases.update('a', { driveSyncedAt: 10 });
    expect(await cleanIds()).toEqual(['a']);
    await db.cases.update('a', { updatedAt: 11 });
    expect(await dirtyIds()).toEqual(['a']);
    await db.cases.where('id').equals('a').modify((c) => void (c.driveSyncedAt = 11));
    expect(await cleanIds()).toEqual(['a']);
    await db.cases.where('id').anyOf(['a']).modify((c) => {
      c.driveSyncedAt = null;
    });
    expect(await dirtyIds()).toEqual(['a']);
    await db.cases.toCollection().modify((c) => {
      c.driveSyncedAt = c.updatedAt;
    });
    expect(await cleanIds()).toEqual(['a']);
  });

  it('put over an existing case (a whole new record without the mark) sets the mark again', async () => {
    await db.cases.add(base('a', { driveSyncedAt: 10 }));
    expect(await cleanIds()).toEqual(['a']);
    await db.cases.put(base('a', { updatedAt: 20, driveSyncedAt: 10 }));
    expect(await dirtyIds()).toEqual(['a']);
    await db.cases.put({ ...base('a', { updatedAt: 20, driveSyncedAt: 20 }), dirty: 1 });
    expect(await cleanIds()).toEqual(['a']);
    await db.cases.bulkPut([base('a', { updatedAt: 30, driveSyncedAt: 20 })]);
    expect(await dirtyIds()).toEqual(['a']);
  });

  it('inside a transaction, and through bulkUpdate-style writes', async () => {
    await db.transaction('rw', db.cases, async () => {
      await db.cases.add(base('a'));
      await db.cases.update('a', { driveSyncedAt: 10 });
      await db.cases.add(base('b'));
    });
    expect(await cleanIds()).toEqual(['a']);
    expect(await dirtyIds()).toEqual(['b']);
    await db.cases.bulkUpdate([{ key: 'b', changes: { driveSyncedAt: 10 } }]);
    expect(await cleanIds()).toEqual(['a', 'b']);
  });

  it('a case without a stamp at all is dirty, and one never edited since its stamp is clean', async () => {
    await db.cases.add(base('a', { updatedAt: 0 }));
    expect(await cleanIds()).toEqual(['a']);
    await db.cases.add(base('b', { driveSyncedAt: null }));
    expect(await dirtyIds()).toEqual(['b']);
  });

  it('syncId is an index: a case is found by it without reading the others', async () => {
    await db.cases.bulkAdd([base('a'), base('b')]);
    expect((await db.cases.where('syncId').equals('sync-b').first())?.id).toBe('b');
    expect(await db.cases.where('syncId').equals('nope').first()).toBeUndefined();
  });
});

describe('the upgrade to version 9', () => {
  it('fills the dirty mark of the cases that already exist', async () => {
    const n = `dirty-up-${Date.now()}`;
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
    await old.table('cases').bulkPut([base('x', { driveSyncedAt: 10 }), base('y', { updatedAt: 50, driveSyncedAt: 10 }), base('z', { driveSyncedAt: null })]);
    old.close();
    const up = new CaseCaptureDB(n);
    await up.open();
    try {
      expect(((await up.cases.where('dirty').equals(1).primaryKeys()) as string[]).sort()).toEqual(['y', 'z']);
      expect((await up.cases.where('dirty').equals(0).primaryKeys()) as string[]).toEqual(['x']);
    } finally {
      up.close();
      await Dexie.delete(n);
    }
  });
});
