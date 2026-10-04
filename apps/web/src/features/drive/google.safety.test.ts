// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { Cancelled, type CaseDisplay, type TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { FOLDER_MIME } from './driveCore';
import { HttpDrive, seedOldDrive, oldCaseJson } from './driveHttpFake';
import { caseFolderBase, nameTag, photoFileNames, specialtyTag, tidyName } from './names';
import { scanLayout } from './layout';

/**
 * What the review found, one test at a time, each run against BOTH behaviours of Drive for something created inside a folder that is
 * in the bin: it succeeds (the new file is in the bin too: most likely the real API) or it is refused with 404. The provider must be
 * right either way.
 */

let drive: HttpDrive;
let clock = 7_000_000;
const SP: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics' };
const display = (name = 'Ali', specialty = 'ortho', photos: Record<string, string> = {}): CaseDisplay => ({ folderName: name, specialtyId: specialty, specialtyName: SP[specialty] ?? specialty, photoNames: photos });
const blob = (s = 'x') => new Blob([s]);
const displayFrom = (raw: unknown): CaseDisplay | null => {
  const r = raw as { case?: { id: string; specialty: string; patient: { name: string }; updatedAt?: number }; photos?: { id: string; name: string; category: string; order: number; createdAt: number }[] };
  if (!r?.case) return null;
  return { folderName: caseFolderBase(r.case), specialtyId: r.case.specialty, specialtyName: SP[r.case.specialty] ?? r.case.specialty, photoNames: Object.fromEntries(photoFileNames(r.photos ?? [], { extraoral: 'Extraoral', intraoral: 'Intraoral' })), updatedAt: r.case.updatedAt };
};
const deps = (over: Partial<TidyDeps> = {}): TidyDeps => ({ limit: 100, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: displayFrom, ...over });
const folder = (name: string, parents: string[], props: Record<string, string>) => drive.add({ name, mimeType: FOLDER_MIME, parents, appProperties: props }, Buffer.alloc(0));
const file = (name: string, parents: string[], props: Record<string, string>, content = name) => drive.add({ name, parents, appProperties: props }, Buffer.from(content));

