import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { restoreCase, saveCase, trashCase, deleteCaseForever } from '@/features/cases/repo';
import { exportBackup, importBackup } from '@/storage/backup';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The owner's rule, with three devices of one dentist and one Drive: whatever he does with a case on one device (trash it, bring it back, delete it for
 * good) every other device mirrors, with nothing asked, even when the case is open there, when that device saves by itself after the removal, and when its
 * clock runs ahead. Each device is its own database; a "pass" is a fresh engine run on that device (restore first, then upload), like the real app.
 */

type Dev = 'A' | 'B' | 'C';
const DEVICES: Dev[] = ['A', 'B', 'C'];
const HOUR = 3_600_000;
/** Device C's clock runs an hour ahead. */
const SKEW: Record<Dev, number> = { A: 0, B: 0, C: HOUR };

let drive: FakeDrive;
let tag: string;
let n = 0;
let tick: number;
let current: Dev = 'A';
/** Cases open in the editor of each device. */
let openOn: Record<Dev, Set<string>>;
/** What each device's editor was told: [caseId, why]. */
let told: Record<Dev, [string, string][]>;

const dbName = (d: Dev) => `${tag}-${d}`;
/** Time passes (seconds) and the next device acts. */
const later = (seconds = 60) => void (tick += seconds * 1000);

async function on(d: Dev) {
  current = d;
  return openUserDb(dbName(d));
}

/** One backup pass on a device: a fresh engine (so the Drive is looked at), run once. */
async function pass(d: Dev, opts: { confirmed?: boolean } = {}) {
  const database = await on(d);
  const engine = createDriveEngine({
    db: database,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: {
      isOpen: (id) => openOn[d].has(id),
      // The editor lets go of the case: it is not open there any more.
      onOpenGone: (id, why) => {
        told[d].push([id, why]);
        openOn[d].delete(id);
      },
      labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
      placeholder: () => pic(1, 'image/png'),
    },
  });
  engine.start();
  try {
    if (opts.confirmed) await engine.restoreNow();
    else await engine.runPass();
  } finally {
    engine.stop();
  }
}
/** Every device looks at Drive and sends what it has, a few rounds in a row (A, then B, then C, ...). */
async function settle(rounds = 3) {
  for (let r = 0; r < rounds; r++)
    for (const d of DEVICES) {
      later();
      await pass(d);
    }
}
const caseOn = async (d: Dev, id = 'c1'): Promise<CaseRecord | undefined> => (await on(d)).cases.get(id);
const trashedOn = async (d: Dev) => !!(await caseOn(d))?.deletedAt;

beforeEach(async () => {
  tag = `removal-dev-${++n}`;
  tick = 1_900_000_000_000;
  drive = new FakeDrive();
  openOn = { A: new Set(), B: new Set(), C: new Set() };
  told = { A: [], B: [], C: [] };
  vi.spyOn(Date, 'now').mockImplementation(() => tick + SKEW[current]);
  // The dentist's case lives on A; B and C get it from Drive.
  await on('A');
  await db.cases.put(makeCase('c1', tick - 10_000, { patient: { ...makeCase('x').patient, name: 'Ali' } }));
  await db.photos.put(makePhoto('c1', 0));
  await pass('A');
  later();
  await pass('B', { confirmed: true });
  later();
  await pass('C', { confirmed: true });
  later();
  for (const d of DEVICES) expect(await caseOn(d)).toBeDefined();
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const d of DEVICES) await deleteUserDb(dbName(d));
  closeUserDb();
});

/** B and C have the case open; each keeps its copy in memory, as the editor does. */
async function bothOpen() {
  const copies = {} as Record<'B' | 'C', CaseRecord>;
  for (const d of ['B', 'C'] as const) {
    copies[d] = structuredClone((await caseOn(d))!);
    openOn[d].add('c1');
  }
  return copies;
}

