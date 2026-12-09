import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine, type EngineDeps } from './engine';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { MAX_REPORTS, outcomeOf, type PassReport } from './passReport';
import { KV } from './bookkeeping';
import { AuthExpired, Cancelled, Offline, RateLimited, ServerError, TimedOut } from './provider';

/** The log of the last 20 sync passes: why each started, how it ended, how long each step took, and what failed. Memory only; never a name or an address. */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let reports: PassReport[];
let online: boolean;
let t: number;

function make(over: Partial<EngineDeps> = {}) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => online,
    onStatus: () => undefined,
    onReport: (r) => void (reports = r),
    // Every look at the clock takes 10 ms: the times in the log are easy to read.
    perf: () => (t += 10),
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    restore: {},
    ...over,
  });
  engine.start();
}
const latest = () => engine.reports()[0]!;
const stages = (r: PassReport) => r.stages.map((s) => s.stage);

beforeEach(async () => {
  userId = `drive-report-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  reports = [];
  online = true;
  t = 0;
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the log of a pass', () => {
  it('a good pass: stage by stage in order, with what each did, and the totals', async () => {
    make({ checkToken: async () => 'token' });
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.bulkPut([makePhoto('c1', 0), makePhoto('c1', 1)]);
    drive.seedCase(makeCase('c2', 7000), [makePhoto('c2', 0)]);
    await engine.runPass('timer');
    const r = latest();
    expect(r).toMatchObject({ outcome: 'ok', errorKind: null, why: 'timer', manual: false, quiet: false });
    expect(stages(r)).toEqual(['token', 'folder', 'look', 'restore', 'send']);
    expect(r.stages.every((s) => s.ok && s.ms > 0)).toBe(true);
    expect(r.stages.find((s) => s.stage === 'restore')).toMatchObject({ restored: 1 });
    expect(r.stages.find((s) => s.stage === 'send')).toMatchObject({ casesSent: 1, photosSent: 2 });
    expect(r).toMatchObject({ restored: 1, casesSent: 1, photosSent: 2 });
    expect(r.totalMs).toBeGreaterThanOrEqual(r.stages.reduce((sum, s) => sum + s.ms, 0));
    expect(r.startedAt).toBeGreaterThan(1_000_000_000_000);
    // The same log reaches the screens.
    expect(reports[0]).toEqual(r);
  });

  it('a pass without a token step reports the steps it has', async () => {
    make();
    await engine.runPass();
    expect(stages(latest())).toEqual(['folder', 'look', 'restore', 'send']);
  });

  it('a request that timed out: the pass ends "timeout", the step that was open is the one that failed, and the slowest request is told', async () => {
    make();
    drive.failures.push({ when: (c) => c === 'listCases', error: () => new TimedOut('slow', 'drive'), times: 1 });
    await engine.runPass();
    engine.noteRequest({ kind: 'list', ms: 30_000, status: null, failure: 'timeout' }); // (after the pass: not part of it)
    const r = latest();
    expect(r).toMatchObject({ outcome: 'timeout', errorKind: 'timeout_drive' });
    expect(stages(r)).toEqual(['folder', 'look']);
    expect(r.stages[1]).toMatchObject({ stage: 'look', ok: false, error: 'timeout_drive' });
    expect(r.stages[0]!.ok).toBe(true);
    expect(r.slowest).toBeNull();
  });

  it('requests noted while a pass runs go to the step that is open: counted, with the slowest kept', async () => {
    make();
    drive.before = async (call) => {
      if (call === 'listCases') {
        engine.noteRequest({ kind: 'list', ms: 120, status: 200 });
        engine.noteRequest({ kind: 'list', ms: 900, status: 200 });
        engine.noteRequest({ kind: 'details', ms: 40, status: 200 });
      }
    };
    await engine.runPass();
    const r = latest();
    expect(r.requests).toBe(3);
    expect(r.slowest).toEqual({ kind: 'list', ms: 900, status: 200 });
    const look = r.stages.find((s) => s.stage === 'look')!;
    expect(look.requests).toBe(3);
    expect(look.slowest).toEqual({ kind: 'list', ms: 900, status: 200 });
    expect(r.stages.find((s) => s.stage === 'folder')!.requests).toBe(0);
  });

  it('each way a pass can end has its outcome and a short code', async () => {
    expect(outcomeOf(new TimedOut('x', 'server'))).toEqual({ outcome: 'timeout', errorKind: 'timeout_server' });
    expect(outcomeOf(new TimedOut('x'))).toEqual({ outcome: 'timeout', errorKind: 'timeout_drive' });
    expect(outcomeOf(new Offline('x'))).toEqual({ outcome: 'offline', errorKind: 'offline_drive' });
    expect(outcomeOf(new Offline('x', 'server'))).toEqual({ outcome: 'offline', errorKind: 'offline_server' });
    expect(outcomeOf(new AuthExpired('x'))).toEqual({ outcome: 'auth', errorKind: 'auth_expired' });
    expect(outcomeOf(new RateLimited('x'))).toEqual({ outcome: 'error', errorKind: 'rate_limited' });
    expect(outcomeOf(new ServerError('x', 503))).toEqual({ outcome: 'error', errorKind: 'server_503' });
    expect(outcomeOf(new Cancelled('x'))).toEqual({ outcome: 'cancelled', errorKind: 'cancelled' });
    expect(outcomeOf(new Error('boom'))).toEqual({ outcome: 'error', errorKind: 'unknown' });
    // ...and in a real pass
    make();
    drive.failures.push({ when: (c) => c === 'root', error: () => new ServerError('bad', 503), times: 1 });
    await engine.runPass();
    expect(latest()).toMatchObject({ outcome: 'error', errorKind: 'server_503' });
    expect(latest().stages[0]).toMatchObject({ stage: 'folder', ok: false, error: 'server_503' });
  });

  it('offline: the pass is in the log, ended "offline", with no steps', async () => {
    make();
    online = false;
    await engine.runPass();
    expect(latest()).toMatchObject({ outcome: 'offline', errorKind: 'offline_device', stages: [] });
  });

  it('another tab holds the lock: the pass is in the log as "busy", with how long it waited', async () => {
    make({ withLock: async () => undefined });
    await engine.runPass();
    expect(latest()).toMatchObject({ outcome: 'busy', errorKind: 'busy_elsewhere', stages: [] });
  });

  it('a pass told to stop is "cancelled"; the time it waited for the lock is written down', async () => {
    const ac = new AbortController();
    make({
      withLock: async (fn) => {
        await new Promise((r) => setTimeout(r, 15));
        ac.abort();
        void fn(ac.signal).catch(() => undefined);
        return undefined;
      },
    });
    await engine.runPass();
    expect(latest()).toMatchObject({ outcome: 'cancelled', errorKind: 'lock_released' });
    make({ withLock: async (fn) => fn(new AbortController().signal) });
    await engine.runPass();
    expect(latest().lockWaitMs).toBeGreaterThan(0);
  });

  it('says why each pass started', async () => {
    make();
    await engine.runPass('online');
    expect(latest().why).toBe('online');
    await engine.runPass('hidden');
    expect(latest().why).toBe('hidden');
    await engine.runPass();
    expect(latest().why).toBe('other');
    await engine.runNow();
    expect(latest()).toMatchObject({ why: 'sync_now' });
    await engine.restoreNow();
    expect(latest()).toMatchObject({ why: 'sync_now', manual: true });
    await engine.checkRestore();
    expect(latest().why).toBe('restore');
    expect(engine.lookNow({ why: 'open_case' })).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(latest()).toMatchObject({ why: 'open_case', quiet: true });
    expect(engine.lookNow()).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(latest().why).toBe('beat');
  });

  it('a scheduled pass says why: the first one is "start", a retry after a problem is "retry"', async () => {
    const timers: { fn: () => void; ms: number }[] = [];
    make({ setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length) });
    expect(timers.at(-1)!.ms).toBe(1_500);
    timers.at(-1)!.fn();
    await engine.runPass(); // joins the running one
    await new Promise((r) => setTimeout(r, 60));
    expect(engine.reports().at(-1)!.why).toBe('start');
    // (The CaseCapture folder is trusted for 3 minutes, so the problem comes from sending a case.)
    await db.cases.put(makeCase('c9', 5000));
    drive.failures.push({ when: (c) => c.startsWith('putCase:c9'), error: () => new Offline('x'), times: 1 });
    await engine.runPass();
    const retry = timers.at(-1)!;
    expect(retry.ms).toBeGreaterThan(1_500);
    retry.fn();
    await new Promise((r) => setTimeout(r, 60));
    expect(latest().why).toBe('retry');
  });

  it('the repair of missing thumbnails is its own step, only when a case was due; the cases brought in stay on the restore step', async () => {
    make();
    drive.seedCase(makeCase('c2', 7000), [makePhoto('c2', 0)]);
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.bulkPut([makePhoto('c1', 0, { thumbPlaceholder: true, pending: true })]);
    await db.kv.put({ key: KV.restoreRetry, value: ['c1'] });
    await engine.runPass('timer');
    const r = latest();
    expect(stages(r)).toEqual(['folder', 'look', 'restore', 'repair', 'send']);
    expect(r.stages.find((s) => s.stage === 'restore')).toMatchObject({ restored: 1 });
    expect(r.stages.find((s) => s.stage === 'repair')!.restored).toBeUndefined();
    expect(drive.calls.some((c) => c.startsWith('getPhoto:c1/'))).toBe(true);

    // The thumbnail is still missing: the next look leaves it alone (back-off), so there is no such step.
    await engine.runPass('timer');
    const before = drive.calls.filter((c) => c.startsWith('getPhoto:c1/')).length;
    await engine.runPass('sync_now');
    expect(stages(latest())).not.toContain('repair');
    expect(drive.calls.filter((c) => c.startsWith('getPhoto:c1/')).length).toBe(before);
  });

  it('keeps the last 20, newest first', async () => {
    make();
    for (let i = 0; i < MAX_REPORTS + 5; i++) await engine.runPass();
    const list = engine.reports();
    expect(list).toHaveLength(MAX_REPORTS);
    expect(list[0]!.id).toBeGreaterThan(list[1]!.id);
    expect(list[0]!.id - list.at(-1)!.id).toBe(MAX_REPORTS - 1);
    expect(reports).toHaveLength(MAX_REPORTS);
  });

  it('holds no patient name, no address and no token: only kinds, times, counts and short codes', async () => {
    make({ checkToken: async () => 'SECRET-TOKEN' });
    await db.cases.put(makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ahmed Mohamed Ali' } }));
    await db.photos.bulkPut([makePhoto('c1', 0)]);
    drive.before = async (call) => {
      if (call.startsWith('putPhoto')) engine.noteRequest({ kind: 'upload', ms: 77, status: 200 });
    };
    await engine.runPass();
    const text = JSON.stringify(engine.reports());
    expect(text).not.toContain('Ahmed');
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('http');
    expect(text).not.toContain('c1');
  });
});
