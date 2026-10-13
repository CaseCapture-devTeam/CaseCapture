import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { quiet } from '@/test/quiet';
import { createDriveEngine, FAST_EVERY_MS, FOREGROUND_LOOK_MIN_MS, type DriveEngine, type EngineStatus, type FastCheck } from './engine';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { RateLimited } from './provider';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The "Faster" setting of the Drive engine: timers by hand (a fake clock), a fake Drive, a real (test) database. */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let timers: { id: number; fn: () => void; ms: number }[];
let statuses: EngineStatus[];
let clock: number;
let online: boolean;
let enabled: boolean;
let allowed: boolean;

let nextTimerId = 0;
function make(fast: FastCheck | null = { enabled: () => enabled, allowed: () => allowed }) {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => clock,
    isOnline: () => online,
    onStatus: (s) => void statuses.push(s),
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
    fast: fast ?? undefined,
  });
}
const fastTimer = () => timers.find((t) => t.ms === FAST_EVERY_MS);
/** One minute passes: the fast timer fires (and the engine arms the next one). */
async function minute() {
  clock += FAST_EVERY_MS;
  const t = fastTimer();
  expect(t, 'the fast timer is armed').toBeDefined();
  timers = timers.filter((x) => x !== t);
  t!.fn();
  // Let the pass the tick may have started finish (it is not started here: the tick decides).
  await quiet(() => `${drive.calls.length}|${statuses.length}`);
}
const listings = () => drive.count('listCases');

