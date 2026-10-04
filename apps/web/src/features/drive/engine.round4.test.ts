import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive, type Item } from './driveHttpFake';
import { makeCase, makePhoto } from './fakeDrive';
import { createDriveEngine, type DriveEngine } from './engine';
import { runRestore } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The third review's R1 / R2: the real backup engine and the real Google provider against the request-level fake Drive. Something in the
 * dentist's Drive is deleted by hand while the app runs (or between two sessions): after a short while (at most two looks) everything is
 * back, with its pictures, and a new device can restore it all. (The suite runs against both answers Drive gives to "create inside a
 * binned folder": see `CC_FAKE_TRASH`.)
 */

let userId: string;
let n = 0;
let drive: HttpDrive;
let clock: number;
const HALF_HOUR = 31 * 60 * 1000;

beforeEach(async () => {
  userId = `drive-round4-${++n}`;
  await openUserDb(userId);
  drive = new HttpDrive();
  clock = 10_000_000;
});
afterEach(async () => {
  engine?.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

let engine: DriveEngine | null = null;
const provider = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock });
const startEngine = (p = provider()) => {
  engine?.stop();
  engine = createDriveEngine({ db, provider: p, refreshAuth: async () => undefined, now: () => clock, isOnline: () => true, onStatus: () => undefined, setTimer: () => 0, clearTimer: () => undefined, listen: false });
  engine.start();
  return engine;
};
/** One pass, then time passes (a bit more than the half hour between two looks at the Drive). */
const pass = async (e: DriveEngine, advance = HALF_HOUR) => {
  clock += advance;
  const before = drive.log.length;
  await e.runPass();
  return drive.log.length - before;
};
const bin = (it: Item) => {
  it.trashed = true;
};
const liveCaseFolders = () => drive.live('casedir').map((f) => drive.pathOf(f.id)).sort();

async function seed() {
  const cases = [
    makeCase('c1', 5000, { specialty: 'ortho', patient: { ...makeCase('x').patient, name: 'Ahmed Ali' } }),
    makeCase('c2', 6000, { specialty: 'endo', patient: { ...makeCase('x').patient, name: 'Sara Hassan' } }),
  ];
  await db.cases.bulkPut(cases);
  await db.photos.bulkPut([...[1, 2].map((i) => makePhoto('c1', i)), ...[1, 2].map((i) => makePhoto('c2', i))]);
}
const EXPECTED = ['CaseCapture/Endodontics/Sara Hassan', 'CaseCapture/Orthodontics/Ahmed Ali'];

/** Everything is live and in place: 2 patient folders, 4 pictures + 4 thumbnails + 2 case files, none in the bin, App data with the library. */
function expectEverythingLive() {
  expect(liveCaseFolders()).toEqual(EXPECTED);
  expect(drive.live('photo')).toHaveLength(4);
  expect(drive.live('thumb')).toHaveLength(4);
  expect(drive.live('case').filter((f) => f.appProperties.deleted !== '1')).toHaveLength(2);
  expect(drive.live('library')).toHaveLength(1);
  expect(drive.live('root')).toHaveLength(1);
  for (const f of drive.live('photo')) expect(drive.pathOf(f.id)).toMatch(/^CaseCapture\/(Endodontics\/Sara Hassan|Orthodontics\/Ahmed Ali)\/Photos\//);
}

async function newDeviceRestores() {
  await db.transaction('rw', db.cases, db.photos, db.kv, async () => {
    await db.cases.clear();
    await db.photos.clear();
  });
  const out = await runRestore(
    { db, provider: provider(), now: () => ++clock, check: () => undefined, isOpen: () => false, labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }), placeholder: () => new Blob(['x']), onProgress: () => undefined },
    { confirmed: true, declined: false },
  );
  expect(out).toMatchObject({ restored: 2, unreadable: 0 });
  expect((await db.cases.toArray()).map((c) => c.id).sort()).toEqual(['c1', 'c2']);
  expect((await db.photos.toArray()).map((p) => p.id).sort()).toEqual(['c1-p1', 'c1-p2', 'c2-p1', 'c2-p2']);
}

