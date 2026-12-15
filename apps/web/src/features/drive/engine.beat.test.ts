import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { quiet } from '@/test/quiet';
import { bindHealth } from '@/features/photos/health/signal';
import { AFTER_ACTIVITY_MS, FAST_EVERY_MS, PICTURES_RETRY_MS, SEND_AFTER_PASS_MS, createDriveEngine, type DriveEngine, type EngineStatus } from './engine';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { AuthExpired, QuotaExceeded, RateLimited } from './provider';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

// A stuck reader cannot be made out of the plain objects this test database stores as pictures: the check is told which photos are "stuck".
const guard = vi.hoisted(() => ({ unreadable: new Set<string>() }));
vi.mock('@/features/photos/health/probe', async (orig) => {
  const m = await orig<typeof import('@/features/photos/health/probe')>();
  return {
    ...m,
    unreadableOf: async (photos: readonly { id: string }[], opts?: unknown) => {
      const bad = photos.filter((p) => guard.unreadable.has(p.id)).map((p) => p.id);
      return bad.length ? bad : m.unreadableOf(photos as never, opts as never);
    },
  };
});

/**
 * The signal between devices, engine side: `onSent` (something was really uploaded) and `lookNow` (a quiet look at Drive because another device said its
 * Drive changed, or a case was opened). Timers by hand (a fake clock), a fake Drive, a real (test) database.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let timers: { id: number; fn: () => void; ms: number }[];
let statuses: EngineStatus[];
let clock: number;
let online: boolean;
let sent: number;
let nextTimerId = 0;

function make(opts: { fast?: boolean } = {}) {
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
    onSent: () => void sent++,
    ...(opts.fast ? { fast: { enabled: () => true, allowed: () => true } } : {}),
  });
}
const listings = () => drive.count('listCases');
const last = () => statuses.at(-1)!;
// at least the old 40 ms, and on while the fake Drive or the statuses are still changing (a busy machine is slower)
const settle = () => quiet(() => `${drive.calls.length}|${statuses.length}|${timers.length}`);
/** A change made while a pass runs asks for one more pass right after it (nothing waits for it here: the fake timers are fired by hand). Fires those, and lets them end. */
async function followUps() {
  for (let i = 0; i < 4; i++) {
    const soon = timers.filter((t) => t.ms === SEND_AFTER_PASS_MS);
    if (soon.length === 0) return;
    for (const t of soon) {
      timers = timers.filter((x) => x !== t);
      t.fn();
    }
    await settle();
  }
}
/** A pass that settles the first-time work (the library file goes up once). */
async function baseline() {
  await engine.runPass();
  sent = 0;
}

