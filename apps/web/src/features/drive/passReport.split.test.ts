import { describe, expect, it } from 'vitest';
import { createRecorder, type PassReport } from './passReport';
import type { NetTiming } from './diag/resourceTimings';
import type { Span } from './diag/storageTiming';
import type { PauseWatch, WatchSink } from './diag/pauseWatch';

/** Where the time of each step went (internet / this device's storage / waiting), whether the page was paused, hidden time, and how a first pass started. */

function rig(over: { timings?: NetTiming[]; spans?: Span[]; sw?: { ms: number; state: string | null } } = {}) {
  let perf = 1_000;
  let wall = 1_800_000_000_000;
  let sink: WatchSink | null = null;
  const watch: PauseWatch = { start: (s) => void (sink = s), stop: () => void (sink = null) };
  const published: PassReport[][] = [];
  const rec = createRecorder({
    perf: () => perf,
    wall: () => wall,
    publish: (r) => void published.push(r),
    timings: () => over.timings ?? [],
    storage: () => over.spans ?? [],
    sw: () => over.sw ?? { ms: 0, state: null },
    watch,
  });
  return {
    rec,
    published,
    tick: (ms: number) => {
      perf += ms;
      wall += ms;
    },
    sink: () => sink,
  };
}

describe('where the time of a step went', () => {
  it('splits a step into internet, storage and waiting; overlapping requests count by wall time once', () => {
    // A step from 1000 to 11000 (10 s). Two requests overlap (1000-4000 and 3000-6000: 5 s of internet together), storage works 5500-7000 (1.5 s, of which 0.5 s overlaps a request).
    const r = rig({ spans: [{ kind: 'cases', start: 5_500, end: 7_000 }] });
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('look');
    r.tick(4_000);
    r.rec.note({ kind: 'list', ms: 3_000, status: 200 }); // 1000-4000... noted at 5000 → interval 2000-5000
    r.tick(1_000);
    r.rec.note({ kind: 'list', ms: 3_000, status: 200 }); // noted at 6000 → 3000-6000
    r.tick(5_000);
    r.rec.endStage();
    r.rec.finish('ok');
    const look = r.rec.list()[0]!.stages[0]!;
    expect(look.ms).toBe(10_000);
    // Union of [2000,5000] and [3000,6000] = [2000,6000] = 4 s.
    expect(look.split!.internet).toBe(4_000);
    expect(look.split!.storage).toBe(1_500);
    expect(look.split!.storageKinds).toEqual({ cases: 1_500 });
    // busy = union of requests (2000-6000) and storage (5500-7000) = 2000-7000 = 5 s; waiting = 10 - 5.
    expect(look.split!.waiting).toBe(5_000);
    expect(look.split!.paused).toBe(0);
  });

  it('tells the storage time by table, overlapping requests of one table counted once', () => {
    const r = rig({
      spans: [
        { kind: 'cases', table: 'cases', start: 1_000, end: 2_000 },
        { kind: 'cases', table: 'cases', start: 1_500, end: 2_500 },
        { kind: 'pictures', table: 'photos', start: 3_000, end: 8_000 },
        { kind: 'settings', table: 'kv', start: 8_500, end: 9_000 },
        { kind: 'cases', table: 'snapshots', start: 9_000, end: 9_100 },
        { kind: 'health', start: 4_000, end: 4_500 },
      ],
    });
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('send');
    r.tick(10_000);
    r.rec.endStage();
    r.rec.finish('ok');
    expect(r.rec.list()[0]!.stages[0]!.split!.storageTables).toEqual({ cases: 1_500, photos: 5_000, kv: 500, other: 100 });
  });

  it('names the tables behind "other" with their time (a table name only, overlapping requests counted once)', () => {
    const r = rig({
      spans: [
        { kind: 'cases', table: 'snapshots', start: 9_000, end: 9_100 },
        { kind: 'cases', table: 'snapshots', start: 9_050, end: 9_300 },
        { kind: 'cases', table: 'tombstones', start: 1_000, end: 1_600 },
        { kind: 'cases', table: 'cases', start: 2_000, end: 2_100 },
        { kind: 'cases', table: 'odd table!', start: 3_000, end: 3_100 },
      ],
    });
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('send');
    r.tick(10_000);
    r.rec.endStage();
    r.rec.finish('ok');
    expect(r.rec.list()[0]!.stages[0]!.split!.otherTables).toEqual({ snapshots: 300, tombstones: 600 });
  });

  it('tells the storage work by kind, and the slowest single storage request', () => {
    const r = rig({
      spans: [
        { kind: 'health', start: 1_000, end: 4_000 },
        { kind: 'pictures', start: 2_000, end: 2_500 },
        { kind: 'writing', start: 8_000, end: 8_200 },
      ],
    });
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('token');
    r.tick(10_000);
    r.rec.endStage();
    r.rec.finish('ok');
    const s = r.rec.list()[0]!.stages[0]!.split!;
    expect(s.storageKinds).toEqual({ health: 3_000, pictures: 500, writing: 200 });
    expect(s.storage).toBe(3_200);
    expect(s.slowestStorage).toEqual({ kind: 'health', ms: 3_000 });
  });

  it('keeps the time a request waited BEFORE it was sent (queue, connection, service worker) apart from the wait for the answer', () => {
    const timings: NetTiming[] = [{ ours: true, start: 1_000, end: 60_000, beforeMs: 55_000, connectMs: 40_000, workerMs: 3_000, answerMs: 2_000 }];
    const r = rig({ timings });
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('token');
    r.tick(58_000);
    r.rec.note({ kind: 'token', ms: 58_000, status: 200 });
    r.rec.endStage();
    r.rec.finish('ok');
    const s = r.rec.list()[0]!.stages[0]!.split!;
    expect(s.internet).toBe(58_000);
    expect(s.beforeSent).toBe(55_000);
    expect(s.connecting).toBe(40_000);
    // (The service worker woke up in front of the request: 3 s before its start, clipped to the step.)
    expect(s.worker).toBe(3_000);
  });

  it('a wait for another window’s sign-in renewal is a wait, not a request', () => {
    const r = rig();
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('token');
    r.tick(5_000);
    r.rec.note({ kind: 'lock', ms: 4_000, status: null });
    r.rec.endStage();
    r.rec.finish('ok');
    const rep = r.rec.list()[0]!;
    expect(rep.requests).toBe(0);
    expect(rep.stages[0]!.split!.refreshLock).toBe(4_000);
    expect(rep.stages[0]!.split!.internet).toBe(0);
  });
});

