// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { LIVE_MIRROR_MAX_CHUNKS } from '@casecapture/shared';
import { makeCase } from '@/features/drive/fakeDrive';
import type { MirrorResult } from '@/features/drive/restore';
import { CaseCaptureDB } from '@/storage/db';
import { MIRROR_SEND_BURST, createMirror, createMirrorStore, mirrorStateOf, type Mirror, type MirrorDeps, type MirrorSkip } from './mirror';
import { NO_KEY, makeAccountKey, makeClock, makeLine, settle, type KeyDeps } from './mirrorRig';

vi.setConfig({ testTimeout: 60000 });

/** The instant mirror tells the truth: counters since the app opened (sent, received, written, and every reason something was NOT written) and a key check against the account's current lock. */

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
let n = 0;
let dbs: CaseCaptureDB[] = [];

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

interface Dev {
  db: CaseCaptureDB;
  mirror: Mirror;
  store: ReturnType<typeof createMirrorStore>;
  result: { value: MirrorResult };
}

async function device(id: string, key: KeyDeps, clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>, over: Partial<MirrorDeps> = {}): Promise<Dev> {
  const db = new CaseCaptureDB(`mirror-stats-${++n}`);
  await db.open();
  dbs.push(db);
  const store = createMirrorStore();
  const result = { value: 'applied' as MirrorResult };
  const mirror = createMirror({
    getDb: () => db,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    deviceId: async () => id,
    ...key,
    sendFrame: (frame) => line.send(id, frame),
    apply: async (file) => ({ result: result.value, savedAt: file.case.updatedAt }),
    askDrive: () => undefined,
    store,
    ...over,
  });
  line.join({ id, receive: (msg) => mirror.receive(msg), idle: () => mirror.idle() });
  mirror.setLine(true, true);
  return { db, mirror, store, result };
}

const skipped = (d: Dev): Partial<Record<MirrorSkip, number>> => Object.fromEntries(Object.entries(d.store.getState().stats.skipped).filter(([, v]) => v > 0));

async function edit(a: Dev, clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>, at = 2_000): Promise<void> {
  await a.db.cases.put(makeCase('c1', at, { syncId: CODE }));
  a.mirror.afterSave('c1');
  await clock.advance(0);
  await line.idle();
}

describe('counters since the app opened', () => {
  it('a change that is sent, received and written is counted on both sides, with its time and delay', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, clock, line);
    const sa = a.store.getState().stats;
    expect(sa.sent.count).toBe(1);
    expect(sa.sent.lastAt).toBe(clock.now());
    const sb = b.store.getState().stats;
    expect(sb.received).toBe(1);
    expect(sb.written.count).toBe(1);
    expect(sb.written.lastAt).toBe(clock.now());
    expect(sb.written.lastDelayMs).toBe(Math.max(0, clock.now() - 2_000));
    expect(skipped(b)).toEqual({});
  });

  it('already had this version or a newer one', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await b.db.cases.put(makeCase('c1', 3_000, { syncId: CODE }));
    await edit(a, clock, line, 2_000);
    expect(skipped(b)).toEqual({ alreadyHad: 1 });
    expect(b.store.getState().stats.written.count).toBe(0);
  });

  it('that case is not on this device', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await edit(a, clock, line);
    expect(skipped(b)).toEqual({ notHere: 1 });
  });

  it('Google Drive is not connected here', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line, { apply: null });
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, clock, line);
    expect(skipped(b)).toEqual({ noDrive: 1 });
  });

  it('could not open it: another lock (this device’s account key differs)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', await makeAccountKey(0), clock, line);
    const b = await device('devB0000001', await makeAccountKey(1), clock, line);
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, clock, line);
    expect(skipped(b)).toEqual({ cannotOpen: 1 });
    expect(b.store.getState().stats.received).toBe(1);
  });

  it('this device has no account key (receiving, and sending)', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', await makeAccountKey(), clock, line);
    const b = await device('devB0000001', NO_KEY, clock, line);
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, clock, line);
    expect(skipped(b)).toEqual({ noKey: 1 });
    // ...and sending from a device with no key
    await edit(b, clock, line, 5_000);
    expect(skipped(b)).toEqual({ noKey: 2 });
  });

  it('the copy needs pictures this device lacks, or is kept for the open case', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    b.result.value = 'needs_drive';
    await edit(a, clock, line, 2_000);
    b.result.value = 'held';
    await clock.advance(1_000);
    await edit(a, clock, line, 3_000);
    expect(skipped(b)).toEqual({ needsDrive: 1, keptForEditor: 1 });
  });

  it('too big for four messages is left to Google Drive, and the rate cap is counted', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    // (messages of 100 characters make any case "too big")
    const small = await device('devA0000001', key, clock, line, { chunkChars: 100 });
    await edit(small, clock, line);
    expect(small.store.getState().stats.skipped.tooBig).toBe(1);
    expect(LIVE_MIRROR_MAX_CHUNKS).toBeGreaterThan(0);
    expect(line.frames).toHaveLength(0);

    const clock2 = makeClock();
    const line2 = makeLine();
    const fast = await device('devC0000001', key, clock2, line2);
    await device('devD0000001', key, clock2, line2);
    // more changes than the burst allows without time passing between them
    for (let i = 0; i < MIRROR_SEND_BURST + 3; i++) {
      await fast.db.cases.put(makeCase(`k${i}`, 2_000, { syncId: `${CODE.slice(0, -2)}${String(i).padStart(2, '0')}` }));
      fast.mirror.afterSave(`k${i}`);
    }
    await clock2.advance(0);
    await line2.idle();
    expect(fast.store.getState().stats.skipped.rateCap).toBeGreaterThanOrEqual(1);
    expect(fast.store.getState().stats.sent.count).toBe(MIRROR_SEND_BURST);
  });

  it('PRIVACY: the counters hold numbers, times and reasons only: no case code, name or text', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line);
    const b = await device('devB0000001', key, clock, line);
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    await edit(a, clock, line);
    const text = JSON.stringify([a.store.getState().stats, b.store.getState().stats]);
    expect(text).not.toContain(CODE);
    expect(text).not.toMatch(/patient|c1|Marker/i);
  });
});

