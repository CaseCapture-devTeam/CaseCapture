import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine, type EngineDeps, type EngineStatus } from './engine';
import { FakeDrive, makeCase } from './fakeDrive';

/** What the engine does with the lock that lets one tab at a time sync (the lock itself is tested in passLock.test.ts). */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let statuses: EngineStatus[];
const last = () => statuses.at(-1)!;

function make(over: Partial<EngineDeps> = {}) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: (s) => void statuses.push(s),
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: {},
    ...over,
  });
  engine.start();
}

beforeEach(async () => {
  userId = `drive-lock-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  statuses = [];
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the engine and the pass lock', () => {
  it('another tab holds the lock: an automatic pass steps aside, touches nothing, and says so (never "all synced")', async () => {
    make({ withLock: async () => undefined });
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(drive.calls).toEqual([]);
    expect(last()).toMatchObject({ phase: 'idle', lastError: 'busy_elsewhere' });
  });

  it('a pass the dentist asked for that could not get the lock in time is a problem to tell: phase "error", lastError "busy_elsewhere", no retry loop', async () => {
    const asked: (boolean | undefined)[] = [];
    make({
      withLock: async (_fn, opts) => {
        asked.push(opts?.wait);
        return undefined;
      },
    });
    await engine.restoreNow();
    expect(asked[0]).toBe(true);
    expect(last()).toMatchObject({ phase: 'error', lastError: 'busy_elsewhere', nextRetryAt: null });
  });

  it('the next pass that gets the lock works and clears the note', async () => {
    let free = false;
    make({ withLock: async (fn) => (free ? fn(new AbortController().signal) : undefined) });
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(last().lastError).toBe('busy_elsewhere');
    free = true;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', lastError: null });
    expect(drive.count('putCase:c1')).toBe(1);
  });

  it('a pass told to stop (page frozen, lock taken over) stops at its next step, sends nothing more, and is not reported as a problem', async () => {
    const ac = new AbortController();
    drive.before = async (call) => {
      // The page is frozen right after the folder check.
      if (call === 'root') ac.abort();
    };
    make({
      withLock: async (fn) => {
        // The lock layer lets go at once and returns undefined, while the pass body is still unwinding.
        void fn(ac.signal).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 5));
        return undefined;
      },
    });
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(drive.calls).toEqual(['root']);
    expect(drive.count('putCase')).toBe(0);
    expect(last()).toMatchObject({ phase: 'idle', lastError: null });
    expect((await db.cases.get('c1'))!.driveSyncedAt ?? 0).toBe(0);
  });
});
