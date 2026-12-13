import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase, deleteCasesForever, restoreCase, restoreCases, saveCase, trashCase, trashCases } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

/** The trash is the dentist's own act, stamped on its own; a save of the case never changes it. */
beforeAll(async () => {
  await openUserDb('repo-trash-test');
});
afterAll(async () => {
  await deleteUserDb('repo-trash-test');
});
beforeEach(async () => {
  await db.cases.clear();
  await db.tombstones.clear();
  await db.photos.clear();
  await db.snapshots.clear();
  vi.restoreAllMocks();
});

async function seed() {
  const c = blankCase(getSpecialty('endo'));
  await db.cases.add(c);
  return c;
}

describe('trashing and restoring leave their own stamp', () => {
  it('trashCase / restoreCase set deletedAt, move updatedAt and write trashAct {at, on}', async () => {
    const c = await seed();
    await trashCase(c.id);
    const t = (await db.cases.get(c.id))!;
    expect(t.deletedAt).toBeTruthy();
    expect(t.trashAct).toEqual({ at: t.deletedAt, on: true });
    expect(t.updatedAt).toBeGreaterThanOrEqual(t.deletedAt!);
    await restoreCase(c.id);
    const r = (await db.cases.get(c.id))!;
    expect(r.deletedAt).toBeNull();
    expect(r.trashAct!.on).toBe(false);
    expect(r.trashAct!.at).toBeGreaterThan(t.trashAct!.at);
    expect(r.updatedAt).toBeGreaterThan(t.updatedAt);
  });

  it('the bulk versions do the same for every case', async () => {
    const a = await seed();
    const b = await seed();
    expect(await trashCases([a.id, b.id])).toBe(2);
    for (const id of [a.id, b.id]) expect((await db.cases.get(id))!.trashAct).toMatchObject({ on: true });
    expect(await restoreCases([a.id, b.id])).toBe(2);
    for (const id of [a.id, b.id]) expect((await db.cases.get(id))).toMatchObject({ deletedAt: null, trashAct: { on: false } });
  });

  it('a clock that runs behind cannot make the action look older than what this device already sent or stamped', async () => {
    const c = await seed();
    await db.cases.update(c.id, { updatedAt: 9_000_000_000_000, driveSyncedAt: 9_000_000_000_000, trashAct: { at: 8_000_000_000_000, on: false } });
    await trashCase(c.id);
    const t = (await db.cases.get(c.id))!;
    expect(t.updatedAt).toBeGreaterThan(9_000_000_000_000); // waiting to be sent, newer than the copy in Drive
    expect(t.trashAct!.at).toBeGreaterThan(8_000_000_000_000);
  });
});

describe('a save never changes the trash', () => {
  it('a stale copy of a trashed case (the open editor, a service) does not bring it out of the trash', async () => {
    const stale = await seed(); // what the editor holds: not trashed
    await trashCase(stale.id);
    await saveCase(structuredClone(stale));
    const row = (await db.cases.get(stale.id))!;
    expect(row.deletedAt).toBeTruthy();
    expect(row.trashAct).toMatchObject({ on: true });
  });

  it('a stale copy of a case brought back does not put it in the trash again, and the stamp is the database\'s', async () => {
    const c = await seed();
    await trashCase(c.id);
    const staleTrashed = structuredClone((await db.cases.get(c.id))!); // the editor loaded it while trashed
    await restoreCase(c.id);
    await saveCase(staleTrashed);
    const row = (await db.cases.get(c.id))!;
    expect(row.deletedAt).toBeNull();
    expect(row.trashAct).toMatchObject({ on: false });
  });

  it('a case never trashed stays that way, whatever the copy in memory says', async () => {
    const c = await seed();
    await saveCase({ ...structuredClone(c), deletedAt: 123, trashAct: { at: 123, on: true } });
    const row = (await db.cases.get(c.id))!;
    expect(row.deletedAt).toBeNull();
    expect(row.trashAct).toBeUndefined();
  });

  it('the memory that the case was brought back from a file only moves forward', async () => {
    const c = await seed();
    await db.cases.update(c.id, { revivedAt: 500 });
    await saveCase(structuredClone(c)); // an older copy: no revivedAt
    expect((await db.cases.get(c.id))!.revivedAt).toBe(500);
  });
});

describe('a case that is gone for good is not written back by a late save', () => {
  it('after "delete forever" a save of the copy in memory writes nothing', async () => {
    const c = await seed();
    await deleteCasesForever([c.id]);
    expect(await db.cases.get(c.id)).toBeUndefined();
    await saveCase(structuredClone(c));
    expect(await db.cases.get(c.id)).toBeUndefined();
  });

  it('a new case (no note) is saved as usual', async () => {
    const c = blankCase(getSpecialty('endo'));
    await saveCase(c);
    expect(await db.cases.get(c.id)).toBeDefined();
  });

  it('a case deleted again after it was brought back from a file gets a note later than that moment', async () => {
    const c = await seed();
    const future = Date.now() + 10 * 60_000; // a device whose clock ran ahead brought it back
    await db.cases.update(c.id, { revivedAt: future });
    await deleteCasesForever([c.id]);
    expect((await db.tombstones.get(`case:${c.id}`))!.at).toBeGreaterThan(future);
  });
});
