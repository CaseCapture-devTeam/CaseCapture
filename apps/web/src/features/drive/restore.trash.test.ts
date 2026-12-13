import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { runRestore, type RestoreDeps } from './restore';
import { parseCaseBackup, caseBackupFile } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** When two copies of a case meet, the content is the newer copy's (as ever); whether it is in the trash is the later trash action's. */
let userId: string;
let n = 0;
let drive: FakeDrive;
let clock: number;

function deps(over: Partial<RestoreDeps> = {}): RestoreDeps {
  return {
    db,
    provider: drive,
    now: () => ++clock,
    check: () => undefined,
    isOpen: () => false,
    labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
    placeholder: () => pic(1, 'image/png'),
    newId: () => 'made-up-id',
    onProgress: () => undefined,
    ...over,
  };
}
const run = () => runRestore(deps(), { confirmed: true, declined: false });
const named = (id: string, at: number, name: string, over: Partial<CaseRecord> = {}): CaseRecord => {
  const c = makeCase(id, at, over);
  return { ...c, patient: { ...c.patient, name } };
};
/** This device matched Drive at `synced`. */
const have = (c: CaseRecord, synced = c.updatedAt) => db.cases.put({ ...c, driveSyncedAt: synced });

beforeEach(async () => {
  userId = `drive-restore-trash-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  clock = 10_000_000;
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('newer copy in Drive, nothing changed here since (restore)', () => {
  it('this device trashed it LATER than the copy says: the content of the newer copy comes in, the case stays in the trash, and Drive is to be told', async () => {
    await have(named('c1', 5000, 'Old', { deletedAt: 6000, trashAct: { at: 6000, on: true } }), 5000);
    // The other device saved by itself afterwards (later updatedAt) and never knew about the trash.
    drive.seedCase(named('c1', 8000, 'Edited elsewhere'));
    await run();
    const row = (await db.cases.get('c1'))!;
    expect(row.patient.name).toBe('Edited elsewhere');
    expect(row).toMatchObject({ deletedAt: 6000, trashAct: { at: 6000, on: true } });
    // marked to go back to Drive: waiting (updatedAt newer than the copy it matches)
    expect(row.driveSyncedAt).toBe(8000);
    expect(row.updatedAt).toBeGreaterThan(8000);
  });

  it('the other device trashed it later: the case goes to the trash here and nothing needs to be sent', async () => {
    await have(named('c1', 5000, 'Old'), 5000);
    drive.seedCase(named('c1', 8000, 'New', { deletedAt: 7500, trashAct: { at: 7500, on: true } }));
    await run();
    const row = (await db.cases.get('c1'))!;
    expect(row).toMatchObject({ deletedAt: 7500, trashAct: { at: 7500, on: true }, updatedAt: 8000, driveSyncedAt: 8000 });
  });

  it('brought back from the trash on the other device (stamp on:false, later): it is back here', async () => {
    await have(named('c1', 5000, 'Old', { deletedAt: 4000, trashAct: { at: 4000, on: true } }), 5000);
    drive.seedCase(named('c1', 8000, 'Old', { deletedAt: null, trashAct: { at: 7000, on: false } }));
    await run();
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 7000, on: false }, updatedAt: 8000 });
  });

  it('both changed: the newer content wins as always, the version of the other is kept, and the trash is still the later action\'s', async () => {
    await have(named('c1', 6000, 'Mine', { deletedAt: 5500, trashAct: { at: 5500, on: true } }), 5000);
    drive.seedCase(named('c1', 8000, 'Theirs', { deletedAt: null, trashAct: { at: 5600, on: false } }));
    const out = await run();
    expect(out.conflicts).toBe(1);
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 5600, on: false } });
    expect(await db.snapshots.count()).toBe(1);
  });
});

describe('this device\'s copy is the newer one but Drive changed too (kept, the other is saved as a version)', () => {
  it('the later trash action of the other device still puts the case in the trash here', async () => {
    await have(named('c1', 9000, 'Mine'), 5000);
    drive.seedCase(named('c1', 7000, 'Theirs', { deletedAt: 6500, trashAct: { at: 6500, on: true } }));
    const out = await run();
    expect(out.conflicts).toBe(1);
    const row = (await db.cases.get('c1'))!;
    expect(row.patient.name).toBe('Mine');
    expect(row).toMatchObject({ deletedAt: 6500, trashAct: { at: 6500, on: true }, updatedAt: 9000 });
    expect(row.updatedAt).toBeGreaterThan(row.driveSyncedAt!); // still waiting to go up with the trash
  });

  it('this device\'s later restore beats the other device\'s earlier trash', async () => {
    await have(named('c1', 9000, 'Mine', { deletedAt: null, trashAct: { at: 8000, on: false } }), 5000);
    drive.seedCase(named('c1', 7000, 'Theirs', { deletedAt: 6500, trashAct: { at: 6500, on: true } }));
    await run();
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 8000, on: false } });
  });
});

describe('copies from older versions of the app (no stamp)', () => {
  it('neither has a stamp: a trashed copy wins, whichever side it is on', async () => {
    await have(named('c1', 5000, 'Old', { deletedAt: 4500 }), 5000);
    drive.seedCase(named('c1', 8000, 'New elsewhere')); // older version, untrashed, newer content
    await run();
    const row = (await db.cases.get('c1'))!;
    expect(row.patient.name).toBe('New elsewhere');
    expect(row.deletedAt).toBe(4500);
    expect(row.updatedAt).toBeGreaterThan(8000); // goes back to Drive

    await have(named('c2', 5000, 'Old'), 5000);
    drive.seedCase(named('c2', 8000, 'New', { deletedAt: 7000 }));
    await run();
    expect((await db.cases.get('c2'))!.deletedAt).toBe(7000);
  });

  it('a stamp against none: the stamped side counts, a missing stamp is "never"', async () => {
    await have(named('c1', 5000, 'Old', { deletedAt: null, trashAct: { at: 4000, on: false } }), 5000);
    drive.seedCase(named('c1', 8000, 'New', { deletedAt: 7000 })); // trashed by an older version, no stamp
    await run();
    expect((await db.cases.get('c1'))!.deletedAt).toBeNull();
  });

  it('the stamp is kept when an older-version copy wins the content', async () => {
    await have(named('c1', 5000, 'Old', { deletedAt: 4500, trashAct: { at: 4500, on: true } }), 5000);
    drive.seedCase(named('c1', 8000, 'New'));
    await run();
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: 4500, trashAct: { at: 4500, on: true } });
  });
});

describe('what a pass costs', () => {
  it('nothing changed anywhere: the case files are not read at all', async () => {
    await have(named('c1', 5000, 'Same'));
    await have(named('c2', 6000, 'Same', { deletedAt: 5500, trashAct: { at: 5500, on: true } }));
    drive.seedCase(named('c1', 5000, 'Same'));
    drive.seedCase(named('c2', 6000, 'Same', { deletedAt: 5500, trashAct: { at: 5500, on: true } }));
    await run();
    await run();
    expect(drive.count('getCase')).toBe(0);
  });
});

describe('a case brought back from a file comes back with its pictures', () => {
  it('the deletion notes of its pictures (made when it was deleted) do not keep them out', async () => {
    await db.tombstones.bulkPut([
      { id: 'case:c1', kind: 'case', refId: 'c1', caseId: 'c1', at: 7000 },
      { id: 'photo:c1-p0', kind: 'photo', refId: 'c1-p0', caseId: 'c1', at: 7000 },
    ]);
    const photos: PhotoRecord[] = [makePhoto('c1', 0)];
    drive.seedCase(makeCase('c1', 5000, { revivedAt: 7500 }), photos);
    const out = await run();
    expect(out).toMatchObject({ restored: 1, added: 1 });
    expect(await db.cases.get('c1')).toMatchObject({ revivedAt: 7500 });
    expect((await db.photos.toArray()).map((p) => p.id)).toEqual(['c1-p0']);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('without revivedAt the same copy stays out, with its pictures', async () => {
    await db.tombstones.bulkPut([{ id: 'case:c1', kind: 'case', refId: 'c1', caseId: 'c1', at: 7000 }]);
    drive.seedCase(makeCase('c1', 9000), [makePhoto('c1', 0)]);
    await run();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(await db.photos.count()).toBe(0);
  });
});

describe('the case file carries the two new fields tolerantly', () => {
  const file = (over: Record<string, unknown>) => {
    const f = caseBackupFile(makeCase('c1', 5000), [], 5000);
    return JSON.parse(JSON.stringify({ ...f, case: { ...f.case, ...over } })) as unknown;
  };
  it('travel with the case', () => {
    const f = caseBackupFile(makeCase('c1', 5000, { revivedAt: 9, trashAct: { at: 7, on: true }, deletedAt: 7 }), [], 5000);
    const parsed = parseCaseBackup(JSON.parse(JSON.stringify(f)));
    expect(parsed.ok && parsed.file.case).toMatchObject({ revivedAt: 9, trashAct: { at: 7, on: true }, deletedAt: 7 });
  });
  it('a damaged value is dropped, the case is still read', () => {
    const parsed = parseCaseBackup(file({ revivedAt: 'soon', trashAct: { at: 'x', on: 1 } }));
    expect(parsed.ok && 'revivedAt' in parsed.file.case).toBe(false);
    expect(parsed.ok && 'trashAct' in parsed.file.case).toBe(false);
    expect(parsed.ok).toBe(true);
  });
  it('an older file without them is read as before', () => {
    const parsed = parseCaseBackup(file({}));
    expect(parsed.ok && parsed.file.case.revivedAt).toBeUndefined();
  });
});