describe('R1: something the dentist deleted in Drive is never replaced quietly', () => {
  it('the CaseCapture folder binned while the app runs: the next pass notices, starts over, everything is back', async () => {
    await seed();
    const e = startEngine();
    await pass(e);
    expectEverythingLive();
    const first = drive.live('root')[0]!;
    bin(first);
    await pass(e, 60_000); // a short while later: no look is due, only the folder check of the pass
    expect(first.trashed).toBe(true);
    expectEverythingLive();
    expect(drive.live('root')[0]!.id).not.toBe(first.id);
    await newDeviceRestores();
  });

  it('the CaseCapture folder binned between two sessions (nothing remembered): a new one is made and everything is sent again', async () => {
    await seed();
    await pass(startEngine());
    bin(drive.live('root')[0]!);
    const e = startEngine(provider()); // the app was closed and opened again
    await pass(e, 60_000);
    expectEverythingLive();
    await newDeviceRestores();
  });

  it('the folder is binned while the first look of a session is working: the folder code never makes it by itself, the pass goes round again', async () => {
    await seed();
    const e = startEngine();
    await pass(e);
    let done = false;
    drive.hook = (_n, call) => {
      // Right after the folder check of the next pass, the dentist bins the folder.
      if (!done && call.method === 'GET' && /fields=/.test(call.url) && drive.log.length > 0) {
        done = true;
        bin(drive.live('root')[0]!);
      }
    };
    await pass(e, 60_000);
    drive.hook = null;
    expectEverythingLive();
  });

  it('"App data" binned: the library and the deletion notes are sent again at the next look', async () => {
    await seed();
    const e = startEngine();
    await pass(e);
    expect(drive.live('library')).toHaveLength(1);
    bin(drive.live('appdatadir')[0]!);
    expect(drive.live('library')).toHaveLength(0);
    for (let i = 0; i < 2 && drive.live('library').length === 0; i++) await pass(e);
    expectEverythingLive();
    expect(drive.pathOf(drive.live('library')[0]!.id)).toBe('CaseCapture/App data (do not edit)/library.json');
  });

  it('a specialty folder binned (with the patient folders in it): the cases are found missing, confirmed, and sent again; a new device restores all', async () => {
    await seed();
    const e = startEngine();
    await pass(e);
    bin(drive.live('specialtydir').find((f) => f.name === 'Orthodontics')!);
    expect(liveCaseFolders()).toEqual(['CaseCapture/Endodontics/Sara Hassan']);
    for (let i = 0; i < 2 && liveCaseFolders().length < 2; i++) await pass(e);
    expectEverythingLive();
    await newDeviceRestores();
  });

  it('a patient folder binned for a case nobody edited since: live again after at most two looks; a new device restores all', async () => {
    await seed();
    const e = startEngine();
    await pass(e);
    bin(drive.live('casedir').find((f) => f.appProperties.caseId === 'c2')!);
    expect(liveCaseFolders()).toEqual(['CaseCapture/Orthodontics/Ahmed Ali']);
    let looks = 0;
    while (liveCaseFolders().length < 2 && looks < 2) {
      await pass(e);
      looks++;
    }
    expectEverythingLive();
    expect(looks).toBeLessThanOrEqual(2);
    await newDeviceRestores();
  });

  it('the same after a restart of the app (nothing remembered): at most two looks, then everything is live and restorable', async () => {
    await seed();
    await pass(startEngine());
    bin(drive.live('casedir').find((f) => f.appProperties.caseId === 'c1')!);
    const e = startEngine(provider());
    let looks = 0;
    while (liveCaseFolders().length < 2 && looks < 3) {
      await pass(e);
      looks++;
    }
    expectEverythingLive();
    expect(looks).toBeLessThanOrEqual(2);
    await newDeviceRestores();
  });

  it('a hiccup in the listing never makes a case look gone: a case that is only late in the search is left alone', async () => {
    await seed();
    const p = provider();
    const e = startEngine(p);
    await pass(e);
    drive.searchLag = 1_000_000; // the index is far behind
    const creates = drive.creates().length;
    await pass(e);
    await pass(e);
    drive.searchLag = 0;
    expect(drive.creates().length).toBe(creates); // nothing was made again
    expect(drive.live('photo')).toHaveLength(4);
  });
});

