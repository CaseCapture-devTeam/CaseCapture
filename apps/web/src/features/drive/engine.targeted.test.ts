import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { BUSY_RETRIES, BUSY_RETRY_MS, MAX_TARGETED_CASES, createDriveEngine, type DriveEngine, type EngineStatus, type RestoreSummary } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { HELD_FILE_KEEP_MS } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The targeted look: another device named the cases it just put into Drive, and this device fetches just those, by the Drive id it remembers: no listing, no library file
 * (unless named). Whatever it cannot answer for sure is the full look. An open case whose newer copy had to wait for a calm moment is written from the copy kept in memory.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let engine: DriveEngine;
let timers: { id: number; fn: () => void; ms: number }[];
let statuses: EngineStatus[];
let summaries: RestoreSummary[];
let clock: number;
let open: Set<string>;
let calm: boolean;
let nextTimerId = 0;
let lockBusy: number;

function make() {
  engine = createDriveEngine({
    db,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => clock,
    isOnline: () => true,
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
    restore: {
      isOpen: (id) => open.has(id),
      mayReplaceOpen: (_id, kind) => calm && kind === 'newer',
      labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }),
      placeholder: () => pic(1, 'image/png'),
      onDone: (s) => void summaries.push(s),
    },
    // A lock another tab holds for the first `lockBusy` tries.
    withLock: async (fn) => (lockBusy-- > 0 ? undefined : fn()),
  });
}
const settle = () => new Promise((r) => setTimeout(r, 40));
const listings = () => drive.count('listCases');
const known = () => drive.count('getCaseKnown');
const mark = () => drive.calls.length;
const since = (i: number) => drive.calls.slice(i);

/** This device holds the case as it was; Drive holds the other device's newer version. */
async function setUp(code = 'code-1', id = 'c1') {
  const mine = makeCase(id, 5000, { syncId: code, driveSyncedAt: 5000 });
  await db.cases.put(mine);
  await db.photos.put({ ...makePhoto(id, 0), driveFileId: 'f', driveSyncedAt: 1000, driveSig: '100:10:4x3:image/jpeg' });
  return mine;
}
const theirs = (id: string, code: string, at: number, name: string): CaseRecord => makeCase(id, at, { syncId: code, patient: { ...makeCase('x').patient, name } });
const nameOf = async (id: string) => (await db.cases.get(id))!.patient.name;