for (const mode of ['accept', 'notfound'] as const) {
  describe(`when a create inside a folder in the bin ${mode === 'accept' ? 'SUCCEEDS (the file is in the bin)' : 'is refused (404)'}`, () => {
    let cache: MemoryIdCache;
    const make = (over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
      new GoogleDriveProvider({ getToken: async () => 'tok', cache: over.cache ?? new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock, retireMs: 1000, ...over });
    beforeEach(() => {
      drive = new HttpDrive();
      drive.createUnderTrashed = mode;
      clock = 7_000_000;
      cache = new MemoryIdCache();
    });
    const tidyTimes = async (p: GoogleDriveProvider, n = 4) => {
      for (let i = 0; i < n; i++) {
        await p.tidy!(deps());
        clock += 2000;
      }
    };

    it('(a) a device that remembers a Photos twin which another device merged away files its next picture in the real Photos folder (new session) - and a same-session one is merged over on the next look', async () => {
      drive.searchLag = 1000;
      const a = make({ cache });
      await a.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A', p2: '02 B' }));
      await a.putPhoto('c1', 'p1', 'full', blob('1'), 'image/jpeg', undefined, { name: '01 A' });
      const aPhotos = drive.live('photosdir')[0]!;
      // Another device, which cannot see A's folders yet, makes its own (older? no: newer) and the case folder it files into is the same one.
      const dir = drive.live('casedir')[0]!;
      const older = folder('Photos', [dir.id], { cc: 'photosdir', caseId: 'c1' });
      older.created = aPhotos.created - 0.5; // Drive says it was made first
      drive.searchLag = 0;
      drive.requests += 5000; // the search index has caught up
      // A third device tidies: the older folder is the keeper, A's is retired (renamed, retagged), not binned.
      await tidyTimes(make());
      expect(drive.items.get(aPhotos.id)!.appProperties.cc).toBe('retired');
      expect(drive.trashedNow(drive.items.get(aPhotos.id)!)).toBe(false);
      expect(drive.items.get(aPhotos.id)!.name).toBe('Photos (duplicate - you can delete it)');
      // Same session: A still believes its folder is fine and files the next picture into it...
      const second = await a.putPhoto('c1', 'p2', 'full', blob('2'), 'image/jpeg', undefined, { name: '02 B' });
      expect(drive.items.get(second.fileId)!.trashed).toBe(false);
      // ... the next look moves it to the real folder, and it is still there for a restore.
      await tidyTimes(make());
      expect(drive.items.get(second.fileId)!.parents).toEqual([older.id]);
      expect(drive.live('photo').map((f) => f.appProperties.photoId).sort()).toEqual(['p1', 'p2']);
      // A new session on the same remembered ids notices the retired folder and uses the real one.
      const third = await make({ cache }).putPhoto('c1', 'p3', 'full', blob('3'), 'image/jpeg', undefined, { name: '03 C' });
      expect(drive.items.get(third.fileId)!.parents).toEqual([older.id]);
    });

    it('(b) the old "cases" folder is never binned, so an old-version device that remembers it keeps working: what it writes is found and tidied', async () => {
      const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ali', photos: 1 }]);
      await tidyTimes(make());
      expect(old.cases.trashed).toBe(false);
      // The not-yet-updated device reuses its remembered "cases" folder for a new case.
      const dir = folder('c9', [old.cases.id], { cc: 'casedir', caseId: 'c9' });
      const cf = file('case.json', [dir.id], { cc: 'case', caseId: 'c9', updatedAt: '300', deleted: '0' }, oldCaseJson({ id: 'c9', patient: 'Nada', photos: 0, updatedAt: 300 }));
      expect(drive.trashedNow(cf)).toBe(false);
      expect((await scanLayout((make() as unknown as { core: never }).core)).pending).toEqual(['c9']);
      await tidyTimes(make());
      expect(drive.pathOf(dir.id)).toBe('CaseCapture/Orthodontics/Nada');
      expect(drive.trashedNow(cf)).toBe(false);
    });

    it('(c) an export replaced while its folder goes to the bin is not left in the bin: a fresh file is made in the patient folder', async () => {
      const p = make();
      await p.prepareCase('c1', display('Ali'));
      const home = drive.live('casedir')[0]!;
      const stray = folder('stray', [home.id], {});
      const e = file('Ali.pdf', [stray.id], { cc: 'export', caseId: 'c1', format: 'pdf', nm: nameTag('Ali') });
      drive.hook = (_n, call) => {
        if (call.method === 'PATCH' && call.url.includes('/upload/')) {
          stray.trashed = true; // another device bins the folder right before our update lands
          drive.hook = null;
        }
      };
      const res = await p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: blob('new'), mime: 'application/pdf', replaceFileId: e.id });
      expect(drive.trashedNow(drive.items.get(res.fileId)!)).toBe(false);
      expect(drive.items.get(res.fileId)!.parents).toEqual([home.id]);
    });

    it('(C) a patient folder deleted by hand is rebuilt and reported as recreated, so the engine sends the pictures again; a normal repeat is not', async () => {
      const p = make({ cache });
      const d = display('Ali', 'ortho', { p1: '01 A' });
      const first = await p.prepareCase('c1', d);
      expect(first.recreated).toBe(false); // a brand-new case
      await p.putPhoto('c1', 'p1', 'full', blob('1'), 'image/jpeg', undefined, { name: '01 A' });
      expect((await p.prepareCase('c1', d, { folderId: first.folderId, hadPictures: true })).recreated).toBe(false);
      drive.items.get(first.folderId)!.trashed = true; // deleted by hand: everything in it is in the bin
      const again = await make({ cache }).prepareCase('c1', d, { folderId: first.folderId, hadPictures: true });
      expect(again.recreated).toBe(true);
      expect(again.folderId).not.toBe(first.folderId);
    });

    it('(C) only the Photos folder deleted by hand: reported as recreated too (the pictures in it are gone)', async () => {
      const p = make({ cache });
      const d = display('Ali', 'ortho', { p1: '01 A' });
      const first = await p.prepareCase('c1', d);
      await p.putPhoto('c1', 'p1', 'full', blob('1'), 'image/jpeg', undefined, { name: '01 A' });
      drive.live('photosdir')[0]!.trashed = true;
      const again = await make({ cache }).prepareCase('c1', d, { folderId: first.folderId, hadPictures: true });
      expect(again.recreated).toBe(true);
      expect(drive.live('photosdir')).toHaveLength(1);
    });

    it('(D) with a lagging search, two devices that each made a root, specialty and App data folder are merged by the periodic look (oldest by Drive\'s time, tie by id); nothing is lost', async () => {
      drive.searchLag = 1000;
      drive.timeResolution = 1000; // every creation looks simultaneous
      const a = make();
      const b = make();
      await a.putCase('c1', '{"a":1}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
      await b.putCase('c2', '{"b":1}', { updatedAt: 1 }, undefined, display('Mona', 'ortho', { p2: '01 B' }));
      await a.putLibrary('{"lib":"a"}');
      await b.putLibrary('{"lib":"b"}');
      drive.searchLag = 0;
      drive.requests += 5000; // the search index has caught up
      expect(drive.live('root').length).toBe(2);
      expect(drive.live('specialtydir').length).toBe(2);
      const before = drive.contents();
      await tidyTimes(make(), 6);
      expect(drive.live('root')).toHaveLength(1);
      expect(drive.live('specialtydir')).toHaveLength(1);
      expect(drive.live('appdatadir')).toHaveLength(1);
      expect(drive.live('casedir').map((f) => drive.pathOf(f.id)).sort()).toEqual(['CaseCapture/Orthodontics/Ali', 'CaseCapture/Orthodontics/Mona']);
      // The same keeper whichever device looks: the smaller id among equal times.
      const keepers = ['root', 'specialtydir'].map((cc) => drive.live(cc)[0]!.id);
      const ids = (cc: string) => drive.byProp(cc).map((f) => f.id).sort();
      expect(keepers[0]).toBe(ids('root')[0]);
      expect(keepers[1]).toBe(ids('specialtydir')[0] ?? keepers[1]);
      // No file lost: the two libraries are both still there (the newer is the real one, the older kept as a copy).
      expect([...drive.contents().entries()].filter(([k]) => before.has(k)).length).toBe(before.size);
      expect(drive.live('library')).toHaveLength(1);
      expect(drive.byProp('superseded')).toHaveLength(1);
    });

    it('(D) two case files for one case: the newer (by its updatedAt tag) stays the real one, the older is kept as "(older copy)" and no longer found by tags; a stale thumbnail twin loses to the newer one', async () => {
      const p = make();
      const d = display('Ali', 'ortho', { p1: '01 A' });
      await p.putCase('c1', '{"v":"new"}', { updatedAt: 200 }, undefined, d);
      await p.putPhoto('c1', 'p1', 'thumb', blob('t-old'), 'image/jpeg');
      const backup = drive.live('backupdir')[0]!;
      const twin = file('case.json', [backup.id], { cc: 'case', caseId: 'c1', updatedAt: '100', deleted: '0' }, '{"v":"old"}');
      const twinThumb = file('p1.jpg', [drive.live('thumbsdir')[0]!.id], { cc: 'thumb', caseId: 'c1', photoId: 'p1' }, 't-newer');
      twinThumb.modified += 1000;
      await tidyTimes(p);
      expect(drive.live('case').map((f) => f.content.toString())).toEqual(['{"v":"new"}']);
      expect(drive.items.get(twin.id)!.name).toMatch(/^case \(older copy \d{4}-\d{2}-\d{2} \d{2}-\d{2}\)\.json$/);
    expect(drive.items.get(twin.id)!.appProperties.cc).toBe('superseded');
      expect(drive.items.get(twin.id)!.content.toString()).toBe('{"v":"old"}'); // never deleted, never rewritten
      // A new device reads the newest thumbnail.
      const got = await make().getPhoto('c1', 'p1', 'thumb');
      expect(await got!.text()).toBe('t-newer');
    });

    it('(D) the same picture uploaded twice (two devices at once): the newer file keeps the name and the other becomes an older copy', async () => {
      const p = make();
      await p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
      await p.putPhoto('c1', 'p1', 'full', blob('one'), 'image/jpeg', undefined, { name: '01 A' });
      const second = file('p1.jpg', [drive.live('photosdir')[0]!.id], { cc: 'photo', caseId: 'c1', photoId: 'p1' }, 'two');
      await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
      expect(drive.live('photo')).toHaveLength(1);
      expect(drive.live('photo')[0]!.id).toBe(second.id);
      expect(drive.live('photo')[0]!.name).toBe('01 A.jpg');
      expect(drive.byProp('superseded')).toHaveLength(1);
    });

    it('(H) a deleted case: EVERY copy of the case file becomes the note (a second copy that held the patient\'s data too), and a half-cleaned one is looked at again', async () => {
      const p = make();
      await p.putCase('c1', '{"patient":{"name":"Secret"}}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', {}));
      const backup = drive.live('backupdir')[0]!;
      const dup = file('case.json', [backup.id], { cc: 'case', caseId: 'c1', updatedAt: '1', deleted: '0' }, '{"patient":{"name":"Secret 2"}}');
      await p.markDeleted('c1', 900);
      for (const f of drive.live('case')) {
        expect(f.content.toString()).not.toContain('Secret');
        expect(f.appProperties.deleted).toBe('1');
      }
      expect(drive.items.get(dup.id)!.content.toString()).toContain('deleted');
      expect(drive.items.get(dup.id)!.appProperties.cc).toBe('superseded'); // kept as an older copy of the note
      // A deletion that was cut short (the backup folder is still there, a copy still has data) is picked up by the periodic look.
      const retired = drive.byProp('retired')[0]!;
      retired.appProperties = { cc: 'backupdir', caseId: 'c1' };
      dup.content = Buffer.from('{"patient":"data again"}');
      dup.appProperties = { cc: 'case', caseId: 'c1', updatedAt: '1', deleted: '0' }; // a copy that was written again by a device that had not heard
      await tidyTimes(make());
      expect(dup.content.toString()).not.toContain('data again');
      expect(drive.live('backupdir').length + drive.byProp('retired').filter((f) => f.appProperties.was === 'backupdir').length).toBeGreaterThan(0);
      expect(drive.live('backupdir')).toHaveLength(0);
    });
  });
}

