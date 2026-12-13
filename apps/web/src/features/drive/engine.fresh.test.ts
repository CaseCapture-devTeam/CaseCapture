import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { quiet } from '@/test/quiet';
import { EVERY_MS, createDriveEngine, type DriveEngine, type EngineStatus } from './engine';
import { FakeDrive } from './fakeDrive';

/** The sync panel never says "All synced" when the last look at Drive is over 10 minutes old, so a visible tab keeps it fresher than that. */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let statuses: EngineStatus[];
let clock: number;
let visible: boolean;
const last = () => statuses.at(-1)!;
// at least the old 40 ms, and on while the fake Drive or the statuses are still changing (a busy machine is slower)
const settle = () => quiet(() => `${drive.calls.length}|${statuses.length}`);

function make(keep: boolean) {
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
    restore: {},
    ...(keep ? { keepFresh: { everyMs: 4 * 60_000, visible: () => visible } } : {}),
  });
}

beforeEach(async () => {
  userId = `drive-fresh-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  statuses = [];
  clock = 10_000_000;
  visible = true;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(async () => {
  engine.stop();
  vi.useRealTimers();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the time of the last look at Drive', () => {
  it('is reported after every look, and moves on with the clock', async () => {
    make(false);
    engine.start();
    expect(engine.status().lastLookAt).toBeNull();
    await engine.runPass();
    expect(last().lastLookAt).toBe(clock);
    const first = last().lastLookAt!;
    clock += 60_000;
    await engine.checkRestore();
    expect(last().lastLookAt).toBe(first + 60_000);
  });
});

describe('keeping the look fresh while the tab is visible', () => {
  it('at the 5-minute tick, a visible tab whose last look is older than the limit looks again (quietly)', async () => {
    make(true);
    engine.start();
    await engine.runPass();
    const first = last().lastLookAt!;
    const listings = drive.count('listCases');
    clock += 6 * 60_000;
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await settle();
    expect(drive.count('listCases')).toBe(listings + 1);
    expect(last().lastLookAt).toBe(first + 6 * 60_000);
    // Quiet: nothing was waiting, so the pass never showed "backing up".
    expect(statuses.filter((s) => s.phase === 'backing_up' && s.lastLookAt === first + 6 * 60_000)).toHaveLength(0);
  });

  it('not on a hidden tab, and not when the last look is recent: the old rhythm (a pass that does not look) carries on', async () => {
    make(true);
    engine.start();
    await engine.runPass();
    const listings = drive.count('listCases');
    clock += 6 * 60_000;
    visible = false;
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await settle();
    expect(drive.count('listCases')).toBe(listings);
    visible = true;
    clock -= 5 * 60_000; // the last look is only a minute old now
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await settle();
    expect(drive.count('listCases')).toBe(listings);
  });

  it('without the option nothing changes: the half-hour look is the only one', async () => {
    make(false);
    engine.start();
    await engine.runPass();
    const listings = drive.count('listCases');
    clock += 6 * 60_000;
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await settle();
    expect(drive.count('listCases')).toBe(listings);
  });
});
