import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editedOf } from '@/domain/edited';
import type { CaseRecord } from '@/domain/types';
import { saveCase } from '@/features/cases/repo';
import { CaseCaptureDB, closeUserDb, db, deleteUserDb, openUserDb, userDbName } from '@/storage/db';
import { createDriveEngine, type EngineStatus, type RestoreSummary } from './engine';
import { FakeDrive, makeCase, pic } from './fakeDrive';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The app saves cases by itself (a patient page or a shared link brought up to date, a charge memory ...). Such a save must reach the dentist's other devices, but it is
 * NOT an edit: no "just now" on Home, no "a newer version is on your other device", no "N cases arrived", and no ping-pong between the devices. Two devices, one Drive; each device
 * is its own database and a "pass" is a fresh engine run on it (restore first, then upload), like the real app.
 */
type Dev = 'A' | 'B';
let drive: FakeDrive;
let tag: string;
let n = 0;
let tick: number;
const dbName = (d: Dev) => `${tag}-${d}`;
let open: Record<Dev, Set<string>>;
let summaries: RestoreSummary[];
let replaced: { id: string; quiet: boolean | undefined }[];
let status: EngineStatus | null;
let uploads: number;

async function on(d: Dev) {
  return openUserDb(dbName(d));
}
const later = (s = 60) => void (tick += s * 1000);

