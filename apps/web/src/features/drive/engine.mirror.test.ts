import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine, type EngineStatus } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { caseBackupFile, type CaseBackupFile } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * A case file that came through the instant mirror (no pictures) goes through the very same restore code as one read from Drive: the open-case rules (a calm moment, the kept
 * copy, "Update now"), the decision and the merge. These tests drive `engine.applyMirror` with the Drive fake behind it, and watch that Drive is never asked for anything.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let statuses: EngineStatus[];
let clock: number;
let open: Set<string>;
let calm: boolean;
let forced: Set<string>;
let replaced: { id: string; quiet: boolean }[];

function make() {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => clock,
    isOnline: () => true,
    onStatus: (s) => void statuses.push(s),
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: {
      isOpen: (id) => open.has(id),
      mayReplaceOpen: (id, kind) => forced.has(id) || (calm && kind === 'newer'),
      onOpenReplaced: (id, opts) => void replaced.push({ id, quiet: opts?.quiet === true }),
      labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }),
      placeholder: () => pic(1, 'image/png'),
    },
  });
}

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
/** The mirrored file of the other device's version of the case, as the mirror hands it over (the case file Drive would hold, without pictures' bytes). */
const fileOf = (at: number, over: Partial<CaseRecord> = {}, photos = [makePhoto('c1', 0)]): CaseBackupFile => caseBackupFile(makeCase('c1', at, { syncId: CODE, ...over }), photos, at);
const doctor = async () => (await db.cases.get('c1'))!.doctor;
const drives = () => drive.calls.length;

async function setUp(over: Partial<CaseRecord> = {}) {
  await db.cases.put(makeCase('c1', 5000, { syncId: CODE, driveSyncedAt: 5000, ...over }));
  await db.photos.put({ ...makePhoto('c1', 0), driveFileId: 'f', driveSyncedAt: 1000, driveSig: '100:10:4x3:image/jpeg' });
}