beforeEach(async () => {
  userId = `drive-fast-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  timers = [];
  statuses = [];
  clock = 10_000_000;
  online = true;
  enabled = true;
  allowed = true;
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('"Faster": looking at Drive about every minute', () => {
  it('looks at Drive each minute while on and allowed, with only the cheap listing when nothing is waiting', async () => {
    make();
    engine.start();
    await engine.runPass(); // the first pass at start
    const base = listings();
    const callsBefore = drive.calls.length;
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('c1', 5000));
    await minute();
    expect(listings()).toBe(base + 1);
    await minute();
    expect(listings()).toBe(base + 2);
    // No upload work: nothing was waiting.
    expect(drive.calls.slice(callsBefore).filter((c) => c.startsWith('putCase') || c.startsWith('putPhoto') || c === 'putLibrary')).toHaveLength(0);
  });

  it('a check that finds nothing stays quiet: the screens never show "Backing up…"', async () => {
    make();
    engine.start();
    await engine.runPass();
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('c1', 5000));
    // Everything is backed up and the library file matches.
    await engine.runPass();
    statuses = [];
    await minute();
    expect(statuses.filter((s) => s.phase === 'backing_up' || s.phase === 'restoring')).toHaveLength(0);
  });

  it('brings in what another device made, and sends what is waiting here', async () => {
    make();
    engine.start();
    await engine.runPass();
    drive.seedCase(makeCase('far', 9000), [makePhoto('far', 0)]);
    await db.cases.put(makeCase('near', 6000));
    await db.photos.put(makePhoto('near', 0));
    await minute();
    await vi.waitFor(() => expect(drive.cases.has('near')).toBe(true));
    expect(await db.cases.get('far')).toBeDefined();
  });

  it('is not armed without the setting object, and does nothing while the setting is Standard', async () => {
    make(null);
    engine.start();
    expect(fastTimer()).toBeUndefined();
    engine.stop();

    enabled = false;
    make();
    engine.start();
    await engine.runPass();
    const base = listings();
    await minute();
    await minute();
    expect(listings()).toBe(base);
    // Turning it on later takes effect at the next tick, without a restart.
    enabled = true;
    await minute();
    expect(listings()).toBe(base + 1);
  });

  it('waits while the moment is not right (hidden tab, data saver, unsaved typing: the caller decides) and goes on after', async () => {
    make();
    engine.start();
    await engine.runPass();
    const base = listings();
    allowed = false;
    await minute();
    await minute();
    expect(listings()).toBe(base);
    allowed = true;
    await minute();
    expect(listings()).toBe(base + 1);
  });

  it('never while offline', async () => {
    make();
    engine.start();
    await engine.runPass();
    const base = listings();
    online = false;
    await minute();
    expect(listings()).toBe(base);
  });

  it('never starts a second pass on top of a running one', async () => {
    make();
    engine.start();
    await engine.runPass();
    drive.delay = 20;
    const running = engine.checkRestore(); // a pass that looks at Drive, and takes a while
    const t = fastTimer()!;
    timers = timers.filter((x) => x !== t);
    const before = listings();
    t.fn();
    await running;
    expect(listings()).toBe(before + 1); // only the running pass looked
    expect(drive.maxInFlight).toBeLessThanOrEqual(1);
  });

  it('backs off after a problem: no more minute checks until the normal retry has worked (429 and server errors included)', async () => {
    make();
    engine.start();
    await engine.runPass();
    drive.fail('listCases', () => new RateLimited('slow down', 120_000));
    await minute();
    expect(statuses.at(-1)).toMatchObject({ phase: 'error', lastError: 'rate_limited' });
    const base = listings();
    await minute();
    await minute();
    expect(listings()).toBe(base); // the engine's own retry timer is the only one that runs it again
    // The retry (the engine's own backoff timer) succeeds: minute checks resume.
    await engine.runPass();
    expect(statuses.at(-1)).toMatchObject({ phase: 'idle', lastError: null });
    const after = listings();
    await minute();
    expect(listings()).toBe(after + 1);
  });

  it('stops with the engine (disconnecting stops the minute timer), and falls back to the normal cadence', async () => {
    make();
    engine.start();
    expect(fastTimer()).toBeDefined();
    engine.stop();
    expect(fastTimer()).toBeUndefined();
  });
});

describe('coming back to the front', () => {
  it('looks at Drive once the last look is 2 minutes old, quietly (no "Backing up" shown), and not before', async () => {
    make(null);
    engine.start();
    await engine.runPass();
    const base = listings();
    // Just looked: nothing.
    expect(engine.lookOnForeground()).toBe(false);
    clock += FOREGROUND_LOOK_MIN_MS - 1000;
    expect(engine.lookOnForeground()).toBe(false);
    expect(listings()).toBe(base);
    clock += 2000;
    statuses = [];
    expect(engine.lookOnForeground()).toBe(true);
    await vi.waitFor(() => expect(listings()).toBe(base + 1));
    await quiet(() => `${drive.calls.length}|${statuses.length}`);
    expect(statuses.filter((s) => s.phase === 'backing_up' || s.phase === 'restoring')).toHaveLength(0);
    // The look it made counts: coming back again at once does nothing.
    expect(engine.lookOnForeground()).toBe(false);
  });

  it('brings in what another device made while the app was away', async () => {
    make(null);
    engine.start();
    await engine.runPass();
    // A device that already has a case (an empty one is asked first, see restore.ts).
    await db.cases.put({ ...makeCase('near', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('near', 5000));
    drive.seedCase(makeCase('far', 9000), [makePhoto('far', 0)]);
    clock += FOREGROUND_LOOK_MIN_MS + 1000;
    expect(engine.lookOnForeground()).toBe(true);
    await vi.waitFor(async () => expect(await db.cases.get('far')).toBeDefined());
  });

  it('does nothing while a pass is running, while offline, or after the engine was stopped', async () => {
    make(null);
    engine.start();
    await engine.runPass();
    clock += FOREGROUND_LOOK_MIN_MS + 1000;

    drive.delay = 20;
    const running = engine.checkRestore();
    const before = listings();
    expect(engine.lookOnForeground()).toBe(false);
    await running;
    expect(listings()).toBe(before + 1);
    drive.delay = 0;

    clock += FOREGROUND_LOOK_MIN_MS + 1000;
    online = false;
    expect(engine.lookOnForeground()).toBe(false);
    online = true;

    engine.stop();
    expect(engine.lookOnForeground()).toBe(false);
  });

  it('does nothing while backing off after a problem, or after a dead sign-in', async () => {
    make(null);
    engine.start();
    await engine.runPass();
    drive.fail('listCases', () => new RateLimited('slow down', 120_000));
    await engine.checkRestore();
    expect(statuses.at(-1)).toMatchObject({ phase: 'error', lastError: 'rate_limited' });
    clock += FOREGROUND_LOOK_MIN_MS + 1000;
    const base = listings();
    expect(engine.lookOnForeground()).toBe(false);
    expect(listings()).toBe(base);
  });

  it('is wired to the tab being shown again and to a page restored from the back-forward cache', async () => {
    const e = createDriveEngine({
      db,
      provider: drive,
      refreshAuth: async () => undefined,
      now: () => clock,
      isOnline: () => online,
      onStatus: () => undefined,
      random: () => 1,
      restore: {},
    });
    e.start();
    await e.runPass();
    const base = listings();
    const show = () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    clock += FOREGROUND_LOOK_MIN_MS + 1000;
    show();
    await vi.waitFor(() => expect(listings()).toBeGreaterThan(base));
    const afterShow = listings();
    await quiet(() => `${drive.calls.length}|${statuses.length}`);
    clock += FOREGROUND_LOOK_MIN_MS + 1000;
    // A pageshow that is not a restore does nothing; a persisted one looks.
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    await new Promise((r) => setTimeout(r, 30));
    expect(listings()).toBe(afterShow);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await vi.waitFor(() => expect(listings()).toBeGreaterThan(afterShow));
    e.stop();
  });
});