describe('names', () => {
  beforeEach(() => {
    drive = new HttpDrive();
  });
  const make = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined });

  it('a change of letter case only ("ali" -> "Ali") is a rename', async () => {
    const p = make();
    const { folderId } = await p.prepareCase('c1', display('ali'));
    await p.prepareCase('c1', display('Ali'));
    expect(drive.items.get(folderId)!.name).toBe('Ali');
  });

  it('a name is cut in characters, never in the middle of an emoji or a surrogate pair; a long specialty id is measured in bytes', () => {
    const name = tidyName('😀'.repeat(100), 80);
    expect([...name]).toHaveLength(80);
    expect(name).not.toMatch(/[\uD800-\uDBFF]$/);
    const arabic = 'ت'.repeat(60); // 120 bytes
    const tag = specialtyTag(arabic);
    expect(new TextEncoder().encode(tag).length + 'specialty'.length).toBeLessThanOrEqual(124);
    expect(specialtyTag('ortho')).toBe('ortho');
  });

  it('a hand-renamed export keeps its name when it is replaced and when the patient is renamed only if its name tag says it was ours; an older app version\'s "<Name>_CaseCapture.pdf" is renamed', async () => {
    const p = make();
    await p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: blob('1'), mime: 'application/pdf' });
    const e = drive.live('export')[0]!;
    e.name = 'Ali - signed copy.pdf'; // the dentist
    await p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: blob('2'), mime: 'application/pdf' });
    expect(drive.items.get(e.id)!.name).toBe('Ali - signed copy.pdf');
    expect(drive.items.get(e.id)!.content.toString()).toBe('2');
    // The patient is renamed: the file follows (the name last applied is the old patient's), tagged anew.
    await p.prepareCase('c1', display('Ali Hassan'));
    expect(drive.items.get(e.id)!.name).toBe('Ali Hassan.pdf');
    // A file with no tag whose name is the old machine pattern is renamed; a hand-named one without a tag is only tagged.
    const legacy = file('Ali_CaseCapture.pptx', [drive.live('casedir')[0]!.id], { cc: 'export', caseId: 'c1', format: 'pptx' });
    const handNamed = file('my slides.html', [drive.live('casedir')[0]!.id], { cc: 'export', caseId: 'c1', format: 'html' });
    await p.prepareCase('c1', display('Ali Hassan Mahmoud'));
    expect(drive.items.get(legacy.id)!.name).toBe('Ali Hassan Mahmoud.pptx');
    expect(drive.items.get(handNamed.id)!.name).toBe('my slides.html');
  });

  it('a picture re-uploaded keeps the name a dentist gave it (the name is only written when the file is made, or by the rename that respects theirs)', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
    const r = await p.putPhoto('c1', 'p1', 'full', blob('1'), 'image/jpeg', undefined, { name: '01 A' });
    drive.items.get(r.fileId)!.name = 'before braces.jpg';
    await p.putPhoto('c1', 'p1', 'full', blob('2'), 'image/jpeg', undefined, { name: '01 A' });
    expect(drive.items.get(r.fileId)!.name).toBe('before braces.jpg');
    expect(drive.items.get(r.fileId)!.content.toString()).toBe('2');
  });

  it('thumbs/ or originals/ an older app version made directly inside a patient folder are noticed by the look and moved under App backup', async () => {
    const p = make();
    await p.putCase('c1', '{}', { updatedAt: 1 }, undefined, display('Ali', 'ortho', { p1: '01 A' }));
    const home = drive.live('casedir')[0]!;
    const stray = folder('thumbs', [home.id], { cc: 'thumbsdir', caseId: 'c1' });
    await p.tidy!(deps());
    expect(drive.items.get(stray.id)!.parents).toEqual([drive.live('backupdir')[0]!.id]);
  });

  it('a search page that comes back empty with a token is followed (a first page is not always the one with the answer)', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali'));
    const real = drive.fetch;
    let first = true;
    drive.fetch = async (u, i) => {
      const url = String(u);
      if (first && url.includes('/files?') && url.includes('pageSize=10') && decodeURIComponent(url).includes("value='casedir'")) {
        first = false;
        return new Response(JSON.stringify({ files: [], nextPageToken: '0' }), { status: 200 });
      }
      return real(u, i);
    };
    const found = await make().prepareCase('c1', display('Ali'));
    expect(found.folderId).toBe(drive.live('casedir')[0]!.id);
    expect(drive.live('casedir')).toHaveLength(1);
  });
});