describe('moved to the trash on A', () => {
  it('B (saving by itself afterwards, case open) and C (clock an hour ahead, case open) end with it in the trash, and it stays so', async () => {
    const copies = await bothOpen();
    await on('A');
    await trashCase('c1');
    later();
    await pass('A');
    // B and C autosave their stale copies before they have looked at Drive: later updatedAt than A's trash.
    later();
    await on('B');
    await saveCase(structuredClone(copies.B));
    await on('C');
    await saveCase(structuredClone(copies.C));
    expect((await caseOn('C'))!.updatedAt).toBeGreaterThan((await caseOn('A'))!.updatedAt + HOUR / 2);
    expect(await trashedOn('B')).toBe(false);

    await settle(3);

    for (const d of DEVICES) expect(await trashedOn(d)).toBe(true);
    for (const d of DEVICES) expect((await caseOn(d))!.trashAct).toMatchObject({ on: true });
    // The editors of B and C let go, once each.
    expect(told.B).toEqual([['c1', 'trashed']]);
    expect(told.C).toEqual([['c1', 'trashed']]);
    expect(told.A).toEqual([]);
    // Drive agrees, and further passes change nothing (no ping-pong between the devices).
    const file = JSON.parse(drive.cases.get('c1')!.json) as { case: CaseRecord };
    expect(file.case.deletedAt).toBeTruthy();
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
    for (const d of DEVICES) expect(await trashedOn(d)).toBe(true);
  });

  it('a late autosave of the stale copy on B, after it knows about the trash, does not bring the case out of the trash', async () => {
    const copies = await bothOpen();
    await on('A');
    await trashCase('c1');
    later();
    await pass('A');
    later();
    await pass('B');
    expect(await trashedOn('B')).toBe(true);
    later();
    await on('B');
    await saveCase(structuredClone(copies.B)); // the editor that was open still holds the old, untrashed copy
    await settle(2);
    for (const d of DEVICES) expect(await trashedOn(d)).toBe(true);
  });

  it('then brought back from the trash on A: it is back on all three, and stays', async () => {
    const copies = await bothOpen();
    await on('A');
    await trashCase('c1');
    later();
    await pass('A');
    later();
    await on('B');
    await saveCase(structuredClone(copies.B));
    await settle(2);
    for (const d of DEVICES) expect(await trashedOn(d)).toBe(true);

    later(120);
    await on('A');
    await restoreCase('c1');
    later();
    // C saves by itself too, with its clock an hour ahead, while it still thinks the case is in the trash
    await on('C');
    await saveCase(structuredClone(copies.C));
    await settle(3);
    for (const d of DEVICES) expect(await trashedOn(d)).toBe(false);
    for (const d of DEVICES) expect((await caseOn(d))!.trashAct).toMatchObject({ on: false });
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });

  it('the content of a newer copy and the trash of the later action both win: C (clock ahead) edits, A trashes a little later without having looked', async () => {
    await on('C');
    const c0 = (await caseOn('C'))!;
    await saveCase({ ...c0, patient: { ...c0.patient, name: 'Ali Hassan' } });
    later();
    await pass('C');
    later();
    await on('A');
    await trashCase('c1'); // A has not looked at Drive yet: it trashes its older content; its action is later, but its updatedAt is behind C's clock
    later();
    await settle(3);
    for (const d of DEVICES) {
      const c = (await caseOn(d))!;
      expect(c.deletedAt).toBeTruthy();
      expect(c.patient.name).toBe('Ali Hassan');
    }
  });
});