beforeEach(async () => {
  userId = `drive-beat-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  timers = [];
  statuses = [];
  clock = 10_000_000;
  online = true;
  sent = 0;
  guard.unreadable.clear();
  bindHealth({ check: () => undefined, stuck: () => false });
});
afterEach(async () => {
  engine.stop();
  bindHealth(null);
  guard.unreadable.clear();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('onSent: tells the app only when something was really uploaded', () => {
  it('fires once after a pass that sent a case, and not after a pass that only looked', async () => {
    make();
    engine.start();
    await baseline();
    await engine.checkRestore(); // looked, nothing waiting
    expect(sent).toBe(0);
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.put(makePhoto('c1', 0));
    await engine.runPass();
    expect(sent).toBe(1);
    expect(drive.cases.has('c1')).toBe(true);
    await engine.runPass(); // everything is backed up now
    expect(sent).toBe(1);
  });

  it('fires for the first library file too (a first pass sends it)', async () => {
    make();
    engine.start();
    await engine.runPass();
    expect(sent).toBe(1);
    expect(drive.library).not.toBeNull();
  });

  it('does not fire for what came IN from Drive (a restored case is not waiting, so it is never sent back)', async () => {
    make();
    engine.start();
    await baseline();
    await db.cases.put({ ...makeCase('near', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('near', 5000));
    drive.seedCase(makeCase('far', 9000), [makePhoto('far', 0)]);
    await engine.checkRestore();
    expect(await db.cases.get('far')).toBeDefined();
    expect(sent).toBe(0);
    // ...and the next pass has nothing to send for it either.
    await engine.runPass();
    expect(sent).toBe(0);
    expect(drive.count('putCase:far')).toBe(0);
  });

  it('a newer copy over unsent local changes keeps the version of this device first ("Before the update"), at most 3 per case, text only', async () => {
    make();
    engine.start();
    await baseline();
    for (let i = 1; i <= 4; i++) {
      // this device changed the case (a link, a tick) and did not send it; the other device's copy is newer
      await db.cases.put({ ...makeCase('c1', 10_000 + i * 100), driveSyncedAt: 5000 });
      drive.seedCase(makeCase('c1', 20_000 + i * 1000));
      await engine.checkRestore();
    }
    const versions = (await db.snapshots.where('caseId').equals('c1').sortBy('at')).filter((v) => v.id.startsWith('drive-local-'));
    expect(versions).toHaveLength(3);
    expect(versions.map((v) => v.id)).toEqual(['drive-local-c1-10200', 'drive-local-c1-10300', 'drive-local-c1-10400']);
    // text only: the saved version is the case record, with no picture in it, and nothing was uploaded for it
    expect(JSON.stringify(versions[0]!.data)).not.toContain('blob');
    expect(drive.calls.filter((c) => c.startsWith('putCase')).length).toBe(0);
  });

  it('fires for a deletion note that is sent', async () => {
    make();
    engine.start();
    await baseline();
    await db.tombstones.put({ id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 9_999 });
    await engine.runPass();
    expect(drive.count('markDeleted:gone')).toBe(1);
    expect(sent).toBe(1);
  });

  it('fires after a pass that sent a case and then met a problem (what went up is up)', async () => {
    make();
    engine.start();
    await baseline();
    await db.cases.put(makeCase('c1', 5000));
    await db.cases.put(makeCase('c2', 5001));
    drive.fail('putCase:c2', () => new RateLimited('slow', 1000));
    await engine.runPass();
    expect(drive.cases.has('c1')).toBe(true);
    expect(sent).toBe(1);
  });

  it('a callback that throws never breaks the pass', async () => {
    engine = createDriveEngine({
      db,
      provider: drive,
      refreshAuth: async () => undefined,
      now: () => clock,
      isOnline: () => online,
      onStatus: (s) => void statuses.push(s),
      random: () => 1,
      setTimer: () => 0,
      clearTimer: () => undefined,
      listen: false,
      restore: {},
      onSent: () => {
        throw new Error('boom');
      },
    });
    engine.start();
    await db.cases.put(makeCase('c1', 5000));
    await engine.runPass();
    expect(last().phase).toBe('idle');
    expect(drive.cases.has('c1')).toBe(true);
  });
});

describe('lookNow', () => {
  it('looks at Drive at once, without the 2-minute minimum, and quietly (no "Backing up" or "Restoring" shown)', async () => {
    make();
    engine.start();
    await baseline();
    const base = listings();
    // Nothing waiting, nothing new: the look is quiet. (clock did not move: lookOnForeground would refuse.)
    expect(engine.lookOnForeground()).toBe(false);
    statuses = [];
    expect(engine.lookNow()).toBe(true);
    await vi.waitFor(() => expect(listings()).toBe(base + 1));
    await settle();
    expect(statuses.filter((s) => s.phase === 'backing_up' || s.phase === 'restoring')).toHaveLength(0);
    expect(engine.lookNow()).toBe(true);
    await vi.waitFor(() => expect(listings()).toBe(base + 2));
    await settle();
  });

  it('brings in what the other device made', async () => {
    make();
    engine.start();
    await baseline();
    await db.cases.put({ ...makeCase('near', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('near', 5000));
    drive.seedCase(makeCase('far', 9000), [makePhoto('far', 0)]);
    expect(engine.lookNow()).toBe(true);
    await vi.waitFor(async () => expect(await db.cases.get('far')).toBeDefined());
    expect(sent).toBe(0);
  });

  it('with ifOlderThanMs it skips when Drive was looked at more recently than that', async () => {
    make();
    engine.start();
    await baseline();
    const base = listings();
    clock += 10_000;
    expect(engine.lookNow({ ifOlderThanMs: 20_000 })).toBe(false);
    clock += 11_000;
    expect(engine.lookNow({ ifOlderThanMs: 20_000 })).toBe(true);
    await vi.waitFor(() => expect(listings()).toBe(base + 1));
    await settle();
    // The look it made counts.
    expect(engine.lookNow({ ifOlderThanMs: 20_000 })).toBe(false);
  });

  it('does nothing when stopped or not started, offline, or after a dead sign-in or a full Drive', async () => {
    make();
    expect(engine.lookNow()).toBe(false); // not started
    engine.start();
    await baseline();
    online = false;
    expect(engine.lookNow()).toBe(false);
    online = true;
    engine.stop();
    expect(engine.lookNow()).toBe(false); // stopped

    drive = new FakeDrive();
    make();
    engine.start();
    drive.fail('root', () => new AuthExpired('x'), 2);
    await engine.runPass();
    expect(last().phase).toBe('error_auth');
    const base = listings();
    expect(engine.lookNow()).toBe(false);
    expect(listings()).toBe(base);
    engine.stop();

    drive = new FakeDrive();
    make();
    engine.start();
    await db.cases.put(makeCase('c1', 5000));
    drive.fail('putCase', () => new QuotaExceeded('full'));
    await engine.runPass();
    expect(last().phase).toBe('error_full');
    expect(engine.lookNow()).toBe(false);
  });

  it('does nothing while backing off after a problem', async () => {
    make();
    engine.start();
    await baseline();
    drive.fail('listCases', () => new RateLimited('slow down', 120_000));
    await engine.checkRestore();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'rate_limited' });
    const base = listings();
    expect(engine.lookNow()).toBe(false);
    expect(listings()).toBe(base);
  });

  it('is not lost while a pass is running: it follows right after (the existing rerun)', async () => {
    make();
    engine.start();
    await baseline();
    // The look is asked for while a pass is running and has already looked (it is at the library file, after the listing).
    let asked = false;
    drive.before = async (call) => {
      if (call === 'getLibrary' && !asked) {
        asked = true;
        expect(engine.lookNow()).toBe(true); // promised
      }
    };
    const before = listings();
    await engine.checkRestore();
    expect(asked).toBe(true);
    expect(listings()).toBe(before + 1); // only the running pass looked so far
    drive.before = null;
    // The rerun is a short timer; when it fires, the promised look happens.
    const rerun = timers.find((t) => t.ms === SEND_AFTER_PASS_MS);
    expect(rerun, 'a pass is scheduled right after').toBeDefined();
    timers = timers.filter((t) => t !== rerun);
    rerun!.fn();
    await vi.waitFor(() => expect(listings()).toBe(before + 2));
    await settle();
  });
});

describe('a case that cannot be sent (unreadable picture) does not hold back receiving', () => {
  async function blocked() {
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.put(makePhoto('c1', 0));
    guard.unreadable.add('c1-p0');
    await engine.runPass();
    // The case's text is stamped by this pass, which asks for one more quiet pass (it finds the pictures still blocked and sends nothing).
    await followUps();
    expect(last()).toMatchObject({ phase: 'paused_pictures', lastError: 'pictures' });
  }
  // A case arriving from Drive makes a short follow-up pass (the usual reaction to a write: it finds nothing to send); nothing else may be sooner than the normal rhythm.
  const retryTimers = () => timers.filter((t) => t.ms === PICTURES_RETRY_MS);

  it('lookNow runs in paused_pictures, brings in the other device\'s case, and ends in the same calm state with the normal retry rhythm', async () => {
    make();
    engine.start();
    await baseline();
    await blocked();
    timers = [];
    drive.seedCase(makeCase('far', 9000), [makePhoto('far', 0)]);
    const base = listings();
    statuses = [];
    expect(engine.lookNow()).toBe(true);
    await vi.waitFor(async () => expect(await db.cases.get('far')).toBeDefined());
    await settle();
    expect(listings()).toBe(base + 1);
    expect(last()).toMatchObject({ phase: 'paused_pictures', lastError: 'pictures' });
    // No flicker of "Backing up" for the case that is still blocked.
    expect(statuses.filter((s) => s.phase === 'backing_up')).toHaveLength(0);
    // The case's text went up with the first (blocked) pass and is not sent again.
    expect(drive.count('putCase:c1')).toBe(1);
    // The follow-up pass the arriving case causes (if any) ends in the same calm state, with the normal retry rhythm.
    for (const t of timers.filter((x) => x.ms === AFTER_ACTIVITY_MS)) {
      timers = timers.filter((x) => x !== t);
      t.fn();
    }
    await settle();
    await followUps();
    expect(last().phase).toBe('paused_pictures');
    expect(drive.count('putCase:c1')).toBe(1);
    expect(timers.map((t) => t.ms).filter((ms) => ms !== 1000)).toEqual([PICTURES_RETRY_MS]);
  });

  it('looking again and again does not make the retry faster or start a loop', async () => {
    make();
    engine.start();
    await baseline();
    await blocked();
    for (let i = 0; i < 4; i++) {
      timers = [];
      expect(engine.lookNow()).toBe(true);
      await settle();
      await followUps();
      await vi.waitFor(() => expect(timers.map((t) => t.ms)).toEqual([PICTURES_RETRY_MS]));
      expect(last().phase).toBe('paused_pictures');
    }
    expect(drive.count('putCase:c1')).toBe(1);
  });

  it('the "Faster" minute check and coming back to the front also look while a case is blocked', async () => {
    make({ fast: true });
    engine.start();
    await baseline();
    await blocked();
    const base = listings();
    clock += FAST_EVERY_MS;
    const tick = timers.find((t) => t.ms === FAST_EVERY_MS)!;
    timers = timers.filter((t) => t !== tick);
    tick.fn();
    await settle();
    expect(listings()).toBe(base + 1);
    expect(last().phase).toBe('paused_pictures');
    expect(retryTimers()).toHaveLength(1);
    expect(timers.filter((t) => t.ms === AFTER_ACTIVITY_MS)).toEqual([]);

    clock += 3 * 60_000;
    expect(engine.lookOnForeground()).toBe(true);
    await settle();
    expect(listings()).toBe(base + 2);
    expect(last().phase).toBe('paused_pictures');
    expect(retryTimers()).toHaveLength(1);
    expect(timers.filter((t) => t.ms === AFTER_ACTIVITY_MS)).toEqual([]);
    expect(drive.count('putCase:c1')).toBe(1);
  });

  it('once the pictures open again the next pass sends the case as always', async () => {
    make();
    engine.start();
    await baseline();
    await blocked();
    guard.unreadable.clear();
    await engine.lookNow();
    await settle();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(drive.cases.has('c1')).toBe(true);
    expect(sent).toBeGreaterThan(0);
  });
});
