import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createDriveEngine, type DriveEngine, type EngineDeps } from './engine';
import { FakeDrive, makeCase } from './fakeDrive';
import { RateLimited, ServerError, TimedOut } from './provider';
import type { PassReport } from './passReport';
import { STAGGER_MAX_MS, publishStagger } from './stagger';

/**
 * Two small follow-ups of the problem reports: the first pass after an update waits a random moment (so the devices of one dentist never ask Google in the same second), and a hiccup in
 * the folder check never stops the early send of the first pass. Plus what the pass log keeps for the "Sync details" request table and the reports: each request, each retry.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let t: number;

function make(over: Partial<EngineDeps> = {}) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: () => undefined,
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
const idx = (call: string) => drive.calls.findIndex((c) => c === call || c.startsWith(call));

beforeEach(async () => {
  userId = `drive-issues-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  t = 0;
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the first pass after an update is staggered', () => {
  it('waits the usual start delay plus the random moment the device was given', () => {
    const delays: number[] = [];
    make({ setTimer: (_fn, ms) => (delays.push(ms), 0), startStagger: () => 13_000 });
    expect(delays[0]).toBe(1_500 + 13_000);
  });

  it('without a stagger it is the usual start delay', () => {
    const delays: number[] = [];
    make({ setTimer: (_fn, ms) => (delays.push(ms), 0) });
    expect(delays[0]).toBe(1_500);
  });

  it('a device that updates gets 0 to 20 s, different per device; a device that already ran this build, a new install and a development build get none', () => {
    const store = (init: Record<string, string> = {}) => {
      const m = new Map(Object.entries(init));
      return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
    };
    const updating = store({ 'cc.lastRunBuild': 'old-1' });
    expect(publishStagger({ build: 'new-2', storage: updating, random: () => 0.5 })).toBe(STAGGER_MAX_MS / 2);
    expect(updating.m.get('cc.lastRunBuild')).toBe('new-2');
    // the same build again: no delay
    expect(publishStagger({ build: 'new-2', storage: updating, random: () => 0.9 })).toBe(0);
    // three devices updating together get different moments
    const moments = [0.05, 0.4, 0.93].map((r) => publishStagger({ build: 'new-3', storage: store({ 'cc.lastRunBuild': 'old' }), random: () => r }));
    expect(new Set(moments).size).toBe(3);
    expect(Math.max(...moments)).toBeLessThan(STAGGER_MAX_MS);
    // a brand new install and a development build are not delayed
    expect(publishStagger({ build: 'new-2', storage: store(), random: () => 0.9 })).toBe(0);
    expect(publishStagger({ build: null, storage: store({ 'cc.lastRunBuild': 'old' }), random: () => 0.9 })).toBe(0);
  });

  it('a storage that refuses never breaks the start', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => undefined };
    expect(publishStagger({ build: 'x-1', storage: broken })).toBe(0);
  });
});

describe('the folder check never blocks the early send', () => {
  for (const [label, error] of [
    ['a rate limit', () => new RateLimited('slow down', null)],
    ['a time-out', () => new TimedOut('slow', 'drive')],
    ['a Google problem', () => new ServerError('boom', 503)],
  ] as const) {
    it(`${label} in the folder check of the first pass: the pass carries on, and the waiting text still goes up`, async () => {
      make();
      await db.cases.put(makeCase('mine', 5000));
      drive.fail('root', error, 1);
      await engine.runPass('start');
      const r = latest();
      expect(r.stages.find((s) => s.stage === 'folder')).toMatchObject({ ok: false });
      expect(idx('putCase:mine')).toBeGreaterThan(idx('listCases'));
      expect(drive.cases.has('mine')).toBe(true);
      expect(r.outcome).toBe('ok');
    });
  }

  it('on a later pass the same problem still ends the pass as before', async () => {
    make();
    await engine.runPass('start');
    await db.cases.put(makeCase('mine', 5000));
    drive.fail('root', () => new RateLimited('slow down', null), 1);
    await engine.runPass('sync_now');
    expect(latest().outcome).toBe('error');
    expect(latest().errorKind).toBe('rate_limited');
  });

  it('a problem that is not a hiccup (the connection is gone) still ends the first pass', async () => {
    make();
    await db.cases.put(makeCase('mine', 5000));
    const { Offline } = await import('./provider');
    drive.fail('root', () => new Offline('x'), 1);
    await engine.runPass('start');
    expect(latest().outcome).toBe('offline');
    expect(drive.cases.has('mine')).toBe(false);
  });
});

describe('the pass log keeps the requests and the retries', () => {
  it('lists each request of a pass with its step, in the order they ended, and the ended callback gets the final report once', async () => {
    const ended = vi.fn<(r: PassReport) => void>();
    make({ onPassEnded: ended });
    const note = (over = {}) => ({ kind: 'upload' as const, ms: 800, status: 200, reason: 'ok' as const, ...over });
    // a pass that is still running keeps requests; here we run a second pass and note requests during it through the engine's own door
    drive.before = async (call) => {
      if (call === 'listCases') {
        engine.noteRequest(note({ kind: 'list' }));
        engine.noteRequest(note({ status: 503, reason: 'google_problem', ms: 4000 }));
        engine.noteRetry({ kind: 'upload', reason: 'google_problem', waitMs: 2000, attempt: 2 });
      }
    };
    await engine.runPass('start');
    const r = latest();
    expect(r.requestList?.length).toBe(2);
    expect(r.requestList![0]).toMatchObject({ kind: 'list', reason: 'ok', stage: 'look' });
    expect(r.requestList![1]).toMatchObject({ kind: 'upload', status: 503, reason: 'google_problem', retried: 'google_problem' });
    expect(r.retries).toEqual([{ kind: 'upload', reason: 'google_problem', count: 1, waitMs: 2000 }]);
    expect(ended.mock.calls.map((c) => c[0].id)).toEqual([1]);
    expect(ended.mock.calls[0]![0].outcome).toBe('ok');
    expect(ended.mock.calls[0]![0].requestList).toHaveLength(2);
  });

  it('keeps at most 120 requests per pass and prefers the failed and the slow ones', async () => {
    make();
    drive.before = async (call) => {
      if (call === 'listCases') {
        for (let i = 0; i < 130; i++) engine.noteRequest({ kind: 'list', ms: 10 + i, status: 200, reason: 'ok' });
        engine.noteRequest({ kind: 'upload', ms: 1, status: 503, reason: 'google_problem' });
      }
    };
    await engine.runPass('start');
    const list = latest().requestList!;
    expect(list).toHaveLength(120);
    expect(list.some((r) => r.status === 503)).toBe(true);
    expect(Math.max(...list.map((r) => r.ms))).toBe(139);
  });
});