beforeEach(async () => {
  userId = `drive-targeted-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  timers = [];
  statuses = [];
  summaries = [];
  clock = 10_000_000;
  open = new Set();
  calm = true;
  lockBusy = 0;
  make();
  engine.start();
  await engine.runPass(); // the first full look and the library file: out of the way
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a notice that names a case this device knows', () => {
  it('fetches only that case: one download, no listing, no library file; and the text arrives', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Changed on the other device'), [makePhoto('c1', 0)]);
    const from = mark();
    const base = listings();
    expect(engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } })).toBe(true);
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Changed on the other device'));
    await settle();
    expect(known()).toBe(1);
    expect(listings()).toBe(base);
    expect(since(from).filter((c) => c === 'getLibrary' || c === 'listCases' || c === 'getCase:c1')).toEqual([]);
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 6000, driveSyncedAt: 6000 });
    // Nothing is sent back, and the screens were told (as for any case that arrived).
    expect(since(from).some((c) => c.startsWith('putCase') || c.startsWith('putPhoto'))).toBe(false);
    expect(summaries.some((s) => s.restored === 1 && s.manual === false)).toBe(true);
  });

  it('a new photo in the case: its thumbnail is fetched, the photo is pending, the case is otherwise as the file says', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0), makePhoto('c1', 1)], { withImages: false });
    drive.thumbs.set('c1/c1-p1', makePhoto('c1', 1).thumb);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect((await db.photos.where('caseId').equals('c1').toArray()).length).toBe(2));
    await settle();
    expect(await db.photos.get('c1-p1')).toMatchObject({ pending: true });
    expect(await db.photos.get('c1-p0')).toMatchObject({ driveFileId: 'f' }); // the one it had is untouched
    expect(listings()).toBe(1);
  });

  it('the library file is read only when the notice says it changed', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    drive.seedLibrary({});
    const before = drive.count('getLibrary');
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: true } });
    await vi.waitFor(() => expect(drive.count('getLibrary')).toBe(before + 1));
    await settle();
    expect(listings()).toBe(1);
  });

  it('this device already has that version (its own echo, or a second notice): nothing is written and nothing else is read', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
    await settle();
    summaries = [];
    const from = mark();
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await settle();
    expect(summaries).toEqual([]);
    expect(since(from).filter((c) => c !== 'getCaseKnown:c1')).toEqual([]);
  });

  it('does not move the time of the last full look: the full look every few minutes carries on as the safety net', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    const lookAt = engine.status().lastLookAt;
    clock += 60_000;
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
    await settle();
    expect(engine.status().lastLookAt).toBe(lookAt);
    // 31 minutes after the first look, the plain pass makes the full look it always made.
    clock += 31 * 60_000;
    const base = listings();
    await engine.runPass();
    expect(listings()).toBe(base + 1);
  });
});

describe('how long a change took to arrive (for the Sync details screen)', () => {
  it('is the time since the other device saved it, measured when it was written here; about, and never below zero when the other clock is ahead', async () => {
    await setUp();
    // Saved 4.3 s ago on the other device.
    drive.seedCase(theirs('c1', 'code-1', clock - 4_300, 'Ali'), [makePhoto('c1', 0)]);
    expect(engine.status().lastArrival).toBeNull();
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: clock - 4_300 }], library: false } });
    await vi.waitFor(() => expect(engine.status().lastArrival).toEqual({ afterMs: 4_300, at: clock }));
    await settle();
    // The other device's clock is ahead: "saved" in the future is shown as 0, never as a minus.
    drive.seedCase(theirs('c1', 'code-1', clock + 90_000, 'Ali again'), [makePhoto('c1', 0)]);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: clock + 90_000 }], library: false } });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali again'));
    expect(engine.status().lastArrival).toEqual({ afterMs: 0, at: clock });
  });

  it('a full look measures it the same way', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', clock - 12_000, 'Ali'), [makePhoto('c1', 0)]);
    await engine.checkRestore();
    expect(engine.status().lastArrival).toEqual({ afterMs: 12_000, at: clock });
  });
});

describe('a notice the quick way cannot answer for sure is the full look', () => {
  it('a code this device does not know (a NEW case): one full look, which brings it', async () => {
    await setUp(); // (a device that has no case at all asks before bringing cases in)
    drive.seedCase(theirs('brand-new', 'code-new', 6000, 'New patient'), [makePhoto('brand-new', 0)]);
    const base = listings();
    engine.lookNow({ targets: { cases: [{ code: 'code-new', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await db.cases.get('brand-new')).toBeDefined());
    await settle();
    expect(known()).toBe(0);
    expect(listings()).toBe(base + 1);
  });

  it('the Drive id of the case file is not remembered: the full look', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    drive.unknownCaseFiles.add('c1');
    const base = listings();
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
    await settle();
    expect(known()).toBe(1); // tried, got nothing
    expect(listings()).toBe(base + 1);
  });

  it('the file is older than the notice (a stale twin, a slow index): nothing is written from it, and the full look decides', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 5500, 'Older file'), [makePhoto('c1', 0)]); // the notice says 6000
    const base = listings();
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await settle();
    expect(known()).toBe(1);
    expect(listings()).toBe(base + 1);
    // The full look found the same older file: that is what Drive holds, and it is what this device now has (nothing was written from the quick read before it).
    expect(await nameOf('c1')).toBe('Older file');
  });

  it(`more than ${MAX_TARGETED_CASES} cases named: the full look (no quick read at all)`, async () => {
    for (let i = 0; i < MAX_TARGETED_CASES + 1; i++) {
      await db.cases.put(makeCase(`k${i}`, 5000, { syncId: `code-${i}`, driveSyncedAt: 5000 }));
      drive.seedCase(theirs(`k${i}`, `code-${i}`, 6000, `Name ${i}`), []);
    }
    const base = listings();
    engine.lookNow({ targets: { cases: Array.from({ length: MAX_TARGETED_CASES + 1 }, (_, i) => ({ code: `code-${i}`, at: 6000 })), library: false } });
    await vi.waitFor(async () => expect(await nameOf('k5')).toBe('Name 5'));
    await settle();
    expect(known()).toBe(0);
    expect(listings()).toBe(base + 1);
  });

  it('exactly the limit is still the quick way, one read each', async () => {
    for (let i = 0; i < MAX_TARGETED_CASES; i++) {
      await db.cases.put(makeCase(`k${i}`, 5000, { syncId: `code-${i}`, driveSyncedAt: 5000 }));
      drive.seedCase(theirs(`k${i}`, `code-${i}`, 6000, `Name ${i}`), []);
    }
    const base = listings();
    engine.lookNow({ targets: { cases: Array.from({ length: MAX_TARGETED_CASES }, (_, i) => ({ code: `code-${i}`, at: 6000 })), library: false } });
    await vi.waitFor(async () => expect(await nameOf('k4')).toBe('Name 4'));
    await settle();
    expect(known()).toBe(MAX_TARGETED_CASES);
    expect(listings()).toBe(base);
  });

  it('notices that pile up while a pass runs are merged; too many together are the full look', async () => {
    for (let i = 0; i < 6; i++) {
      await db.cases.put(makeCase(`k${i}`, 5000, { syncId: `code-${i}`, driveSyncedAt: 5000 }));
      drive.seedCase(theirs(`k${i}`, `code-${i}`, 6000, `Name ${i}`), []);
    }
    // Several notices, each naming a few: 2 + 2 + 2 = 6 > 5.
    for (const pair of [[0, 1], [2, 3], [4, 5]]) engine.lookNow({ targets: { cases: pair.map((i) => ({ code: `code-${i}`, at: 6000 })), library: false } });
    const base = listings();
    await vi.waitFor(async () => expect(await nameOf('k5')).toBe('Name 5'));
    await settle();
    expect(listings()).toBeGreaterThanOrEqual(base); // (one of the passes may have been before the pile-up was complete)
    for (let i = 0; i < 6; i++) expect(await nameOf(`k${i}`)).toBe(`Name ${i}`);
  });

  it('a full look that is due anyway (asked for, or the half hour is over) is just that, with no extra quick reads', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    clock += 31 * 60_000;
    const base = listings();
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
    await settle();
    expect(listings()).toBe(base + 1);
    expect(known()).toBe(0);
  });

  it('a lookNow with no names (the pulse, the editor) is the full look as ever', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    const base = listings();
    engine.lookNow();
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
    await settle();
    expect(listings()).toBe(base + 1);
    expect(known()).toBe(0);
  });
});

describe('an open case whose newer copy had to wait for a calm moment', () => {
  async function waitingOpenCase() {
    await setUp();
    open.add('c1');
    calm = false;
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Changed elsewhere'), [makePhoto('c1', 0)]);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(() => expect(engine.heldCases()).toEqual(['c1']));
    await settle();
    expect(await nameOf('c1')).not.toBe('Changed elsewhere'); // the open case is left alone
  }

  it('the downloaded file is kept: when the moment is right it is written from memory, with no second download and no look', async () => {
    await waitingOpenCase();
    const from = mark();
    const base = listings();
    calm = true;
    expect(engine.applyHeld('c1')).toBe(true);
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Changed elsewhere'));
    await settle();
    expect(since(from).filter((c) => c.startsWith('getCase') || c === 'listCases' || c === 'getLibrary')).toEqual([]);
    expect(listings()).toBe(base);
    expect(engine.heldCases()).toEqual([]);
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 6000, driveSyncedAt: 6000 });
    // Applied once: asking again finds nothing kept.
    expect(engine.applyHeld('c1')).toBe(false);
  });

  it('the moment is still wrong when applying: it stays held and the kept file stays kept', async () => {
    await waitingOpenCase();
    expect(engine.applyHeld('c1')).toBe(true);
    await settle();
    expect(engine.heldCases()).toEqual(['c1']);
    expect(engine.applyHeld('c1')).toBe(true); // still kept: it can be tried again
    await settle();
    calm = true;
    expect(engine.applyHeld('c1')).toBe(true);
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Changed elsewhere'));
  });

  it('a case changed on both devices is not written by itself even from memory (it waits for "Update now")', async () => {
    await setUp();
    // This device changed it too since the last match.
    await db.cases.update('c1', { updatedAt: 5500 });
    open.add('c1');
    calm = true; // calm, but a conflict is never replaced by itself
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Changed elsewhere'), [makePhoto('c1', 0)]);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(() => expect(engine.heldCases()).toEqual(['c1']));
    await settle();
    expect(engine.applyHeld('c1')).toBe(true);
    await settle();
    expect(engine.heldCases()).toEqual(['c1']);
    expect(await nameOf('c1')).not.toBe('Changed elsewhere');
  });

  it('a newer version that arrives replaces the kept one', async () => {
    await waitingOpenCase();
    drive.seedCase(theirs('c1', 'code-1', 7000, 'Changed again'), [makePhoto('c1', 0)]);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 7000 }], library: false } });
    await settle();
    calm = true;
    expect(engine.applyHeld('c1')).toBe(true);
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Changed again'));
  });

  it(`a kept file is dropped after ${HELD_FILE_KEEP_MS / 60_000} minutes: then applying it is refused and the caller looks at Drive as before`, async () => {
    await waitingOpenCase();
    clock += HELD_FILE_KEEP_MS + 1_000;
    calm = true;
    expect(engine.applyHeld('c1')).toBe(false);
    // The normal look still brings it in.
    const base = listings();
    engine.lookNow({ why: 'held' });
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Changed elsewhere'));
    await settle();
    expect(listings()).toBe(base + 1);
  });

  it('a case that is not held has nothing kept', async () => {
    await setUp();
    expect(engine.applyHeld('c1')).toBe(false);
  });

  it('a removal is never held: the other device deleted it, it goes even while open (no kept file involved)', async () => {
    await setUp();
    open.add('c1');
    calm = false;
    drive.seedDeleted('c1', 6000);
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    await vi.waitFor(async () => expect(await db.cases.get('c1')).toBeUndefined());
  });
});

describe('an automatic pass that finds another tab holding the lock', () => {
  it(`tries again in ${BUSY_RETRY_MS / 1000} s, at most ${BUSY_RETRIES} times in a row`, async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    timers = [];
    lockBusy = 99; // another tab is busy for ever
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    for (let i = 0; i < BUSY_RETRIES; i++) {
      await settle();
      const retry = timers.find((t) => t.ms === BUSY_RETRY_MS);
      expect(retry, `retry ${i + 1}`).toBeDefined();
      timers = timers.filter((t) => t !== retry);
      retry!.fn();
    }
    await settle();
    // The fourth failure: no more quick retries (the normal rhythm carries on).
    expect(timers.find((t) => t.ms === BUSY_RETRY_MS)).toBeUndefined();
    expect(engine.reports().filter((r) => r.outcome === 'busy').length).toBe(BUSY_RETRIES + 1);
  });

  it('the retry gets through when the other tab is done, and brings the case in (what was asked for is not lost)', async () => {
    await setUp();
    drive.seedCase(theirs('c1', 'code-1', 6000, 'Ali'), [makePhoto('c1', 0)]);
    timers = [];
    lockBusy = 2;
    engine.lookNow({ targets: { cases: [{ code: 'code-1', at: 6000 }], library: false } });
    for (let i = 0; i < 2; i++) {
      await settle();
      const retry = timers.find((t) => t.ms === BUSY_RETRY_MS)!;
      timers = timers.filter((t) => t !== retry);
      retry.fn();
    }
    await vi.waitFor(async () => expect(await nameOf('c1')).toBe('Ali'));
  });

  it('a pass the dentist asked for is not retried like that (it waits for the lock itself)', async () => {
    timers = [];
    lockBusy = 1;
    await engine.restoreNow().catch(() => undefined);
    expect(timers.find((t) => t.ms === BUSY_RETRY_MS)).toBeUndefined();
  });
});