async function pass(d: Dev, may = false, confirmed = false): Promise<void> {
  const database = new CaseCaptureDB(userDbName(dbName(d)));
  await database.open();
  const engine = createDriveEngine({
    db: database,
    provider: drive,
    refreshAuth: async () => undefined,
    now: () => Date.now(),
    isOnline: () => true,
    onStatus: (s) => void (status = s),
    random: () => 1,
    setTimer: () => 0,
    clearTimer: () => undefined,
    listen: false,
    onSent: () => void uploads++,
    restore: {
      isOpen: (id) => open[d].has(id),
      mayReplaceOpen: () => may,
      onOpenReplaced: (id, o) => void replaced.push({ id, quiet: o?.quiet }),
      onDone: (s) => void summaries.push(s),
      labels: () => ({ fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' }),
      placeholder: () => pic(1, 'image/png'),
    },
  });
  engine.start();
  try {
    // (An empty device asks before it brings cases in: the first pass of a device says yes.)
    if (confirmed) await engine.restoreNow();
    else await engine.runPass();
  } finally {
    engine.stop();
    database.close();
  }
}

const row = async (d: Dev, id = 'c1'): Promise<CaseRecord> => (await (await on(d)).cases.get(id))!;
/** What the dentist does: the case as it is there, changed, saved like the editor's autosave. */
async function edit(d: Dev, change: (c: CaseRecord) => void): Promise<void> {
  await on(d);
  const c = structuredClone(await row(d));
  change(c);
  await saveCase(c);
}
/** What the app does on its own (a page brought up to date, a charge memory ...). */
async function auto(d: Dev, change: (c: CaseRecord) => void): Promise<void> {
  await on(d);
  const c = structuredClone(await row(d));
  change(c);
  await saveCase(c, { auto: true });
}
const pageCharged = (c: CaseRecord) => void (c.patientPageCharge = { chargedAt: Date.now() });
const news = () => summaries.reduce((m, s) => m + (s.restored - s.quiet), 0);

beforeEach(async () => {
  tag = `merge-auto-${++n}`;
  tick = 1_900_000_000_000;
  open = { A: new Set(), B: new Set() };
  summaries = [];
  replaced = [];
  status = null;
  uploads = 0;
  drive = new FakeDrive();
  vi.spyOn(Date, 'now').mockImplementation(() => tick);
  await on('A');
  await db.cases.put(makeCase('c1', tick - 10_000));
  later();
  await edit('A', (c) => void (c.doctor = 'Dr. First'));
  later();
  await pass('A');
  later();
  await pass('B', false, true);
  summaries.length = 0;
  replaced.length = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(dbName('A'));
  await deleteUserDb(dbName('B'));
});

describe('an automatic save on one device', () => {
  it('reaches the other device without being an edit there: Home time unchanged, nothing announced', async () => {
    const editedAt = editedOf(await row('B'));
    later(3 * 86_400);
    await auto('A', pageCharged);
    later();
    await pass('A');
    later();
    await pass('B');
    const b = await row('B');
    expect(b.patientPageCharge).toBeTruthy(); // it arrived
    expect(b.updatedAt).toBeGreaterThan(editedAt);
    expect(editedOf(b)).toBe(editedAt); // Home still says what it said
    expect(summaries.reduce((m, s) => m + s.restored, 0)).toBe(1);
    expect(news()).toBe(0); // ... and the notice "N cases arrived" counts nothing
  });

  it('is brought in silently into a case that is open on the other device (no notice), and while it must wait there is no bar', async () => {
    open.B.add('c1');
    later();
    await auto('A', pageCharged);
    later();
    await pass('A');
    later();
    await pass('B', false); // not a good moment: it waits
    expect((await row('B')).patientPageCharge).toBeUndefined();
    expect(status!.restoreHeldIds).toEqual(['c1']);
    expect(status!.restoreHeldQuiet).toEqual(['c1']);
    expect(status!.restoreHeld).toBe(0); // nothing for the dentist to hear about
    later();
    await pass('B', true); // a good moment: it comes in
    expect((await row('B')).patientPageCharge).toBeTruthy();
    expect(replaced).toEqual([{ id: 'c1', quiet: true }]); // loaded without the "Updated from your other device" notice
  });

  it('does not loop: after the two passes nothing changes any more on either device, and nothing is uploaded again', async () => {
    later();
    await auto('A', pageCharged);
    later();
    await pass('A');
    later();
    await pass('B');
    const snapshot = async () => JSON.stringify([await row('A'), await row('B')].map((c) => [c.updatedAt, editedOf(c), c.driveSyncedAt]));
    const settled = await snapshot();
    const sent = uploads;
    for (let i = 0; i < 3; i++) {
      later();
      await pass('A');
      later();
      await pass('B');
    }
    expect(await snapshot()).toBe(settled);
    expect(uploads).toBe(sent);
  });

  it('automatic saves on BOTH devices at once end the same on both, and are still no edit', async () => {
    const editedAt = editedOf(await row('A'));
    later();
    await auto('A', pageCharged);
    later(1); // (two devices never save at the very same millisecond)
    await auto('B', (c) => void (c.shareAuto = false));
    for (let i = 0; i < 3; i++) {
      later();
      await pass('A');
      later();
      await pass('B');
    }
    const [a, b] = [await row('A'), await row('B')];
    expect(editedOf(a)).toBe(editedAt);
    expect(editedOf(b)).toBe(editedAt);
    expect(a.updatedAt).toBe(b.updatedAt);
    expect(a.patientPageCharge && b.patientPageCharge).toBeTruthy();
    expect(a.shareAuto).toBe(false);
    expect(b.shareAuto).toBe(false);
  });
});

describe('automatic saves on both devices while the case is open on one', () => {
  it('wait quietly (no bar), and come in when the moment is right', async () => {
    open.B.add('c1');
    later();
    await auto('A', pageCharged);
    later(1);
    await auto('B', (c) => void (c.shareAuto = false));
    later();
    await pass('A');
    later();
    await pass('B', false);
    expect(status!.restoreHeldIds).toEqual(['c1']);
    expect(status!.restoreHeldQuiet).toEqual(['c1']);
    expect(status!.restoreHeld).toBe(0);
  });

  it('but a real edit on B while A saved by itself is a conflict the dentist hears about, as before', async () => {
    open.B.add('c1');
    later();
    await auto('A', pageCharged);
    later(1);
    await edit('B', (c) => void (c.doctor = 'Dr. B'));
    later();
    await pass('A');
    later();
    await pass('B', false);
    expect(status!.restoreHeldQuiet).toEqual([]);
    expect(status!.restoreHeldConflict).toEqual(['c1']);
    expect(status!.restoreHeld).toBe(1);
  });
});

describe('a real edit on one device', () => {
  it('is news on the other: "just now" there, counted, and the bar waits for an open case', async () => {
    later();
    await edit('A', (c) => void (c.doctor = 'Dr. Second'));
    const editedAt = editedOf(await row('A'));
    later();
    await pass('A');
    later();
    await pass('B');
    const b = await row('B');
    expect(b.doctor).toBe('Dr. Second');
    expect(editedOf(b)).toBe(editedAt);
    expect(news()).toBe(1);

    open.B.add('c1');
    later();
    await edit('A', (c) => void (c.doctor = 'Dr. Third'));
    later();
    await pass('A');
    later();
    await pass('B', false);
    expect(status!.restoreHeldQuiet).toEqual([]);
    expect(status!.restoreHeld).toBe(1);
  });

  it('after automatic saves is still news: the edit time is the edit', async () => {
    later();
    await auto('A', pageCharged);
    later();
    await edit('A', (c) => void (c.doctor = 'Dr. Fourth'));
    const editedAt = editedOf(await row('A'));
    expect(editedAt).toBe((await row('A')).updatedAt);
    later();
    await pass('A');
    later();
    await pass('B');
    expect(editedOf(await row('B'))).toBe(editedAt);
    expect(news()).toBe(1);
  });

  it('on B while A saved by itself: nothing is lost on either side, and the case was last edited when B edited it', async () => {
    later();
    await auto('A', pageCharged);
    later();
    await edit('B', (c) => void (c.doctor = 'Dr. B'));
    const bEdit = editedOf(await row('B'));
    for (let i = 0; i < 3; i++) {
      later();
      await pass('A');
      later();
      await pass('B');
    }
    const [a, b] = [await row('A'), await row('B')];
    for (const c of [a, b]) {
      expect(c.doctor).toBe('Dr. B');
      expect(c.patientPageCharge).toBeTruthy();
    }
    expect(editedOf(a)).toBe(bEdit);
    expect(editedOf(b)).toBe(bEdit);
    expect(a.updatedAt).toBe(b.updatedAt);
  });
});

describe('cases made before "last edited" existed', () => {
  it('count as edited at their own time, and an old app\'s newer copy is news as it always was', async () => {
    await on('A');
    // an older app saves the case (no pair at all) and the other device has not seen it
    later();
    const old = structuredClone((await db.cases.get('c1'))!);
    old.doctor = 'Dr. Old app';
    old.updatedAt = tick;
    delete old.editedAt;
    delete old.autoAt;
    await db.cases.put(old);
    expect(editedOf(old)).toBe(old.updatedAt);
    later();
    await pass('A');
    later();
    await pass('B');
    expect(editedOf(await row('B'))).toBe(old.updatedAt);
    expect(news()).toBe(1);
  });
});
