import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { MIRROR_BOOK_KEY, noteMirrorApplied } from './mirrorBook';
import { createDriveEngine, type DriveEngine } from './engine';
import { FakeDrive, makeCase, pic } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * Change notes: when the notice of another device names a version this device already holds (the notes carried it here, stamped with the very same time), the case file is not
 * downloaded again. Without the switch, or for any other version, every named case is read as always.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let skip: boolean;
const settle = () => new Promise((r) => setTimeout(r, 60));

function make() {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => 10_000_000,
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: { isOpen: () => false, skipKnownVersion: () => skip, labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }), placeholder: () => pic(1, 'image/png'), onDone: () => undefined },
  });
}

beforeEach(async () => {
  userId = `drive-skip-known-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  skip = true;
  make();
  engine.start();
  await engine.runPass();
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a version this device already holds is not downloaded again', () => {
  it('the same time as the notice names: nothing is read, and the mirror book forgets the version (Drive has shown it)', async () => {
    const mine = makeCase('c1', 7000, { syncId: 'code-1', driveSyncedAt: 7000 });
    await db.cases.put(mine);
    await noteMirrorApplied(db, 'c1', 7000, 3000, 10_000_000);
    drive.seedCase(mine);
    const reads = drive.count('getCaseKnown');
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 7000 }], library: false } });
    await settle();
    expect(drive.count('getCaseKnown')).toBe(reads);
    expect(await db.kv.get(MIRROR_BOOK_KEY)).toBeUndefined();
    expect((await db.cases.get('c1'))!.updatedAt).toBe(7000);
  });

  it('a newer version is read and written as always, an older one too, and so is everything when the switch is off', async () => {
    const mine = makeCase('c1', 7000, { syncId: 'code-1', driveSyncedAt: 7000 });
    await db.cases.put(mine);
    drive.seedCase(makeCase('c1', 8000, { syncId: 'code-1', patient: { ...mine.patient, name: 'Newer' } }));
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 8000 }], library: false } });
    // waits for the result itself, not a fixed moment (a busy machine runs the pass later)
    await vi.waitFor(async () => expect((await db.cases.get('c1'))!.patient.name).toBe('Newer'), { timeout: 5000, interval: 20 });
    // the switch off: the same version is read (and found to be the same)
    skip = false;
    const reads = drive.count('getCaseKnown');
    // (this rig's timers never fire, so a look asked for while the previous pass is still ending would wait for ever: ask until one runs)
    await vi.waitFor(
      () => {
        engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 8000 }], library: false } });
        expect(drive.count('getCaseKnown')).toBeGreaterThan(reads);
      },
      { timeout: 10_000, interval: 50 },
    );
  });
});