describe('one shared piece of work, many callers (cancel signals and retry rules)', () => {
  beforeEach(() => {
    drive = new HttpDrive();
    drive.latency = 2;
  });

  it('cancelling a "save to Drive" does not fail the backup that shares its folder work, and the cancelled save itself rejects with Cancelled', async () => {
    const p = new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined });
    const stop = new AbortController();
    const saving = p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: blob('1'), mime: 'application/pdf', signal: stop.signal });
    const backup = p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
    setTimeout(() => stop.abort(), 3);
    await expect(saving).rejects.toBeInstanceOf(Cancelled);
    await expect(backup).resolves.toMatchObject({ recreated: false });
    expect(drive.live('casedir')).toHaveLength(1);
  });

  it('the provider\'s own signal (the engine stopping) cancels everyone waiting on the shared work', async () => {
    const engine = new AbortController();
    const p = new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, signal: engine.signal });
    const backup = p.prepareCase('c1', display('Ali'));
    setTimeout(() => engine.abort(), 3);
    await expect(backup).rejects.toBeInstanceOf(Cancelled);
  });

  it('an export that joins a backup\'s folder work is retried on a 429 (one retry rule for everyone), and the backup gets its folder too', async () => {
    let limited = 1;
    drive.failures.push({ when: (c) => c.method === 'POST' && !c.url.includes('/upload/') && limited-- > 0, make: () => new Response('{}', { status: 429 }), times: 5 });
    const waits: number[] = [];
    const p = new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async (ms) => void waits.push(ms) });
    const backup = p.prepareCase('c1', display('Ali'));
    const saving = p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: blob('1'), mime: 'application/pdf' });
    const [b, s] = await Promise.all([backup, saving]);
    expect(b.folderId).toBe(s.folderId);
    expect(waits.length).toBeGreaterThan(0);
    expect(drive.live('casedir')).toHaveLength(1);
  });
});