describe('does this device hold the account’s CURRENT key?', () => {
  const state = (d: Dev, line = 'open') => mirrorStateOf(line, d.store.getState());

  it('the same lock as the account: on', async () => {
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const a = await device('devA0000001', key, clock, line, { keyMatch: async () => 'same' });
    await settle();
    expect(a.store.getState().key).toBe('yes');
    a.store.setState({ driveReady: true });
    expect(state(a)).toBe('on');
  });

  it('a key from an older lock: out of date, so the mirror is NOT on', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', await makeAccountKey(), clock, line, { keyMatch: async () => 'different' });
    await settle();
    a.store.setState({ driveReady: true });
    expect(a.store.getState().key).toBe('old');
    expect(state(a)).toBe('keyOld');
  });

  it('the server cannot be asked: not confirmed (never "on"), and it asks again when the line opens again', async () => {
    const clock = makeClock();
    const line = makeLine();
    const answers: ('unreachable' | 'same')[] = ['unreachable', 'same'];
    let asked = 0;
    const a = await device('devA0000001', await makeAccountKey(), clock, line, { keyMatch: async () => (asked++, answers.shift() ?? 'same') });
    await settle();
    a.store.setState({ driveReady: true });
    expect(a.store.getState().key).toBe('unknown');
    expect(state(a)).toBe('keyUnknown');
    a.mirror.setLine(false, false);
    a.mirror.setLine(true, true);
    await settle();
    expect(asked).toBe(2);
    expect(state(a)).toBe('on');
  });

  it('no key at all: off, without asking the server', async () => {
    const clock = makeClock();
    const line = makeLine();
    let asked = 0;
    const a = await device('devA0000001', NO_KEY, clock, line, { keyMatch: async () => (asked++, 'same' as const) });
    await settle();
    expect(a.store.getState().key).toBe('no');
    expect(asked).toBe(0);
  });

  it('the server is asked at most once per opening of the line', async () => {
    const clock = makeClock();
    const line = makeLine();
    let asked = 0;
    const a = await device('devA0000001', await makeAccountKey(), clock, line, { keyMatch: async () => (asked++, 'same' as const) });
    await settle();
    await a.mirror.refreshKey();
    await a.mirror.refreshKey();
    expect(asked).toBe(1);
  });

  it('a change that cannot be opened asks once more (and the answer is on the screen); the prompt’s success asks again', async () => {
    const clock = makeClock();
    const line = makeLine();
    let current: 'same' | 'different' = 'same';
    let asked = 0;
    const a = await device('devA0000001', await makeAccountKey(0), clock, line, { keyMatch: async () => (asked++, current) });
    const b = await device('devB0000001', await makeAccountKey(1), clock, line, { keyMatch: async () => 'same' });
    await settle();
    expect(a.store.getState().key).toBe('yes');
    // B (a different lock) sends a change; A cannot open it, and finds out its key is out of date.
    await a.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    current = 'different';
    await clock.advance(60_000);
    await edit(b, clock, line, 2_000);
    await settle();
    expect(skipped(a)).toEqual({ cannotOpen: 1 });
    expect(asked).toBe(2);
    expect(a.store.getState().key).toBe('old');
    // The dentist types the password once: the key is looked at again.
    current = 'same';
    await clock.advance(60_000);
    await a.mirror.refreshKey(true);
    expect(a.store.getState().key).toBe('yes');
  });
});