describe('deleted for good on A', () => {
  it('B (saving by itself afterwards) and C (clock an hour ahead), both with the case open, lose it too; it stays gone after many passes', async () => {
    const copies = await bothOpen();
    await on('A');
    await deleteCaseForever('c1');
    later();
    await pass('A');
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });

    later();
    await on('B');
    await saveCase(structuredClone(copies.B)); // saves by itself after the removal: the newest copy anywhere
    await on('C');
    await saveCase(structuredClone(copies.C));
    expect((await caseOn('C'))!.updatedAt).toBeGreaterThan((await drive.cases.get('c1')!.updatedAt) + HOUR / 2);

    await settle(4);

    for (const d of DEVICES) {
      expect(await caseOn(d)).toBeUndefined();
      expect(await (await on(d)).photos.count()).toBe(0);
      expect(await (await on(d)).tombstones.get('case:c1')).toBeDefined();
    }
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });
    expect(drive.count('putCase:c1')).toBe(1); // only A's first upload; nothing wrote the case again
    expect(told.B).toEqual([['c1', 'deleted']]);
    expect(told.C).toEqual([['c1', 'deleted']]);
    expect(told.A).toEqual([]);

    // The editors that were open let go: a late save of the copy in memory writes nothing.
    for (const d of ['B', 'C'] as const) {
      await on(d);
      await saveCase(structuredClone(copies[d]));
      expect(await caseOn(d)).toBeUndefined();
    }
    await settle(2);
    for (const d of DEVICES) expect(await caseOn(d)).toBeUndefined();
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });
  });

  it('a later upload from a device that has not looked at Drive yet (clock ahead) does not bring it back', async () => {
    await on('A');
    await deleteCaseForever('c1');
    later();
    await pass('A');
    // C never looked: its copy is edited, with its clock an hour ahead, and it looks at Drive first in the pass (restore, then upload)
    later();
    await on('C');
    const c = (await caseOn('C'))!;
    await saveCase({ ...c, patient: { ...c.patient, name: 'Edited on C' } });
    await settle(3);
    for (const d of DEVICES) expect(await caseOn(d)).toBeUndefined();
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });
  });

  it('a live copy written to Drive afterwards by a device on an older version is not brought in; Drive is told again, once per pass, and settles', async () => {
    await on('A');
    await deleteCaseForever('c1');
    later();
    await pass('A');
    await settle(1);
    // a device on an older app version uploads its stale copy, with a time far later than the deletion
    drive.seedCase(makeCase('c1', tick + 3 * HOUR));
    expect(drive.cases.get('c1')).toMatchObject({ deleted: false });

    later();
    const before = drive.count('markDeleted');
    await pass('A');
    expect(await caseOn('A')).toBeUndefined();
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });
    expect(drive.count('markDeleted')).toBe(before + 1);

    await settle(3);
    for (const d of DEVICES) expect(await caseOn(d)).toBeUndefined();
    expect(drive.count('markDeleted')).toBe(before + 1); // not in a loop
  });

  it('importing a backup file that holds the case brings it back on purpose; it survives passes on the other devices', async () => {
    // A backup file made before the deletion (without pictures, to keep the file simple).
    await on('A');
    await db.photos.clear();
    const file = await exportBackup();
    await deleteCaseForever('c1');
    later();
    await settle(2);
    for (const d of DEVICES) expect(await caseOn(d)).toBeUndefined();

    later(300);
    await on('A');
    expect(await importBackup(file)).toEqual({ cases: 1 });
    const back = (await caseOn('A'))!;
    expect(back.revivedAt).toBeGreaterThan((await db.tombstones.get('case:c1'))?.at ?? 0);
    expect(await db.tombstones.get('case:c1')).toBeUndefined();

    await settle(4);
    for (const d of DEVICES) {
      const c = (await caseOn(d))!;
      expect(c).toBeDefined();
      expect(c.patient.name).toBe('Ali');
      expect(c.revivedAt).toBeDefined();
      expect(await (await on(d)).tombstones.get('case:c1')).toBeUndefined();
    }
    expect(drive.cases.get('c1')).toMatchObject({ deleted: false });
    const before = drive.count('putCase:c1');
    await settle(2);
    expect(drive.count('putCase:c1')).toBe(before);
  });
});

describe('older versions (no trash stamp)', () => {
  it('a copy from an older version that was trashed (deletedAt, no stamp) puts the case in the trash on a device whose copy has no stamp either', async () => {
    // an older-version device wrote this: trashed, newer, no stamp
    const c = (await caseOn('A'))!;
    drive.seedCase({ ...c, updatedAt: tick + 5000, deletedAt: tick + 5000 });
    later(10);
    await pass('B');
    expect(await trashedOn('B')).toBe(true);
    expect((await caseOn('B'))!.trashAct).toBeUndefined();
  });

  it('a stamped restore beats an older-version trashed copy; the other side follows', async () => {
    await on('A');
    await trashCase('c1');
    later();
    await pass('A');
    later();
    await settle(1);
    later();
    await on('A');
    await restoreCase('c1');
    later();
    await pass('A');
    // an older-version device that never saw the restore re-uploads its trashed copy (no stamp), later than the restore
    const c = (await caseOn('A'))!;
    const { trashAct: _stamp, ...bare } = c;
    drive.seedCase({ ...bare, updatedAt: tick + 9000, deletedAt: tick + 9000 });
    later(20);
    await settle(3);
    for (const d of DEVICES) expect(await trashedOn(d)).toBe(false);
  });
});