describe('R1: what the requests cost', () => {
  it('a normal pass of two new cases, a pass with nothing to do, and a look at a Drive in the new layout', async () => {
    await seed();
    const e = startEngine();
    const normal = await pass(e);
    const none = await pass(e, 60_000);
    const look = await pass(e);
    // The no-change pass is ONE request: the check of the CaseCapture folder. A look adds the listings of the layout scan.
    expect(none).toBe(1);
    expect(look).toBeLessThanOrEqual(25);
    process.stderr.write(`requests: first pass ${normal}, no-change pass ${none}, tidy look ${look}
`);
  });
});

describe('R2: a search that is late never makes the app send a picture again', () => {
  it('with a very slow search: exactly one upload per picture and per thumbnail, across passes with edits and looks; no loop', async () => {
    drive.searchLag = 1_000_000;
    drive.timeResolution = 3;
    await seed();
    const e = startEngine();
    await pass(e, 60_000);
    for (let i = 0; i < 4; i++) {
      await db.cases.update('c1', { updatedAt: 7000 + i, notes: `edit ${i}` } as never);
      await pass(e, i % 2 ? HALF_HOUR : 60_000);
    }
    expect(drive.byProp('photo')).toHaveLength(4);
    expect(drive.byProp('thumb')).toHaveLength(4);
    // Every picture file was uploaded exactly once: one file each, written once (a second upload would be a second copy or a new revision).
    for (const f of [...drive.byProp('photo'), ...drive.byProp('thumb')]) expect(f.revisions, f.name).toBe(1);
    // The index catches up: nothing changes, nothing was sent twice.
    drive.searchLag = 0;
    await pass(e);
    expectEverythingLive();
    for (const f of [...drive.byProp('photo'), ...drive.byProp('thumb')]) expect(f.revisions, f.name).toBe(1);
  });

  it('a picture that is really gone (deleted by hand) is sent again, but only a few times an hour', async () => {
    await seed();
    const e = startEngine();
    await pass(e, 60_000);
    let sends = 0;
    for (let i = 0; i < 8; i++) {
      // The dentist deletes it for good every time (it never stays).
      for (const f of drive.byProp('photo').filter((x) => x.appProperties.photoId === 'c1-p1')) drive.items.delete(f.id);
      await db.cases.update('c1', { updatedAt: 8000 + i } as never);
      await pass(e, 20_000);
      sends += drive.byProp('photo').filter((f) => f.appProperties.photoId === 'c1-p1').length;
    }
    // 8 passes within a few minutes: the cap lets only a few re-sends through (the first send was before the loop).
    expect(sends).toBeGreaterThanOrEqual(1); // it was sent again (it is gone and the case is edited)
    expect(sends).toBeLessThanOrEqual(3);
  });
});

describe('R1: an export never hides that the CaseCapture folder was deleted', () => {
  const exportC1 = (p: GoogleDriveProvider) =>
    p.saveExport({ caseId: 'c1', format: 'pdf', display: { folderName: 'Ahmed Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics' }, fileName: 'Ahmed Ali.pdf', blob: new Blob(['pdf']), mime: 'application/pdf' });

  it('the folder is binned while the app runs: the export makes it again, and the next pass is told it is new and sends everything again', async () => {
    await seed();
    const p = provider();
    const e = startEngine(p);
    await pass(e);
    bin(drive.live('root')[0]!);
    await exportC1(p);
    expect(drive.live('export')).toHaveLength(1);
    expect(drive.live('photo')).toHaveLength(0); // the new folder holds only the export so far
    await pass(e, 60_000);
    expectEverythingLive();
    expect(drive.live('export')).toHaveLength(1);
    expect(drive.pathOf(drive.live('export')[0]!.id)).toBe('CaseCapture/Orthodontics/Ahmed Ali/Ahmed Ali.pdf');
    await newDeviceRestores();
  });

  it('the folder was binned between sessions and an export is the first thing to happen: the backup still finds out and sends everything again', async () => {
    await seed();
    await pass(startEngine());
    bin(drive.live('root')[0]!);
    const p = provider(); // a new session: nothing is remembered
    await exportC1(p);
    expect(drive.live('photo')).toHaveLength(0);
    await pass(startEngine(p), 60_000);
    expectEverythingLive();
    await newDeviceRestores();
  });
});
