import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { CaseCaptureDB } from './db';

/** The device database exactly as version 4 of the app left it (including the table that version 5 removes). */
function openAsVersion4(name: string) {
  const old = new Dexie(name);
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
  return old;
}

describe('database upgrade from version 4 to 5', () => {
  it('keeps every table’s data, gives each photo an updatedAt from createdAt, adds tombstones and drops the unused syncQueue', async () => {
    const name = `upgrade-v5-${Date.now()}`;
    const old = openAsVersion4(name);
    await old.open();
    expect(old.tables.map((t) => t.name)).toContain('syncQueue');
    await old.table('cases').bulkPut([
      { id: 'c1', specialty: 'endo', status: 'draft', tags: ['a'], createdAt: 1, updatedAt: 2, deletedAt: null, syncId: 'sync-1', countedAt: 5 },
      { id: 'c2', specialty: 'ortho', status: 'active', tags: [], createdAt: 3, updatedAt: 4, deletedAt: 9, syncId: 'sync-2', countedAt: null },
    ]);
    await old.table('photos').bulkPut([
      { id: 'p1', caseId: 'c1', name: 'a', category: 'x', order: 0, cover: false, createdAt: 111 },
      { id: 'p2', caseId: 'c1', name: 'b', category: 'y', order: 1, cover: true, createdAt: 222, hash: 'abcdefabcdefabcd' },
      // A photo that somehow already has a stamp keeps it.
      { id: 'p3', caseId: 'c2', name: 'c', category: 'z', order: 0, cover: false, createdAt: 333, updatedAt: 999 },
    ]);
    await old.table('snapshots').put({ id: 's1', caseId: 'c1', at: 7, label: 'v', data: {} });
    await old.table('learned').put({ id: 'f::x', field: 'f', value: 'x', count: 1, lastUsed: 1, custom: false, pinned: false, hidden: false });
    await old.table('pairs').put({ id: 'a||b', a: 'a', b: 'b', count: 2 });
    await old.table('corrections').add({ specialty: 'endo', features: [1], nameHint: '', from: 'a', to: 'b', at: 1 });
    await old.table('kv').put({ key: 'settings', value: { doctor: 'Mona' } });
    await old.table('templates').put({ id: 't1', baseId: 'endo', updatedAt: 1 });
    await old.table('outbox').put({ id: 'o1', type: 'case_created', at: 1, data: {}, attempts: 0 });
    await old.table('pendingRequests').put({ id: 'r1', createdAt: 1 });
    await old.table('syncQueue').add({ kind: 'case', caseId: 'c1', attempts: 0, nextAt: 1 });
    old.close();

    const upgraded = new CaseCaptureDB(name);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(5);
      expect(upgraded.tables.map((t) => t.name)).not.toContain('syncQueue');
      expect(upgraded.tables.map((t) => t.name)).toContain('tombstones');
      expect(await upgraded.tombstones.count()).toBe(0);

      const photos = await upgraded.photos.orderBy('id').toArray();
      expect(photos.map((p) => [p.id, p.updatedAt])).toEqual([
        ['p1', 111],
        ['p2', 222],
        ['p3', 999],
      ]);
      expect(photos[1]).toMatchObject({ name: 'b', category: 'y', order: 1, cover: true, hash: 'abcdefabcdefabcd', caseId: 'c1' });

      expect((await upgraded.cases.orderBy('id').toArray()).map((c) => [c.id, c.updatedAt, c.deletedAt, c.syncId, c.countedAt])).toEqual([
        ['c1', 2, null, 'sync-1', 5],
        ['c2', 4, 9, 'sync-2', null],
      ]);
      expect(await upgraded.snapshots.count()).toBe(1);
      expect(await upgraded.learned.count()).toBe(1);
      expect(await upgraded.pairs.count()).toBe(1);
      expect(await upgraded.corrections.count()).toBe(1);
      expect((await upgraded.kv.get('settings'))?.value).toEqual({ doctor: 'Mona' });
      expect(await upgraded.templates.count()).toBe(1);
      expect(await upgraded.outbox.count()).toBe(1);
      expect(await upgraded.pendingRequests.count()).toBe(1);

      // The old indexes still work and the new table is usable.
      expect((await upgraded.photos.where('[caseId+order]').between(['c1', -Infinity], ['c1', Infinity]).toArray()).map((p) => p.id)).toEqual(['p1', 'p2']);
      expect(await upgraded.photos.where('createdAt').equals(222).count()).toBe(1);
      await upgraded.tombstones.put({ id: 'case:c9', kind: 'case', refId: 'c9', caseId: 'c9', at: 5 });
      expect((await upgraded.tombstones.where('kind').equals('case').toArray()).map((t) => t.refId)).toEqual(['c9']);
      expect((await upgraded.tombstones.where('caseId').equals('c9').count())).toBe(1);
      expect((await upgraded.tombstones.where('at').equals(5).count())).toBe(1);
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });

  it('a brand-new database is created straight at version 5', async () => {
    const name = `fresh-v5-${Date.now()}`;
    const fresh = new CaseCaptureDB(name);
    await fresh.open();
    try {
      expect(fresh.verno).toBe(5);
      expect(await fresh.tombstones.count()).toBe(0);
    } finally {
      fresh.close();
      await Dexie.delete(name);
    }
  });
});
