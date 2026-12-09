import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine, type EngineStatus } from './engine';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive } from './driveHttpFake';
import { makeCase } from './fakeDrive';
import type { RequestNote } from './netLog';
import { Offline, TimedOut } from './provider';

/**
 * A request that is never answered must not hold the sync for ever: the provider gives up at the time limit (here a few milliseconds instead of 30 seconds),
 * the pass ends as an offline-like failure with the word 'timeout', and the normal back-off retries it.
 */
let userId: string;
let n = 0;
let engine: DriveEngine;
let statuses: EngineStatus[];
let timers: { id: number; fn: () => void; ms: number }[];
let notes: RequestNote[];
const last = () => statuses.at(-1)!;

/** Never answers, but stops when cancelled (like a real fetch). */
const hanging: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
/** Never answers and ignores being cancelled. */
const deaf: typeof fetch = () => new Promise(() => undefined);

function make(fetchFn: typeof fetch, over: { getToken?: () => Promise<string> } = {}) {
  const provider = new GoogleDriveProvider({
    getToken: over.getToken ?? (async () => 'tok'),
    cache: new MemoryIdCache(),
    fetch: fetchFn,
    callLimitMs: 25,
    onRequest: (note) => void notes.push(note),
  });
  let id = 0;
  engine = createDriveEngine({
    db,
    provider,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: (s) => void statuses.push(s),
    random: () => 1,
    setTimer: (fn, ms) => {
      timers.push({ id: ++id, fn, ms });
      return id;
    },
    clearTimer: () => undefined,
    listen: false,
  });
}

beforeEach(async () => {
  userId = `drive-timeout-${++n}`;
  await openUserDb(userId);
  statuses = [];
  timers = [];
  notes = [];
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a request that is never answered', () => {
  it('ends the pass with lastError "timeout" (a warning state, not "offline") and schedules the normal retry', async () => {
    make(hanging);
    engine.start();
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'timeout', progress: null });
    expect(last().nextRetryAt).not.toBeNull();
    // The retry is the usual back-off (5 s, jittered, doubling), one timer for it.
    expect(timers.some((t) => t.ms >= 2_500 && t.ms <= 5_000)).toBe(true);
    // The case is still waiting: nothing was marked as sent.
    expect((await db.cases.get('c1'))!.driveSyncedAt ?? 0).toBe(0);
    expect(last().pending).toBeGreaterThan(0);
    // The request is noted as timed out, by kind, with no address in it.
    expect(notes[0]).toMatchObject({ kind: 'list', status: null, failure: 'timeout' });
    expect(JSON.stringify(notes)).not.toContain('googleapis');
  });

  it('also when the request ignores being cancelled', async () => {
    make(deaf);
    engine.start();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'timeout' });
  });

  it('the next pass (after the back-off) works when Drive answers again', async () => {
    const drive = new HttpDrive();
    let hang = true;
    make((input, init) => (hang ? hanging(input, init) : (drive.fetch as typeof fetch)(input, init)));
    engine.start();
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(last().lastError).toBe('timeout');
    hang = false;
    await engine.runNow();
    expect(last()).toMatchObject({ phase: 'idle', lastError: null, pending: 0 });
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
  });

  it('our own server not answering the sign-in renewal is told apart: "our_server_timeout"', async () => {
    make(hanging, {
      getToken: async () => {
        throw new TimedOut('Our server did not answer in time.', 'server');
      },
    });
    engine.start();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'our_server_timeout' });
  });

  it('our own server being unreachable (not slow) is "our_server"', async () => {
    make(hanging, {
      getToken: async () => {
        throw new Offline('The server could not be reached.', 'server');
      },
    });
    engine.start();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'paused_offline', lastError: 'our_server' });
  });
});
