// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay, TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { ALIVE_MS, FOLDER_MIME, type DriveCore } from './driveCore';
import { HttpDrive, seedOldDrive, oldCaseJson, type Item } from './driveHttpFake';
import { caseFolderBase, photoFileNames } from './names';

/**
 * The second review's findings (N1 - N9), one at a time. Everything that depends on what Drive does with a create inside a binned
 * folder runs against BOTH answers (it succeeds and the file is in the bin / it is refused with 404).
 */

let drive: HttpDrive;
let clock = 9_000_000;
const SP: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics' };
const NAMES = { p1: '01 A', p2: '02 B' };
const display = (name = 'Ali', specialty = 'ortho', photos: Record<string, string> = NAMES): CaseDisplay => ({ folderName: name, specialtyId: specialty, specialtyName: SP[specialty] ?? specialty, photoNames: photos });
const blob = (s = 'x') => new Blob([s]);
const file = (name: string, parents: string[], props: Record<string, string>, content = name) => drive.add({ name, parents, appProperties: props }, Buffer.from(content));
const folder = (name: string, parents: string[], props: Record<string, string>) => drive.add({ name, mimeType: FOLDER_MIME, parents, appProperties: props }, Buffer.alloc(0));
const displayFrom = (raw: unknown): CaseDisplay | null => {
  const r = raw as { case?: { id: string; specialty: string; patient: { name: string }; updatedAt?: number }; photos?: { id: string; name: string; category: string; order: number; createdAt: number }[] };
  if (!r?.case) return null;
  return { folderName: caseFolderBase(r.case), specialtyId: r.case.specialty, specialtyName: SP[r.case.specialty] ?? r.case.specialty, photoNames: Object.fromEntries(photoFileNames(r.photos ?? [], { extraoral: 'Extraoral', intraoral: 'Intraoral' })), updatedAt: r.case.updatedAt };
};
const deps = (over: Partial<TidyDeps> = {}): TidyDeps => ({ limit: 100, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: displayFrom, ...over });

beforeEach(() => {
  drive = new HttpDrive();
  clock = 9_000_000;
});

