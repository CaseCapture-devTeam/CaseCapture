import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { AFTER_ACTIVITY_MS, EDITOR_BUSY_RECHECK_MS, SEND_AFTER_PASS_MS, SEND_MAX_WAIT_MS, SEND_QUIET_MS, createDriveEngine, type DriveEngine } from './engine';
import { FakeDrive, makeCase } from './fakeDrive';
import { Offline } from './provider';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * When a pass for an edit starts: 1.5 s after the LAST change, never later than 4 s after the FIRST unsent one, right after a running pass when an edit came
 * during it, and not while the editor is in the middle of saving. Timers by hand (a fake clock).
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let timers: { id: number; fn: () => void; ms: number }[];
let clock: number;
let busy: boolean;
let nextTimerId = 0;

function make() {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => clock,
    isOnline: () => true,
    onStatus: () => undefined,
    random: () => 1,
    setTimer: (fn, ms) => {
      const id = ++nextTimerId;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimer: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    listen: false,
    restore: {},
    editorBusy: () => busy,
  });
}
const settle = () => new Promise((r) => setTimeout(r, 40));
/** The timer that would fire next for an edit (everything the engine armed other than the one-second counter and the 30 s Faster tick). */
const editTimer = () => timers.find((t) => t.ms <= SEND_MAX_WAIT_MS && t.ms !== 1_000);
const edit = (id: string, at: number) => db.cases.put(makeCase(id, at));
const fire = (t: { fn: () => void }) => {
  timers = timers.filter((x) => x !== t);
  t.fn();
};

beforeEach(async () => {
  userId = `drive-sched-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  timers = [];
  clock = 10_000_000;
  busy = false;
  make();
  engine.start();
  // The first pass (and the library file going up once) is out of the way.
  await engine.runPass();
  timers = [];
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a pass for an edit', () => {
  it('starts SEND_QUIET_MS after the last change: every further change moves it', async () => {
    await edit('c1', 5000);
    expect(editTimer()?.ms).toBe(SEND_QUIET_MS);
    clock += 1_000;
    await edit('c1', 5001);
    // One timer only (the earlier one was replaced), again the full quiet time.
    expect(timers.filter((t) => t.ms === SEND_QUIET_MS)).toHaveLength(1);
    expect(timers.filter((t) => t.ms <= SEND_MAX_WAIT_MS && t.ms !== 1_000)).toHaveLength(1);
  });

  it('never waits past SEND_MAX_WAIT_MS after the FIRST unsent change, however long the editing goes on', async () => {
    await edit('c1', 5000); // the first unsent change, at +0
    for (const step of [1_200, 1_200, 1_200]) {
      clock += step;
      await edit('c1', 5000 + clock);
      expect(editTimer()!.ms).toBe(Math.min(SEND_QUIET_MS, SEND_MAX_WAIT_MS - (clock - 10_000_000)));
    }
    // +3.6 s: only 0.4 s of the longest wait is left.
    expect(editTimer()!.ms).toBe(SEND_MAX_WAIT_MS - 3_600);
    clock += 3_900; // the last change comes after the deadline: the pass starts at once
    await edit('c1', 9999);
    expect(editTimer()!.ms).toBe(0);
  });

  it('the timer starts a pass that sends the case', async () => {
    await edit('c1', 5000);
    fire(editTimer()!);
    await vi.waitFor(() => expect(drive.cases.has('c1')).toBe(true));
    await settle();
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
  });

  it('a change made while a pass runs starts the next pass right when that one ends (no extra wait), and that pass sends the newer edit', async () => {
    await edit('c1', 5000);
    let edited = false;
    drive.before = async (call) => {
      if (call === 'putCase:c1' && !edited) {
        edited = true;
        await db.cases.update('c1', { updatedAt: 7000 });
      }
    };
    fire(editTimer()!);
    await vi.waitFor(() => expect(edited).toBe(true));
    await settle();
    // No timer waited for the 1.5 s: the follow-up is armed for "now".
    const next = timers.find((t) => t.ms === SEND_AFTER_PASS_MS);
    expect(next, 'a pass is armed for right after').toBeDefined();
    expect(timers.some((t) => t.ms === SEND_QUIET_MS)).toBe(false);
    drive.before = null;
    fire(next!);
    await vi.waitFor(() => expect(drive.cases.get('c1')!.updatedAt).toBe(7000));
    await settle();
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(7000);
  });

  it('is not started while the editor is in the middle of saving: it looks again a moment later, and goes anyway once the longest wait is over', async () => {
    busy = true;
    await edit('c1', 5000);
    fire(editTimer()!);
    await settle();
    // Still waiting: nothing was sent and a short re-check is armed.
    expect(drive.cases.has('c1')).toBe(false);
    const again = timers.find((t) => t.ms === EDITOR_BUSY_RECHECK_MS);
    expect(again, 'a short re-check').toBeDefined();
    // The editor is still saving but 4 s have passed since the first change: it goes.
    clock += SEND_MAX_WAIT_MS;
    fire(again!);
    await vi.waitFor(() => expect(drive.cases.has('c1')).toBe(true));
  });

  it('is started as soon as the editor is done', async () => {
    busy = true;
    await edit('c1', 5000);
    fire(editTimer()!);
    await settle();
    expect(drive.cases.has('c1')).toBe(false);
    busy = false;
    clock += 300;
    fire(timers.find((t) => t.ms === EDITOR_BUSY_RECHECK_MS)!);
    await vi.waitFor(() => expect(drive.cases.has('c1')).toBe(true));
  });

  it('after a problem the back-off rhythm is left as it was: an edit uses the old pause, not the fast one', async () => {
    drive.fail('putCase:c1', () => new Offline('x'), 1);
    await edit('c1', 5000);
    fire(editTimer()!);
    await vi.waitFor(() => expect(drive.count('putCase:c1')).toBe(1));
    await settle();
    timers = [];
    await edit('c1', 5100);
    expect(timers.some((t) => t.ms === AFTER_ACTIVITY_MS)).toBe(true);
    expect(timers.some((t) => t.ms === SEND_QUIET_MS)).toBe(false);
  });

  it('does nothing after the engine is stopped', async () => {
    engine.stop();
    timers = [];
    await edit('c1', 5000);
    expect(timers).toEqual([]);
  });
});