beforeEach(async () => {
  userId = `drive-mirror-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  statuses = [];
  clock = 10_000_000;
  open = new Set();
  calm = true;
  forced = new Set();
  replaced = [];
  make();
  engine.start();
  await engine.runPass();
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('applyMirror: a newer copy that came through the live line', () => {
  it('is written like a newer copy from Drive seen early: stamped as matching Drive at that version, nothing asked of Drive, nothing sent afterwards', async () => {
    await setUp();
    const calls = drives();
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'Dr Mirror' }))).result).toBe('applied');
    expect(await doctor()).toBe('Dr Mirror');
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 6000, driveSyncedAt: 6000 });
    expect(drives()).toBe(calls); // not one request to Drive
    // The next pass has nothing of this case to send.
    const before = drive.calls.filter((c) => c.startsWith('putCase')).length;
    await engine.runPass();
    expect(drive.calls.filter((c) => c.startsWith('putCase')).length).toBe(before);
    // The version waits to be confirmed by Drive (the sending device uploads it), nothing else.
    expect((await db.kv.get('drive.mirrorUnconfirmed'))?.value).toMatchObject({ c1: { at: 6000, prev: 5000 } });
  });

  it('the same version again, an older one, and a case this device does not have change nothing', async () => {
    await setUp();
    await engine.applyMirror(fileOf(6000, { doctor: 'six' }));
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'again' }))).result).toBe('ignored');
    expect((await engine.applyMirror(fileOf(5500, { doctor: 'older' }))).result).toBe('ignored');
    const other = caseBackupFile(makeCase('c9', 7000, { syncId: 'a1b2c3d4-0000-4000-8000-000000000009', doctor: 'x' }), [], 7000);
    expect((await engine.applyMirror(other)).result).toBe('ignored');
    expect(await doctor()).toBe('six');
    expect(await db.cases.get('c9')).toBeUndefined();
  });

  it('a copy that lists other pictures than this device has is NOT applied (nothing is written, no picture is created or taken away); it says Drive must bring the case', async () => {
    await setUp();
    const calls = drives();
    // A picture added elsewhere, then one taken away elsewhere.
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'x' }, [makePhoto('c1', 0), makePhoto('c1', 1)]))).result).toBe('needs_drive');
    expect((await engine.applyMirror(fileOf(6100, { doctor: 'y' }, []))).result).toBe('needs_drive');
    expect(await doctor()).toBe('');
    expect((await db.photos.where('caseId').equals('c1').toArray()).map((p) => p.id)).toEqual(['c1-p0']);
    expect(drives()).toBe(calls);
  });

  it('what is typed on the other device\'s picture details (name, cover) is text: it comes in at once', async () => {
    await setUp();
    expect((await engine.applyMirror(fileOf(6000, {}, [{ ...makePhoto('c1', 0), name: 'renamed.jpg', updatedAt: 6000 }]))).result).toBe('applied');
    expect((await db.photos.get('c1-p0'))!.name).toBe('renamed.jpg');
  });
});

describe('applyMirror and a case that is open in the editor', () => {
  it('at a calm moment the open case is replaced at once and loaded quietly (no notice for every tick)', async () => {
    await setUp();
    open.add('c1');
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'calm' }))).result).toBe('applied');
    expect(await doctor()).toBe('calm');
    expect(replaced).toEqual([{ id: 'c1', quiet: true }]);
  });

  it('while the dentist is typing it is HELD (the case on the device is as it was) and written from memory when it turns calm: no second fetch of anything', async () => {
    await setUp();
    open.add('c1');
    calm = false;
    const calls = drives();
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'waiting' }))).result).toBe('held');
    expect(await doctor()).toBe('');
    expect(engine.heldCases()).toEqual(['c1']);
    expect(statuses.at(-1)).toMatchObject({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: [] });
    expect(replaced).toEqual([]);

    calm = true;
    expect(engine.applyHeld('c1')).toBe(true);
    await vi.waitFor(async () => expect(await doctor()).toBe('waiting'));
    // (A copy that had to wait changes the screen after the dentist stopped typing: it is announced as any newer copy from another device is.)
    expect(replaced).toEqual([{ id: 'c1', quiet: false }]);
    expect(engine.heldCases()).toEqual([]);
    // Written from the copy kept in memory: Drive was not asked for the case at all.
    expect(drive.calls.slice(calls).filter((c) => c.startsWith('getCase') || c === 'listCases')).toEqual([]);
  });

  it('a case changed on both devices is held for the dentist\'s "Update now" (the bar), never replaced by itself; then the actions of both are in it', async () => {
    await setUp({ driveSyncedAt: 4000, doctor: 'typed here' }); // changed here since the last match with Drive
    open.add('c1');
    calm = true;
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'typed there' }))).result).toBe('held');
    expect(engine.heldCases()).toEqual(['c1']);
    expect(statuses.at(-1)).toMatchObject({ restoreHeldConflict: ['c1'] }); // the bar says it needs the dentist
    expect(await doctor()).toBe('typed here');
    expect(replaced).toEqual([]);

    forced.add('c1'); // "Update now"
    expect(engine.applyHeld('c1')).toBe(true);
    await vi.waitFor(async () => expect(await doctor()).toBe('typed there'));
    forced.delete('c1');
    expect(engine.heldCases()).toEqual([]);
  });

  it('a kept mirrored copy never turns into pictures: if the pictures changed while it waited, it is let go and Drive brings the case', async () => {
    await setUp();
    open.add('c1');
    calm = false;
    await engine.applyMirror(fileOf(6000, { doctor: 'waiting' }));
    expect(engine.heldCases()).toEqual(['c1']);
    // A picture is added here while the copy waits.
    await db.photos.put(makePhoto('c1', 1));
    calm = true;
    engine.applyHeld('c1');
    await new Promise((r) => setTimeout(r, 60));
    expect(await doctor()).toBe('');
    expect((await db.photos.where('caseId').equals('c1').toArray()).map((p) => p.id).sort()).toEqual(['c1-p0', 'c1-p1']);
  });
});

describe('applyMirror when the engine is not running', () => {
  it('ignores the copy', async () => {
    await setUp();
    engine.stop();
    expect((await engine.applyMirror(fileOf(6000, { doctor: 'x' }))).result).toBe('ignored');
    expect(await doctor()).toBe('');
  });
});