const make = (cache = new MemoryIdCache(), over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok', cache, fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock, retireMs: 1000, ...over });

/** What the engine does for one case, sending every picture (as it does when told the folders were recreated). Returns whether the provider flagged trouble. */
async function sendAll(p: GoogleDriveProvider, d = display(), stamp = 100, hadPictures = true) {
  const prep = await p.prepareCase('c1', d, { hadPictures });
  for (const id of ['p1', 'p2']) {
    await p.putPhoto('c1', id, 'thumb', blob(`t-${id}`), 'image/jpeg', undefined, { stamp });
    await p.putPhoto('c1', id, 'full', blob(`f-${id}`), 'image/jpeg', undefined, { stamp, name: NAMES[id as 'p1'] });
  }
  const res = await p.putCase('c1', '{"v":1}', { updatedAt: stamp }, { expectPhotos: ['p1', 'p2'].map((id) => ({ id, fileId: drive.live('photo').find((f) => f.appProperties.photoId === id)?.id ?? null })) }, d);
  return { flagged: prep.recreated || res.recreated === true, missing: res.missing ?? [] };
}
const expectAllLive = () => {
  for (const cc of ['photo', 'thumb', 'case']) {
    const files = drive.live(cc).filter((f) => f.appProperties.caseId === 'c1');
    expect(files.length, cc).toBe(cc === 'case' ? 1 : 2);
    for (const f of files) expect(drive.trashedNow(f), `${f.name} in the bin`).toBe(false);
  }
  // Every live file sits inside live folders of the one live patient folder.
  expect(drive.live('casedir').filter((f) => f.appProperties.caseId === 'c1')).toHaveLength(1);
  const home = drive.live('casedir')[0]!;
  for (const f of drive.live('photo')) expect(drive.pathOf(f.id).startsWith(drive.pathOf(home.id) + '/Photos/')).toBe(true);
  for (const f of [...drive.live('thumb'), ...drive.live('case')]) expect(drive.pathOf(f.id).startsWith(drive.pathOf(home.id) + '/App backup (do not edit)/')).toBe(true);
};

for (const mode of ['accept', 'notfound'] as const) {
  describe(`N1: a folder binned while the app is open (create inside a binned folder ${mode === 'accept' ? 'succeeds' : 'is refused'})`, () => {
    beforeEach(() => {
      drive.createUnderTrashed = mode;
    });

    for (const target of ['casedir', 'photosdir', 'backupdir', 'thumbsdir'] as const) {
      for (const session of ['same session', 'new session'] as const) {
        for (const by of ['by hand', 'by another device'] as const) {
          it(`${target} binned ${by}, ${session}: everything sent again lands in live folders, and the provider says the case must not be stamped until it has`, async () => {
            const cache = new MemoryIdCache();
            let p = make(cache);
            expect((await sendAll(p, display(), 100, false)).flagged).toBe(false);
            const victim = drive.live(target).find((f) => f.appProperties.caseId === 'c1')!;
            victim.trashed = true; // the dentist (or another device) put it in the bin
            if (by === 'by another device') drive.items.get(victim.id)!.name += ' (gone)';
            if (session === 'new session') p = make(cache);
            else clock += 1000; // well inside the time a verified folder is trusted
            const first = await sendAll(p, display(), 200);
            // Whatever the first resend did, a folder had to be made again: the provider must have said so (or sent into live folders).
            if (!first.flagged) expectAllLive();
            else {
              const second = await sendAll(p, display(), 300);
              expect(second.flagged).toBe(false);
              expectAllLive();
            }
            expect(first.missing).toEqual([]);
          });
        }
      }
    }

    it('a remembered folder is checked again after a few minutes (a folder binned by another device is noticed even without any error)', async () => {
      const p = make();
      await sendAll(p);
      const photos = drive.live('photosdir')[0]!;
      photos.trashed = true;
      drive.log.length = 0;
      await p.putPhoto('c1', 'p9', 'full', blob(), 'image/jpeg', undefined, { name: '09 Z' });
      // Within the trust period the (binned) folder is used, the answer says "in the bin", and the folder is made again.
      expect(drive.live('photo').filter((f) => f.appProperties.photoId === 'p9')).toHaveLength(1);
      clock += ALIVE_MS + 1;
      photos.trashed = false;
      const again = await p.putPhoto('c1', 'p8', 'full', blob(), 'image/jpeg', undefined, { name: '08 Y' });
      expect(drive.trashedNow(drive.items.get(again.fileId)!)).toBe(false);
    });
  });
}

describe('N2: the tidy-up never deletes pictures another device is sending', () => {
  it('a look at EVERY request boundary of a device that kept a case after another deleted it (pictures first, case file last): nothing it sent is lost', async () => {
    const run = async (cut: number | null) => {
      drive = new HttpDrive();
      const a = make();
      const d = display();
      await a.putCase('c1', '{"patient":"x"}', { updatedAt: 100 }, undefined, d);
      await a.putPhoto('c1', 'p1', 'full', blob('old1'), 'image/jpeg', undefined, { name: '01 A', stamp: 50 });
      await a.deletePhoto('c1', 'p1');
      await a.markDeleted('c1', 900); // device A deleted the case for good
      drive.log.length = 0;
      const requestsBefore = drive.requests;
      const c = make();
      let looked = false;
      drive.hook = async (n) => {
        if (cut !== null && !looked && n === requestsBefore + cut) {
          looked = true;
          drive.hook = null;
          await c.tidy!(deps()); // a look by any device, in the middle of the upload
        }
      };
      const b = make();
      // Device B edited the case after the deletion and keeps it: pictures first, the case file last.
      await b.prepareCase('c1', d, { hadPictures: false });
      for (const id of ['p1', 'p2']) {
        await b.putPhoto('c1', id, 'thumb', blob(`t-${id}`), 'image/jpeg', undefined, { stamp: 1000 });
        await b.putPhoto('c1', id, 'full', blob(`f-${id}`), 'image/jpeg', undefined, { stamp: 1000, name: NAMES[id as 'p1'] });
      }
      await b.putCase('c1', '{"patient":"x","kept":true}', { updatedAt: 1000 }, undefined, d);
      drive.hook = null;
      return { requests: drive.requests - requestsBefore };
    };
    const reference = await run(null);
    expect(reference.requests).toBeGreaterThan(10);
    for (let k = 1; k <= reference.requests + 20; k++) {
      await run(k);
      const photos = drive.live('photo').filter((f) => f.appProperties.caseId === 'c1');
      expect(photos.map((f) => f.content.toString()).sort(), `after a look at request ${k}`).toEqual(['f-p1', 'f-p2']);
      expect(drive.live('thumb')).toHaveLength(2);
      expect(drive.log.filter((c) => c.method === 'DELETE'), `no look deletes anything (cut ${k})`).toHaveLength(0);
      const entries = [];
      for await (const e of make().listCases()) entries.push(e);
      expect(entries[0], `cut ${k}`).toMatchObject({ caseId: 'c1', deleted: false, updatedAt: 1000 });
    }
  });

  it('a deleted case in an old tree: the look moves the note and retires App backup but deletes nothing, pictures included', async () => {
    const old = seedOldDrive(drive, [{ id: 'c4', deleted: true, photos: 0 }]);
    const pic = file('c4-p1.jpg', [old.byCase.c4!.dir.id], { cc: 'photo', caseId: 'c4', photoId: 'c4-p1' }, 'picture');
    await make().tidy!(deps());
    expect(drive.items.has(pic.id)).toBe(true);
    expect(drive.log.filter((c) => c.method === 'DELETE')).toHaveLength(0);
  });
});

describe('N3 / N4: the real copy of a file', () => {
  it('N3: of two copies of a picture the one with the later content stamp is real, even when the other was renamed in Drive later (a rename bumps the modified time)', async () => {
    const p = make();
    await p.prepareCase('c1', display());
    await p.putPhoto('c1', 'p1', 'full', blob('old'), 'image/jpeg', undefined, { stamp: 100, name: '01 A' });
    const photosDir = drive.live('photosdir')[0]!;
    const older = drive.live('photo')[0]!;
    const newer = file('p1.jpg', [photosDir.id], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: '200' }, 'new');
    older.modified += 5000; // the dentist renamed the OLD file in Drive afterwards
    await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
    expect(drive.live('photo').map((f) => f.id)).toEqual([newer.id]);
    expect(drive.items.get(older.id)!.appProperties.cc).toBe('superseded');
    expect(drive.items.get(older.id)!.content.toString()).toBe('old'); // kept
    // A new device reads the newer picture.
    const got = await make().getPhoto('c1', 'p1', 'full');
    expect(await got!.text()).toBe('new');
  });

  it('N4: a device that remembers the file that lost is sent on to the real one, the loser stays an older copy, and the real file keeps its name', async () => {
    const cache = new MemoryIdCache();
    const a = make(cache);
    await a.prepareCase('c1', display());
    const first = await a.putPhoto('c1', 'p1', 'full', blob('v1'), 'image/jpeg', undefined, { stamp: 100, name: '01 A' });
    await a.putCase('c1', '{"v":1}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
    const loser = drive.items.get(first.fileId)!;
    const real = file('01 A.jpg', [drive.live('photosdir')[0]!.id], { cc: 'photo', caseId: 'c1', photoId: 'p1', st: '300', nm: loser.appProperties.nm! }, 'v3');
    await make().putCase('c1', '{"v":2}', { updatedAt: 2 }, undefined, display('Ali', 'ortho', { p1: '01 A' })); // another device settles it
    expect(drive.items.get(loser.id)!.appProperties.cc).toBe('superseded');
    // Device A still remembers the loser's id.
    const sent = await a.putPhoto('c1', 'p1', 'full', blob('v4'), 'image/jpeg', undefined, { stamp: 400, name: '01 A' });
    expect(sent.fileId).toBe(real.id);
    expect(drive.items.get(real.id)!.content.toString()).toBe('v4');
    expect(drive.items.get(real.id)!.name).toBe('01 A.jpg');
    expect(drive.items.get(loser.id)!.appProperties.cc).toBe('superseded');
    expect(drive.items.get(loser.id)!.name).toMatch(/\(older copy \d{4}-\d{2}-\d{2} \d{2}-\d{2}\)/);
    expect(await cache.get('photo:p1')).toBe(real.id);
    expect(drive.live('photo').filter((f) => f.appProperties.caseId === 'c1')).toHaveLength(1);
    // The same for the case file.
    const caseReal = drive.live('case')[0]!;
    const caseLoser = file('case.json', [caseReal.parents[0]!], { cc: 'superseded', was: 'case', caseId: 'c1', updatedAt: '1' }, 'stale');
    await cache.set('casefile:c1', caseLoser.id);
    const res = await make(cache).putCase('c1', '{"v":9}', { updatedAt: 9 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
    expect(res.fileId).toBe(caseReal.id);
    expect(drive.items.get(caseReal.id)!.name).toBe('case.json');
    expect(drive.items.get(caseLoser.id)!.appProperties.cc).toBe('superseded');
  });

  it('the names of two older copies of one file can be told apart (the time is in the name)', async () => {
    const p = make();
    await p.putCase('c1', '{}', { updatedAt: 5 }, undefined, display('Ali', 'ortho', {}));
    const backup = drive.live('backupdir')[0]!;
    const a = file('case.json', [backup.id], { cc: 'case', caseId: 'c1', updatedAt: '2', deleted: '0' });
    clock += 3 * 60_000;
    const b = file('case.json', [backup.id], { cc: 'case', caseId: 'c1', updatedAt: '3', deleted: '0' });
    await make(new MemoryIdCache(), { now: () => clock }).putCase('c1', '{}', { updatedAt: 6 }, undefined, display('Ali', 'ortho', {}));
    await make().tidy!(deps());
    const names = [a, b].map((x) => drive.items.get(x.id)!.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe('N5: one case that can never be named does not hold the Drive up', () => {
  it('after the library arrived, an unresolvable specialty is filed under "Other"; the library moves, the root is renamed and marked; no progress is shown for a straggler', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ali', specialty: 'deleted-template', photos: 1 }, { id: 'c2', patient: 'Mona', photos: 1 }]);
    const shown: unknown[] = [];
    const d = deps({ onProgress: (x) => void shown.push(x), fromBackup: (raw) => ({ ...displayFrom(raw)!, ...((raw as { case: { id: string } }).case.id === 'c1' ? { provisional: true, specialtyName: 'General' } : {}) }) });
    const p = make();
    const early = await p.tidy!({ ...d, libraryRestored: false });
    expect(early).toMatchObject({ finished: false, handled: 1 });
    expect(drive.live('library')[0]!.parents).toEqual([drive.live('appdatadir')[0]!.id]); // Drive-wide steps are not held up
    expect(drive.live('root')[0]!.name).toBe('CaseCapture');
    expect(drive.live('root')[0]!.appProperties.layout).toBeUndefined();
    expect(shown).toHaveLength(1); // only the case that was really tidied
    const late = await p.tidy!({ ...d, libraryRestored: true });
    expect(late).toMatchObject({ finished: true });
    expect(drive.pathOf(old.byCase.c1!.dir.id)).toBe('CaseCapture/Other/Ali');
    expect(drive.live('root')[0]!.appProperties.layout).toBe('2');
    // When the specialty becomes known the backup moves the case by itself.
    await p.prepareCase('c1', { ...display('Ali', 'endo'), specialtyId: 'deleted-template', specialtyName: 'Back Again' });
    expect(drive.pathOf(old.byCase.c1!.dir.id)).toBe('CaseCapture/Back Again/Ali');
  });
});

describe('N6: older copies do not survive a deletion for good', () => {
  it('an older copy of the case file becomes the note, an older copy of a picture is deleted with the picture, and nothing of the patient is left', async () => {
    const p = make();
    const d = display('Ali', 'ortho', { p1: '01 A' });
    await p.putCase('c1', '{"patient":{"name":"Secret"}}', { updatedAt: 1 }, undefined, d);
    await p.putPhoto('c1', 'p1', 'full', blob('pic'), 'image/jpeg', undefined, { stamp: 1, name: '01 A' });
    const backup = drive.live('backupdir')[0]!;
    file('case (older copy).json', [backup.id], { cc: 'superseded', was: 'case', caseId: 'c1', updatedAt: '0' }, '{"patient":{"name":"Secret old"}}');
    file('01 A (older copy).jpg', [drive.live('photosdir')[0]!.id], { cc: 'superseded', was: 'photo', caseId: 'c1', photoId: 'p1' }, 'old picture');
    await p.deletePhoto('c1', 'p1');
    await p.markDeleted('c1', 900);
    for (const f of drive.items.values()) if (f.mimeType !== FOLDER_MIME) expect(f.content.toString(), f.name).not.toMatch(/Secret|old picture|pic$/);
    expect(drive.byProp('superseded').filter((f) => f.appProperties.was === 'photo')).toHaveLength(0);
  });
});

describe('N8: the "(2)" given back', () => {
  const core = (p: GoogleDriveProvider) => (p as unknown as { core: DriveCore }).core;
  it('"Ali (2)" becomes "Ali" only when the name is ours and free; "Ali d" and "Ali (x)" are never touched', async () => {
    const p = make();
    const { folderId } = await p.prepareCase('c1', display('Ali', 'ortho', {}));
    const dir = drive.items.get(folderId)!;
    dir.name = 'Ali (2)';
    const item = { id: dir.id, name: dir.name, parents: dir.parents, appProperties: dir.appProperties };
    // The name Ali is taken by a real other folder: stays.
    const other = folder('Ali', dir.parents, { cc: 'casedir', caseId: 'c2' });
    expect((await core(p).dropSuffix(item)).name).toBe('Ali (2)');
    other.name = 'Ali (duplicate - being merged)';
    expect((await core(p).dropSuffix(item)).name).toBe('Ali');
    for (const odd of ['Ali d', 'Ali (x)', 'Ali (2) b']) {
      dir.name = odd;
      expect((await core(p).dropSuffix({ ...item, name: odd })).name).toBe(odd);
    }
    // Not ours (a hand name): left.
    dir.name = 'Bob (2)';
    expect((await core(p).dropSuffix({ ...item, name: 'Bob (2)' })).name).toBe('Bob (2)');
  });

  it('two devices that made the same patient folder at the same moment end with the plain name under a slow index', async () => {
    drive.searchLag = 1000;
    drive.timeResolution = 1000;
    await make().prepareCase('c1', display('Ali', 'ortho', {}));
    await make().prepareCase('c1', display('Ali', 'ortho', {}));
    drive.searchLag = 0;
    drive.requests += 5000;
    for (let i = 0; i < 4; i++) {
      await make().tidy!(deps());
      clock += 2000;
    }
    expect(drive.live('casedir')).toHaveLength(1);
    expect(drive.live('casedir')[0]!.name).toBe('Ali');
  });
});

describe('N9: smaller things', () => {
  it('a remembered root that is now a retired duplicate is not reported as the root', async () => {
    const cache = new MemoryIdCache();
    const p = make(cache);
    const { id } = await p.ensureRoot();
    drive.items.get(id)!.appProperties = { cc: 'retired', was: 'root' };
    const again = await make(cache).ensureRoot();
    expect(again.id).not.toBe(id);
  });

  it('a retired duplicate says "being merged" first, "you can delete it" only after it has been empty of anything the app made for a whole look interval, and is left alone after a few more looks; an internal one goes to the bin', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
    const dir = drive.live('casedir')[0]!;
    const twin = folder('Photos', [dir.id], { cc: 'photosdir', caseId: 'c1' });
    drive.add({ name: 'x', parents: [twin.id], appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p1' } }, Buffer.from('x'));
    drive.live('photosdir').forEach((f) => void f);
    await p.tidy!(deps());
    const retired = drive.byProp('retired').find((f) => f.appProperties.was === 'photosdir')!;
    expect(retired.name).toBe('Photos (duplicate - being merged)');
    await p.tidy!(deps()); // not old enough yet
    expect(retired.name).toBe('Photos (duplicate - being merged)');
    clock += 2000;
    await p.tidy!(deps());
    expect(retired.name).toBe('Photos (duplicate - you can delete it)');
    for (let i = 0; i < 6; i++) {
      clock += 2000;
      await p.tidy!(deps());
    }
    expect(retired.appProperties.cc).toBe('retireddone');
    expect(drive.trashedNow(retired)).toBe(false);
  });

  it('a picture whose file was deleted by hand is reported missing, so the engine sends it again; one still there is not', async () => {
    const p = make();
    await sendAll(p);
    const ids = Object.fromEntries(drive.live('photo').map((f) => [f.appProperties.photoId!, f.id]));
    drive.items.delete(ids.p2!);
    const res = await make(new MemoryIdCache()).putCase('c1', '{"v":2}', { updatedAt: 2 }, { expectPhotos: [{ id: 'p1', fileId: ids.p1! }, { id: 'p2', fileId: ids.p2! }] }, display());
    expect(res.missing).toEqual(['p2']);
    const none = await make(new MemoryIdCache()).putCase('c1', '{"v":3}', { updatedAt: 3 }, { expectPhotos: [{ id: 'p1', fileId: ids.p1! }] }, display());
    expect(none.missing).toEqual([]);
  });

  it('the picture a "stamp" tag is written on (thumbnail, full image and original), and a re-upload updates the stamp', async () => {
    const p = make();
    await p.prepareCase('c1', display());
    for (const part of ['thumb', 'full', 'orig'] as const) await p.putPhoto('c1', 'p1', part, blob(), 'image/jpeg', undefined, { stamp: 123 });
    for (const f of [...drive.live('photo'), ...drive.live('thumb'), ...drive.live('orig')] as Item[]) expect(f.appProperties.st).toBe('123');
    await p.putPhoto('c1', 'p1', 'full', blob('2'), 'image/jpeg', undefined, { stamp: 456 });
    expect(drive.live('photo')[0]!.appProperties.st).toBe('456');
  });
});

void oldCaseJson;