describe('was the page paused?', () => {
  it('counts pauses for the pass and puts each on the step that was open', () => {
    const r = rig();
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.stage('token');
    r.sink()!.paused(58_000);
    r.tick(60_000);
    r.rec.stage('look');
    r.sink()!.paused(12_000);
    r.sink()!.paused(5_000);
    r.tick(20_000);
    r.rec.endStage();
    r.rec.finish('ok');
    const rep = r.rec.list()[0]!;
    expect(rep.pauses).toEqual({ count: 3, totalMs: 75_000, longestMs: 58_000 });
    expect(rep.stages[0]!.split!.paused).toBe(58_000);
    expect(rep.stages[1]!.split!.paused).toBe(17_000);
  });

  it('a pass that was not paused says so (a heartbeat ran), and the heartbeat stops with the pass', () => {
    const r = rig();
    r.rec.begin({ why: 'timer', manual: false, quiet: false });
    expect(r.sink()).not.toBeNull();
    r.rec.finish('ok');
    expect(r.sink()).toBeNull();
    const rep = r.rec.list()[0]!;
    expect(rep.pauses).toBeUndefined();
    expect(rep.hiddenMs).toBe(0);
  });

  it('adds up the time the tab was hidden and the times the browser froze the page', () => {
    const r = rig();
    r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.tick(5_000);
    r.sink()!.hidden(true);
    r.tick(220_000);
    r.sink()!.hidden(false);
    r.tick(1_000);
    r.sink()!.froze();
    r.sink()!.hidden(true);
    r.tick(3_000);
    // (still hidden when the pass ends: that time counts too)
    r.rec.finish('cancelled', 'lock_released');
    const rep = r.rec.list()[0]!;
    expect(rep.hiddenMs).toBe(223_000);
    expect(rep.froze).toBe(1);
  });
});

describe('how a pass began', () => {
  it('keeps how late its timer fired, the app’s age, and the start notes of the first pass', () => {
    const r = rig();
    r.rec.begin({ why: 'start', manual: false, quiet: false, timerLateMs: 68_500, startNotes: { signedInAt: 3_100, engineAt: 3_600, hiddenBeforeMs: 0 } });
    r.rec.finish('ok');
    const rep = r.rec.list()[0]!;
    expect(rep.timerLateMs).toBe(68_500);
    expect(rep.appAgeMs).toBe(1_000);
    expect(rep.startNotes).toEqual({ signedInAt: 3_100, engineAt: 3_600, hiddenBeforeMs: 0 });
  });

  it('keeps the storage probe of a pass, and a service worker install that ran during it', () => {
    const r = rig({ sw: { ms: 41_000, state: 'installed' } });
    const id = r.rec.begin({ why: 'start', manual: false, quiet: false });
    r.rec.probe(id, 1_240, ['health']);
    r.rec.finish('ok');
    const rep = r.rec.list()[0]!;
    expect(rep.storageProbeMs).toBe(1_240);
    expect(rep.storageProbeBusy).toEqual(['health']);
    expect(rep.swInstallMs).toBe(41_000);
    expect(rep.swInstallState).toBe('installed');
  });

  it('works the numbers out again later (the browser reports a request’s timing a moment after it ended)', () => {
    const timings: NetTiming[] = [];
    let perf = 0;
    const rec = createRecorder({ perf: () => perf, wall: () => 1_800_000_000_000, timings: () => timings });
    rec.begin({ why: 'start', manual: false, quiet: false });
    rec.stage('token');
    perf += 3_000;
    rec.note({ kind: 'token', ms: 3_000, status: 200 });
    rec.endStage();
    rec.finish('ok');
    expect(rec.list()[0]!.stages[0]!.split!.beforeSent).toBeNull();
    timings.push({ ours: true, start: 0, end: 3_000, beforeMs: 2_500, connectMs: null, workerMs: null, answerMs: 400 });
    rec.refresh();
    expect(rec.list()[0]!.stages[0]!.split!.beforeSent).toBe(2_500);
  });
});
