import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase, deleteCaseForever, duplicateCase, saveCase, trashCase } from '@/features/cases/repo';
import { CaseCaptureDB, closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ensureSyncId } from './syncId';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let userId: string;
let n = 0;

beforeEach(async () => {
  userId = `syncid-test-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const events = () => db.outbox.orderBy('at').toArray();

describe('ensureSyncId()', () => {
  it('backfills a missing id once and stays stable, even with concurrent callers and stale copies', async () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    delete c.syncId; // an old case, saved before sync ids existed
    await saveCase(c);

    const [a, b] = await Promise.all([ensureSyncId(c), ensureSyncId({ id: c.id })]);
    expect(a).toMatch(UUID);
    expect(b).toBe(a);
    expect((await db.cases.get(c.id))?.syncId).toBe(a);
    // a stale in-memory copy (no id) still resolves to the saved one, and one that has it is returned as is
    expect(await ensureSyncId({ id: c.id })).toBe(a);
    expect(await ensureSyncId({ id: c.id, syncId: a })).toBe(a);
  });

  it('new cases get a uuid up front, and a copy gets its own id and starts uncounted', async () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    c.countedAt = Date.now();
    await saveCase(c);
    expect(c.syncId).toMatch(UUID);

    const copyId = await duplicateCase(c.id, false);
    const copy = await db.cases.get(copyId!);
    expect(copy?.syncId).toMatch(UUID);
    expect(copy?.syncId).not.toBe(c.syncId);
    expect(copy?.countedAt).toBeNull();
  });
});

describe('database upgrade to version 2', () => {
  it('gives every existing case a sync id and countedAt = null, and adds the outbox', async () => {
    const name = `upgrade-test-${n}`;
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
    await old.open();
    await old.table('cases').bulkPut([
      { id: 'old1', specialty: 'general', status: 'draft', tags: [], createdAt: 1, updatedAt: 1, deletedAt: null },
      { id: 'old2', specialty: 'general', status: 'active', tags: [], createdAt: 2, updatedAt: 2, deletedAt: null },
    ]);
    old.close();

    const upgraded = new CaseCaptureDB(name);
    await upgraded.open();
    try {
      const rows = await upgraded.cases.toArray();
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.syncId).toMatch(UUID);
        expect(r.countedAt).toBeNull();
      }
      expect(new Set(rows.map((r) => r.syncId)).size).toBe(2);
      expect(await upgraded.outbox.count()).toBe(0);
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });
});

describe('case events written by the repository', () => {
  it('reports a real deletion with the sync id, but not moving to the trash', async () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    await saveCase(c);
    await trashCase(c.id);
    await new Promise((r) => setTimeout(r, 30));
    expect(await events()).toHaveLength(0);

    await deleteCaseForever(c.id);
    await vi.waitFor(async () => expect(await events()).toHaveLength(1));
    const [ev] = await events();
    expect(ev.type).toBe('case_deleted');
    expect(ev.data).toEqual({ caseId: c.syncId });
    expect(syncEventSchema.safeParse({ id: ev.id, type: ev.type, at: ev.at, data: ev.data }).success).toBe(true);
  });

  it('a duplicate reports case_created (with its own sync id) and feature_used, without any patient text', async () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    c.patient.name = 'Jane Doe';
    c.findings = [{ text: 'secret finding', flag: false }];
    await saveCase(c);
    const copyId = await duplicateCase(c.id, true);
    await vi.waitFor(async () => expect(await events()).toHaveLength(2));
    const list = await events();
    const created = list.find((e) => e.type === 'case_created')!;
    const used = list.find((e) => e.type === 'feature_used')!;
    expect(created.data).toMatchObject({ caseId: (await db.cases.get(copyId!))?.syncId, specialty: 'general' });
    expect(used.data).toEqual({ feature: 'template', specialty: 'general' });
    expect(JSON.stringify(list)).not.toMatch(/Jane|secret/);
  });
});