describe('naming from incomplete knowledge', () => {
  beforeEach(() => {
    drive = new HttpDrive();
  });
  const make = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined });

  it('a case whose specialty this device does not know yet waits (nothing is made, the root is not marked finished); once it is known the folder gets the real name', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ali', specialty: 'my-own-specialty', photos: 1 }]);
    let known = false;
    const d = deps({
      fromBackup: (raw) => {
        const base = displayFrom(raw)!;
        return { ...base, specialtyName: known ? 'My Own Specialty' : 'General', provisional: !known };
      },
    });
    const p = make();
    const first = await p.tidy!(d);
    expect(first).toMatchObject({ finished: false, handled: 0 });
    expect(drive.live('specialtydir')).toHaveLength(0);
    expect(drive.live('root')[0]!.appProperties.layout).toBeUndefined();
    known = true;
    const second = await p.tidy!(d);
    expect(second).toMatchObject({ finished: true, handled: 1 });
    expect(drive.live('specialtydir').map((f) => f.name)).toEqual(['My Own Specialty']);
  });

  it('a specialty folder that was named from a stand-in is renamed once the real name is known (and only then: later changes of language never rename it)', async () => {
    const p = make();
    await p.prepareCase('c1', { ...display('Ali', 'custom'), specialtyName: 'General', provisional: true });
    expect(drive.live('specialtydir')[0]).toMatchObject({ name: 'General', appProperties: { src: 'fallback' } });
    await p.prepareCase('c2', { ...display('Mona', 'custom'), specialtyName: 'My Own Specialty' });
    expect(drive.live('specialtydir')).toHaveLength(1);
    expect(drive.live('specialtydir')[0]!.name).toBe('My Own Specialty');
    expect(drive.live('specialtydir')[0]!.appProperties.src).toBeUndefined();
    await p.prepareCase('c3', { ...display('Nada', 'custom'), specialtyName: 'اسم آخر' });
    expect(drive.live('specialtydir')[0]!.name).toBe('My Own Specialty');
  });

  it('a case on the device whose copy is OLDER than the case file in Drive is named from the Drive copy; a newer device copy wins', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Name In Drive', photos: 1, updatedAt: 500 }]);
    const p = make();
    await p.tidy!(deps({ local: async () => ({ folderName: 'Old Device Name', specialtyId: 'ortho', specialtyName: 'Orthodontics', photoNames: {}, updatedAt: 100 }) }));
    expect(drive.live('casedir')[0]!.name).toBe('Name In Drive');

    drive = new HttpDrive();
    seedOldDrive(drive, [{ id: 'c1', patient: 'Name In Drive', photos: 1, updatedAt: 500 }]);
    await make().tidy!(deps({ local: async () => ({ folderName: 'Newer Device Name', specialtyId: 'ortho', specialtyName: 'Orthodontics', photoNames: {}, updatedAt: 900 }) }));
    expect(drive.live('casedir')[0]!.name).toBe('Newer Device Name');
  });
});
