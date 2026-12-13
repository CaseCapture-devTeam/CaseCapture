// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay, TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { FOLDER_MIME } from './driveCore';
import { HttpDrive, oldCaseJson, seedOldDrive, type OldCase } from './driveHttpFake';
import { caseFolderBase, photoFileNames } from './names';
import { scanLayout } from './layout';

/**
 * The one-time tidy-up of a Drive made by an older app version, against the request-level fake Drive: from today's tree to the
 * readable one, a few cases at a time, with duplicates, an old exports tree, cases that are not on the device, hand renames, a cut
 * at EVERY single request (the run is replayed to completion: nothing lost), and an older app version writing in again afterwards.
 */

let drive: HttpDrive;
const make = (over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, ...over });
beforeEach(() => {
  drive = new HttpDrive();
});

const SPECIALTIES: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics' };
const CATS = { extraoral: 'Extraoral (face)', intraoral: 'Intraoral' };

/** How the app names a case, from the case file (what the engine's `fromBackup` does with the real catalogue). */
const displayFrom = (raw: unknown): CaseDisplay | null => {
  const r = raw as { case?: { id: string; specialty: string; patient: { name: string }; updatedAt?: number }; photos?: { id: string; name: string; category: string; order: number; createdAt: number }[] };
  if (!r?.case) return null;
  return { folderName: caseFolderBase(r.case), specialtyId: r.case.specialty, specialtyName: SPECIALTIES[r.case.specialty] ?? r.case.specialty, photoNames: Object.fromEntries(photoFileNames(r.photos ?? [], CATS)), updatedAt: r.case.updatedAt };
};

const depsFor = (over: Partial<TidyDeps> & { onDevice?: OldCase[] } = {}): TidyDeps & { progress: { done: number; total: number }[] } => {
  const progress: { done: number; total: number }[] = [];
  const onDevice = new Map((over.onDevice ?? []).map((c) => [c.id, c]));
  return {
    limit: 100,
    check: () => undefined,
    onProgress: (p) => void progress.push(p),
    local: async (id) => {
      const c = onDevice.get(id);
      return c ? displayFrom(JSON.parse(oldCaseJson(c))) : null;
    },
    fromBackup: displayFrom,
    ...over,
    progress,
  };
};

const tidyAll = async (p: GoogleDriveProvider, deps: TidyDeps, rounds = 40) => {
  for (let i = 0; i < rounds; i++) {
    const r = await p.tidy!(deps);
    if (r.finished) return r;
  }
  throw new Error('the tidy-up did not finish');
};

const isFolder = (f: { mimeType?: string }) => f.mimeType === FOLDER_MIME;
const filesOf = (d: HttpDrive) => [...d.items.values()].filter((f) => !isFolder(f));
/** Nothing with content was lost: every file is still there, with the same content, and none is in the trash. */
const expectNoLoss = (before: Map<string, string>) => {
  expect(drive.contents()).toEqual(before);
  for (const f of filesOf(drive)) expect(drive.trashedNow(f), `${f.name} is in the trash`).toBe(false);
  expect(drive.log.filter((c) => c.method === 'DELETE')).toHaveLength(0);
};
const writes = () => drive.log.filter((c) => c.method !== 'GET');

const SIMPLE: OldCase[] = [
  { id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 2, originals: [2], exports: ['pptx'] },
  { id: 'c4', deleted: true },
];

describe('from today\'s tree to the readable one', () => {
  it('gives exactly the target layout: patient folders in specialty folders, Photos, App backup, exports beside, the note in App data > deleted, the library in App data, old folders gone', async () => {
    seedOldDrive(drive, SIMPLE);
    const before = drive.contents();
    const result = await tidyAll(make(), depsFor());
    expect(result).toMatchObject({ total: 2, done: 2, finished: true });
    const base = 'CaseCapture/Orthodontics/Ahmed Mohamed Ali';
    expect(drive.layout()).toEqual(
      [
        'CaseCapture/ [root]',
        'CaseCapture/App data (do not edit)/ [appdatadir]',
        'CaseCapture/App data (do not edit)/deleted/ [deleteddir]',
        'CaseCapture/App data (do not edit)/deleted/case.json [case]',
        'CaseCapture/App data (do not edit)/library.json [library]',
        'CaseCapture/Orthodontics/ [specialtydir]',
        `${base}/ [casedir]`,
        `${base}/Ahmed Mohamed Ali.pptx [export]`,
        `${base}/Photos/ [photosdir]`,
        `${base}/Photos/01 Extraoral (face).jpg [photo]`,
        `${base}/Photos/02 Intraoral.jpg [photo]`,
        `${base}/App backup (do not edit)/ [backupdir]`,
        `${base}/App backup (do not edit)/case.json [case]`,
        `${base}/App backup (do not edit)/originals/ [originalsdir]`,
        `${base}/App backup (do not edit)/originals/c1-p2.jpg [orig]`,
        `${base}/App backup (do not edit)/thumbs/ [thumbsdir]`,
        `${base}/App backup (do not edit)/thumbs/c1-p1.jpg [thumb]`,
        `${base}/App backup (do not edit)/thumbs/c1-p2.jpg [thumb]`,
        // Left in place on purpose (the app cannot see what the dentist keeps there; an older app version may still use them):
        'CaseCapture exports (old - you can delete it)/ [exportsroot]',
        'CaseCapture exports (old - you can delete it)/Ahmed Mohamed Ali - 12/ [oldexportdir]',
        'CaseCapture/cases/ [casesdir]',
        'CaseCapture/cases/c4/ [casedir]', // an old machine-named folder: left in place (never binned)
      ].sort(),
    );
    expectNoLoss(before);
    // The root is renamed and marked LAST.
    expect(drive.live('root')[0]).toMatchObject({ name: 'CaseCapture', appProperties: { cc: 'root', layout: '2' } });
    // NOTHING the dentist could browse was sent to the bin.
    for (const cc of ['casesdir', 'exportsroot', 'oldexportdir', 'casedir', 'photosdir', 'specialtydir']) expect(drive.byProp(cc).every((f) => !f.trashed), cc).toBe(true);
    expect(drive.byProp('exportdir')).toHaveLength(0); // retagged once its files were moved out
    // The patient folder carries what the backup needs to leave it alone from now on.
    expect(drive.live('casedir')[0]!.appProperties).toMatchObject({ cc: 'casedir', caseId: 'c1', sp: 'ortho', lay: '2' });
  });

  it('handles the known duplicates (two case folders, two Photos, two thumbs): merged into the OLDEST, the twins emptied and trashed, no picture lost', async () => {
    const cases: OldCase[] = [{ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 4, twins: ['casedir', 'photosdir', 'thumbsdir'], exports: ['pdf'] }];
    const old = seedOldDrive(drive, cases);
    const before = drive.contents();
    await tidyAll(make(), depsFor());
    for (const cc of ['casedir', 'photosdir', 'thumbsdir', 'backupdir', 'specialtydir']) expect(drive.live(cc), cc).toHaveLength(1);
    // The oldest of each kind is the one that stayed.
    expect(drive.live('casedir')[0]!.id).toBe(old.byCase.c1!.dir.id);
    expect(drive.live('photosdir')[0]!.id).toBe(old.byCase.c1!.photosDir!.id);
    expect(drive.live('photo')).toHaveLength(5); // 4 pictures + the extra one the twin folder held
    expect(drive.live('thumb')).toHaveLength(4);
    expectNoLoss(before);
    // Every twin that is left is an empty folder in the trash.
    for (const f of drive.items.values()) if (isFolder(f) && f.trashed) expect([...drive.items.values()].filter((x) => x.parents.includes(f.id) && !x.trashed)).toHaveLength(0);
    const names = drive.live('photo').map((f) => f.name).sort();
    expect(names).toEqual(['01 Extraoral (face).jpg', '02 Intraoral.jpg', '03 Extraoral (face) 2.jpg', '04 Intraoral 2.jpg', 'c1-extra.jpg']);
  });

  it('moves the old exports (with their tags) into the patient folder, renames "<Name>_CaseCapture.pdf" to "<Name>.pdf", and removes the old folders only when empty', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 1, exports: ['pptx', 'pdf', 'html'] }]);
    // Something of the dentist's own in the old patient folder: it is moved, never deleted.
    const oldDir = drive.live('exportdir')[0]!;
    drive.add({ name: 'consent form.jpg', parents: [oldDir.id] }, Buffer.from('scan'));
    // ... and a file in the old exports root that belongs to nothing of ours: it keeps that folder alive.
    drive.add({ name: 'my notes.txt', parents: [drive.live('exportsroot')[0]!.id] }, Buffer.from('notes'));
    const before = drive.contents();
    await tidyAll(make(), depsFor());
    const home = drive.live('casedir')[0]!.id;
    expect(drive.live('export').map((f) => f.name).sort()).toEqual(['Ahmed Mohamed Ali.html', 'Ahmed Mohamed Ali.pdf', 'Ahmed Mohamed Ali.pptx']);
    expect(drive.live('export').every((f) => f.parents[0] === home)).toBe(true);
    expect([...drive.items.values()].find((f) => f.name === 'consent form.jpg')!.parents).toEqual([home]);
    expect(drive.live('exportdir')).toHaveLength(0);
    expect(drive.live('exportsroot')).toHaveLength(1); // never removed: "my notes.txt" is in it (and the dentist may keep more the app cannot see)
    expectNoLoss(before);
  });

  it('an old export next to a new one of the same kind is kept as a copy, not put in its place', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 1, exports: ['pdf'] }]);
    // A newer PDF of the same case is already in the patient folder (saved by another device before the tidy-up reached this case).
    drive.add({ name: 'Ahmed Mohamed Ali.pdf', parents: [old.byCase.c1!.dir.id], appProperties: { cc: 'export', caseId: 'c1', format: 'pdf' } }, Buffer.from('new'));
    const before = drive.contents();
    await tidyAll(make(), depsFor());
    expect(drive.live('export')).toHaveLength(1);
    expect(drive.live('export')[0]!.content.toString()).toBe('new');
    expect(drive.live('exportcopy')).toHaveLength(1);
    expect(drive.live('exportcopy')[0]!.content.toString()).toBe('export-c1-pdf');
    expect(drive.live('exportcopy')[0]!.parents).toEqual(drive.live('export')[0]!.parents);
    expectNoLoss(before);
  });

  it('an export saved by the new app BEFORE the tidy-up reached the case replaces the old file (the latest of each kind) and is then moved with the rest', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 1, exports: ['pdf'] }]);
    await make().saveExport({ caseId: 'c1', format: 'pdf', display: displayFrom(JSON.parse(oldCaseJson({ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 1 })))!, fileName: 'Ahmed Mohamed Ali.pdf', blob: new Blob(['new']), mime: 'application/pdf' });
    expect(drive.live('export')).toHaveLength(1);
    await tidyAll(make(), depsFor());
    expect(drive.live('export')).toHaveLength(1);
    expect(drive.live('export')[0]!.content.toString()).toBe('new');
    expect(drive.pathOf(drive.live('export')[0]!.id)).toBe('CaseCapture/Orthodontics/Ahmed Mohamed Ali/Ahmed Mohamed Ali.pdf');
  });

  it('two cases with the same patient name: the later gets " (2)"; a case without a name is "Unnamed case <6>"; each specialty gets its folder', async () => {
    seedOldDrive(drive, [
      { id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 1 },
      { id: 'abcdef123456', patient: '', photos: 1 },
      { id: 'c5', patient: 'Ahmed Mohamed Ali', photos: 1 },
      { id: 'c6', patient: 'Sara', specialty: 'endo', photos: 1 },
    ]);
    await tidyAll(make(), depsFor());
    expect(drive.live('specialtydir').map((f) => f.name).sort()).toEqual(['Endodontics', 'Orthodontics']);
    expect(drive.live('casedir').map((f) => drive.pathOf(f.id)).sort()).toEqual([
      'CaseCapture/Endodontics/Sara',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali',
      'CaseCapture/Orthodontics/Ahmed Mohamed Ali (2)',
      'CaseCapture/Orthodontics/Unnamed case abcdef',
    ]);
  });

  it('a case that is on this device is named from the device (its case file is not read); one that is not is named from its case file (one read)', async () => {
    const cases: OldCase[] = [
      { id: 'c1', patient: 'On Device', photos: 1 },
      { id: 'c2', patient: 'Only In Drive', photos: 1 },
    ];
    const old = seedOldDrive(drive, cases);
    await tidyAll(make(), depsFor({ onDevice: [cases[0]!] }));
    const reads = drive.log.filter((c) => c.url.includes('alt=media'));
    expect(reads).toHaveLength(1);
    expect(reads[0]!.url).toContain(old.byCase.c2!.caseFile.id);
    expect(drive.live('casedir').map((f) => f.name).sort()).toEqual(['On Device', 'Only In Drive']);
  });

  it('the device name wins over what the old case file says (the dentist renamed the patient since the last backup)', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Old Name', photos: 1 }]);
    await tidyAll(make(), depsFor({ onDevice: [{ id: 'c1', patient: 'Renamed Patient', photos: 1 }] }));
    expect(drive.live('casedir')[0]!.name).toBe('Renamed Patient');
  });

  it('a case file that cannot be read still gets its folders tidied; its name and place wait until it can be read', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'X', photos: 1 }]);
    old.byCase.c1!.caseFile.content = Buffer.from('not json at all');
    await tidyAll(make(), depsFor());
    expect(drive.live('backupdir')).toHaveLength(1);
    expect(drive.live('case')[0]!.parents).toEqual([drive.live('backupdir')[0]!.id]);
    expect(drive.live('casedir')[0]!.name).toBe('c1'); // still where the old version put it, not renamed on a guess
  });

  it('a case folder with pictures but no case file is tidied by its structure and its pictures stay', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'X', photos: 2 }]);
    drive.items.delete(old.byCase.c1!.caseFile.id);
    const before = drive.contents();
    await tidyAll(make(), depsFor());
    expectNoLoss(before);
    expect(drive.live('photo')).toHaveLength(2);
    expect(drive.live('casedir')[0]!.appProperties.lay).toBe('2');
  });
});

describe('what the dentist named by hand is left alone', () => {
  it('a case folder renamed by hand keeps its name (it is moved into the specialty folder); a Photos folder with its own name too; a picture with its own name too', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 2 }]);
    old.byCase.c1!.dir.name = 'Ahmed - braces 2024';
    old.byCase.c1!.photosDir!.name = 'My pictures';
    old.byCase.c1!.photoFiles[0]!.name = 'before braces.jpg';
    await tidyAll(make(), depsFor());
    expect(drive.pathOf(old.byCase.c1!.dir.id)).toBe('CaseCapture/Orthodontics/Ahmed - braces 2024');
    expect(old.byCase.c1!.photosDir!.name).toBe('My pictures');
    expect(old.byCase.c1!.photoFiles[0]!.name).toBe('before braces.jpg');
    expect(old.byCase.c1!.photoFiles[1]!.name).toBe('02 Intraoral.jpg'); // the machine-named one is renamed
    // The tags now say what the app last saw, so a LATER rename of the patient does rename the folder.
    const p = make();
    await p.prepareCase('c1', { folderName: 'Ahmed Ali Mohamed', specialtyId: 'ortho', specialtyName: 'Orthodontics' });
    expect(old.byCase.c1!.dir.name).toBe('Ahmed Ali Mohamed');
  });

  it('a patient folder the dentist already moved elsewhere in Drive is not dragged back', async () => {
    const old = seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 1 }]);
    const mine = drive.add({ name: 'My patients', mimeType: FOLDER_MIME, parents: [] }, Buffer.alloc(0));
    old.byCase.c1!.dir.parents = [mine.id];
    old.byCase.c1!.dir.name = 'Ahmed (hand)';
    await tidyAll(make(), depsFor());
    expect(drive.pathOf(old.byCase.c1!.dir.id)).toBe('My patients/Ahmed (hand)');
  });
});

describe('a few cases at a time', () => {
  const many = (n: number): OldCase[] => Array.from({ length: n }, (_, i) => ({ id: `case-${i}`, patient: `Patient ${i}`, photos: 1 }));

  it('tidies at most `limit` cases per call, reports "12 of 40"-style progress, and finishes (renames the root, moves the library) only with the last one', async () => {
    seedOldDrive(drive, many(5));
    const p = make();
    const d = depsFor({ limit: 2 });
    const first = await p.tidy!(d);
    expect(first).toMatchObject({ total: 5, done: 2, finished: false });
    expect(d.progress.at(-1)).toEqual({ done: 2, total: 5 });
    // The Drive-wide steps are done at once (library, root name); only the finished mark waits for the last case.
    expect(drive.live('root')[0]!.name).toBe('CaseCapture');
    expect(drive.live('root')[0]!.appProperties.layout).toBeUndefined();
    expect(drive.live('casesdir')).toHaveLength(1);
    // Backup still works in between: a case already tidied is found where it is.
    await p.putCase('case-0', '{"v":2}', { updatedAt: 200 }, undefined, displayFrom(JSON.parse(oldCaseJson({ id: 'case-0', patient: 'Patient 0', photos: 1 }))) as CaseDisplay);
    expect(drive.live('case').filter((f) => f.appProperties.caseId === 'case-0')).toHaveLength(1);
    const second = await p.tidy!(d);
    expect(second).toMatchObject({ done: 4, finished: false });
    const third = await p.tidy!(d);
    expect(third).toMatchObject({ total: 5, done: 5, finished: true });
    expect(drive.live('root')[0]).toMatchObject({ name: 'CaseCapture', appProperties: { layout: '2' } });
    expect(drive.live('casesdir')).toHaveLength(1); // left in place
    expect(drive.live('library')[0]!.parents).toEqual([drive.live('appdatadir')[0]!.id]);
  });

  it('a dentist\'s own root name is kept (only the old default name is replaced)', async () => {
    const old = seedOldDrive(drive, many(1));
    old.root.name = 'Dr Sara backups';
    await tidyAll(make(), depsFor());
    expect(drive.live('root')[0]).toMatchObject({ name: 'Dr Sara backups', appProperties: { layout: '2' } });
  });

  it('a case the Drive refuses for good does not hold up the others, and is not retried every call', async () => {
    const old = seedOldDrive(drive, many(3));
    const badFile = old.byCase['case-1']!.caseFile.id;
    drive.failures.push({ when: (c) => c.url.includes(`/files/${badFile}`) && c.method === 'GET' && c.url.includes('alt=media'), make: () => new Response('{}', { status: 400 }), times: 99 });
    const p = make();
    const r = await p.tidy!(depsFor());
    // The other two are done; the refused one is left, and the root is NOT marked as finished while a case was left out.
    expect(r).toMatchObject({ done: 2, finished: false, handled: 2 });
    expect(drive.live('casedir').map((f) => f.name).sort()).toEqual(['Patient 0', 'Patient 2', 'case-1']);
    expect(drive.live('root')[0]!.appProperties.layout).toBeUndefined();
    const reads = drive.log.filter((c) => c.url.includes(`/files/${badFile}`)).length;
    expect(await p.tidy!(depsFor())).toMatchObject({ finished: false, handled: 0 });
    expect(drive.log.filter((c) => c.url.includes(`/files/${badFile}`)).length).toBe(reads); // not tried again in this session
  });

  it('a Drive that is already tidy costs a few listings and writes nothing', async () => {
    seedOldDrive(drive, many(3));
    const p = make();
    await tidyAll(p, depsFor());
    drive.log.length = 0;
    const r = await p.tidy!(depsFor());
    expect(r).toMatchObject({ total: 3, done: 3, finished: true });
    expect(writes()).toHaveLength(0);
    expect(drive.log.length).toBeLessThanOrEqual(16); // the listings that say nothing is left (and the retired folders to look at)
  });

  it('the tidy-up goes gently: its writes are spaced out (about 3 a second), and a 429 is waited out with the Retry-After Google gave', async () => {
    seedOldDrive(drive, many(2));
    drive.failures.push({ when: (c) => c.method === 'PATCH', make: () => new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }), times: 1 });
    const waits: number[] = [];
    const p = make({ sleep: async (ms) => void waits.push(ms) });
    const r = await tidyAll(p, depsFor());
    expect(r.finished).toBe(true);
    expect(waits).toContain(3000); // exactly what Google asked for
    expect(drive.live('casedir')).toHaveLength(2);
    // Writes are spaced: the pauses the throttle asked for are at most the gap, and there are many of them.
    expect(waits.filter((w) => w > 0 && w <= 350).length).toBeGreaterThan(5);
  });

  it('a rate limit that does not go away surfaces as RateLimited (with its Retry-After) after five tries; 403 userRateLimitExceeded counts the same; the next call finishes the job', async () => {
    seedOldDrive(drive, many(2));
    const limited = (status: number, reason?: string) => () => new Response(JSON.stringify(reason ? { error: { errors: [{ reason }] } } : {}), { status, headers: { 'Retry-After': '9' } });
    for (const make429 of [limited(429), limited(403, 'userRateLimitExceeded')]) {
      drive = new HttpDrive();
      seedOldDrive(drive, many(2));
      drive.failures.push({ when: (c) => c.method === 'PATCH', make: make429, times: 99 });
      const err = await make().tidy!(depsFor()).catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'RateLimited', retryAfterMs: 9000 });
      drive.failures.length = 0;
      expect((await tidyAll(make(), depsFor())).finished).toBe(true);
      expect(drive.live('casedir')).toHaveLength(2);
    }
  });
});

describe('cut at every single request', () => {
  const TWINNED: OldCase[] = [
    { id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 3, originals: [1], twins: ['casedir', 'photosdir', 'thumbsdir'], exports: ['pptx', 'pdf'] },
    { id: 'c2', patient: 'Sara', specialty: 'endo', photos: 1 },
    { id: 'c3', deleted: true },
  ];

  const clean = async () => {
    drive = new HttpDrive();
    seedOldDrive(drive, TWINNED);
    await tidyAll(make(), depsFor());
    return { layout: drive.layout(), requests: drive.requests };
  };

  it.each([
    ['the request is lost', (k: number) => (drive.hook = (n) => void (n === k && (() => { throw new TypeError('network down'); })()))],
    ['the answer is lost (Drive did apply it)', (k: number) => void drive.loseAnswerAt.add(k)],
  ])('%s at request k: a later run (a fresh app start) finishes with the same layout and nothing lost', async (_name, cut) => {
    const reference = await clean();
    expect(reference.requests).toBeGreaterThan(40);
    let failedRuns = 0;
    for (let k = 1; k <= reference.requests; k++) {
      drive = new HttpDrive();
      seedOldDrive(drive, TWINNED);
      const before = drive.contents();
      cut(k);
      try {
        await tidyAll(make(), depsFor());
      } catch {
        failedRuns++;
      }
      drive.hook = null;
      drive.loseAnswerAt.clear();
      // Whatever state the cut left, one more run (new provider, nothing remembered) brings it to the end.
      await tidyAll(make(), depsFor());
      expect(drive.layout(), `layout after a cut at request ${k}`).toEqual(reference.layout);
      expectNoLoss(before);
      // ... and a Drive that is tidy stays untouched by another look.
      const logged = drive.log.length;
      await make().tidy!(depsFor());
      expect(drive.log.slice(logged).filter((c) => c.method !== 'GET'), `writes after the tidy-up at ${k}`).toHaveLength(0);
    }
    expect(failedRuns).toBeGreaterThan(0); // the cuts really did interrupt runs
  }, 120_000);

  it('two cuts in a row (the run is interrupted again while resuming) still end in the same place', async () => {
    const reference = await clean();
    for (const [a, b] of [[5, 9], [20, 4], [33, 12], [60, 30], [90, 7]] as const) {
      drive = new HttpDrive();
      seedOldDrive(drive, TWINNED);
      const before = drive.contents();
      for (const k of [a, b]) {
        const base = drive.requests;
        drive.hook = (n) => {
          if (n === base + k) throw new TypeError('network down');
        };
        await tidyAll(make(), depsFor()).catch(() => undefined);
      }
      drive.hook = null;
      await tidyAll(make(), depsFor());
      expect(drive.layout()).toEqual(reference.layout);
      expectNoLoss(before);
    }
  });
});

describe('what an older app version does afterwards', () => {
  it('a NEW case it makes (cases/<id>/ with a case file and pictures) is found by the next look and tidied again; its old folders are left (never binned)', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 1 }]);
    const p = make();
    await tidyAll(p, depsFor());
    expect(drive.live("casesdir")).toHaveLength(1); // never removed (the dentist may keep things there that the app cannot see)
    expect((await scanLayout(p['core' as keyof GoogleDriveProvider] as never)).pending).toEqual([]);

    // What the old app does for a case it has not seen: find the root by its tag, make "cases", the case folder, the files.
    const root = drive.live('root')[0]!;
    const cases = drive.add({ name: 'cases', mimeType: FOLDER_MIME, parents: [root.id], appProperties: { cc: 'casesdir' } }, Buffer.alloc(0));
    const dir = drive.add({ name: 'c9', mimeType: FOLDER_MIME, parents: [cases.id], appProperties: { cc: 'casedir', caseId: 'c9' } }, Buffer.alloc(0));
    drive.add({ name: 'case.json', parents: [dir.id], appProperties: { cc: 'case', caseId: 'c9', updatedAt: '300', deleted: '0' } }, Buffer.from(oldCaseJson({ id: 'c9', patient: 'Nada', photos: 1 })));
    const ph = drive.add({ name: 'photos', mimeType: FOLDER_MIME, parents: [dir.id], appProperties: { cc: 'photosdir', caseId: 'c9' } }, Buffer.alloc(0));
    drive.add({ name: 'c9-p1.jpg', parents: [ph.id], appProperties: { cc: 'photo', caseId: 'c9', photoId: 'c9-p1' } }, Buffer.from('img'));
    const before = drive.contents();

    const second = make();
    const r = await second.tidy!(depsFor());
    expect(r).toMatchObject({ total: 2, finished: true });
    expect(drive.pathOf(dir.id)).toBe('CaseCapture/Orthodontics/Nada');
    expect(drive.live('case').find((f) => f.appProperties.caseId === 'c9')!.parents).toEqual([drive.live('backupdir').find((b) => b.appProperties.caseId === 'c9')!.id]);
    expect(drive.live('photo').find((f) => f.appProperties.photoId === 'c9-p1')!.name).toBe('01 Extraoral (face).jpg');
    expect(drive.live("casesdir")).toHaveLength(2);
    expectNoLoss(before);
  });

  it('an export it saves into the old exports tree is moved into the patient folder', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 1 }]);
    await tidyAll(make(), depsFor());
    const er = drive.add({ name: 'CaseCapture exports', mimeType: FOLDER_MIME, appProperties: { cc: 'exportsroot' } }, Buffer.alloc(0));
    const ed = drive.add({ name: 'Ahmed - 12', mimeType: FOLDER_MIME, parents: [er.id], appProperties: { cc: 'exportdir', caseId: 'c1', nm: 'x' } }, Buffer.alloc(0));
    drive.add({ name: 'Ahmed_CaseCapture.pdf', parents: [ed.id], appProperties: { cc: 'export', caseId: 'c1', format: 'pdf' } }, Buffer.from('pdf'));
    await make().tidy!(depsFor());
    expect(drive.pathOf(drive.live('export')[0]!.id)).toBe('CaseCapture/Orthodontics/Ahmed/Ahmed.pdf');
    expect(drive.live('exportdir')).toHaveLength(0);
  });

  it('an older app version writing a case file and pictures into a case that is already in the new layout finds the same folders (by tags) and makes nothing new', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 1 }]);
    await tidyAll(make(), depsFor());
    const count = drive.items.size;
    drive.log.length = 0;
    // The old app: find by tag, PATCH in place.
    const caseFile = drive.live('case')[0]!;
    await drive.fetch(`https://www.googleapis.com/drive/v3/files/${caseFile.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'case.json', appProperties: { cc: 'case', caseId: 'c1', updatedAt: '999', deleted: '0' } }) });
    expect(drive.items.size).toBe(count);
    const p = make();
    const r = await p.tidy!(depsFor());
    expect(r.finished).toBe(true);
    expect(writes().filter((c) => !c.url.includes('/files/' + caseFile.id))).toHaveLength(0);
  });
});

describe('restoring on a brand-new device', () => {
  const entries = async (p: GoogleDriveProvider) => {
    const out = [];
    for await (const e of p.listCases()) out.push(e);
    return out;
  };

  const readAll = async (p: GoogleDriveProvider) => {
    const list = await entries(p);
    const c1 = (await p.getCase('c1')) as { case: { patient: { name: string } } } | null;
    const thumbs = await p.listPhotoFiles('c1', 'thumb');
    const fulls = await p.listPhotoFiles('c1', 'full');
    const thumb = await p.getPhoto('c1', 'c1-p1', 'thumb');
    const full = await p.getPhoto('c1', 'c1-p2', 'full');
    const orig = await p.getPhoto('c1', 'c1-p2', 'orig');
    const lib = await p.getLibrary();
    return {
      cases: list.map((e) => [e.caseId, e.deleted, e.updatedAt]).sort(),
      name: c1?.case.patient.name,
      thumbs: [...thumbs.keys()].sort(),
      fulls: [...fulls.keys()].sort(),
      thumb: thumb && (await thumb.text()),
      full: full && (await full.text()),
      orig: orig && (await orig.text()),
      lib,
    };
  };

  it('finds the same cases, case file, thumbnails, full images, original and library on the OLD tree and on the NEW tree (by tags only)', async () => {
    seedOldDrive(drive, SIMPLE);
    const fromOld = await readAll(make());
    expect(fromOld.cases).toEqual([['c1', false, 100], ['c4', true, 100]]);
    expect(fromOld).toMatchObject({ name: 'Ahmed Mohamed Ali', thumbs: ['c1-p1', 'c1-p2'], fulls: ['c1-p1', 'c1-p2'], thumb: 'thumb-c1-p1', full: 'full-c1-p2', orig: 'orig-c1-p2' });

    await tidyAll(make(), depsFor());
    const fromNew = await readAll(make());
    expect(fromNew).toEqual(fromOld);
  });

  it('a Drive that the new app made from the start restores the same way', async () => {
    const p = make();
    const display: CaseDisplay = { folderName: 'Ahmed Mohamed Ali', specialtyId: 'ortho', specialtyName: 'Orthodontics', photoNames: { 'c1-p1': '01 A', 'c1-p2': '02 B' } };
    await p.prepareCase('c1', display);
    await p.putPhoto('c1', 'c1-p1', 'thumb', new Blob(['thumb-c1-p1']), 'image/jpeg');
    await p.putPhoto('c1', 'c1-p1', 'full', new Blob(['full-c1-p1']), 'image/jpeg', undefined, { name: '01 A' });
    await p.putPhoto('c1', 'c1-p2', 'full', new Blob(['full-c1-p2']), 'image/jpeg', undefined, { name: '02 B' });
    await p.putPhoto('c1', 'c1-p2', 'orig', new Blob(['orig-c1-p2']), 'image/jpeg');
    await p.putCase('c1', oldCaseJson({ id: 'c1', patient: 'Ahmed Mohamed Ali', photos: 2 }), { updatedAt: 100 }, undefined, display);
    await p.putLibrary('{"formatVersion":1,"kind":"library"}');
    const got = await readAll(make());
    expect(got).toMatchObject({ cases: [['c1', false, 100]], name: 'Ahmed Mohamed Ali', fulls: ['c1-p1', 'c1-p2'], thumb: 'thumb-c1-p1', full: 'full-c1-p2', orig: 'orig-c1-p2' });
    expect(got.lib).toEqual({ formatVersion: 1, kind: 'library' });
  });
});

describe('the backup meets an old-layout case folder', () => {
  it('prepareCase brings that one case into the new layout (cheap and repeatable), and leaves the rest of the Drive to the tidy-up', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 2, originals: [1] }, { id: 'c2', patient: 'Sara', photos: 1 }]);
    const p = make();
    const display = displayFrom(JSON.parse(oldCaseJson({ id: 'c1', patient: 'Ahmed', photos: 2 })))!;
    const before = drive.contents();
    await p.prepareCase('c1', display);
    expect(drive.live('casedir').find((f) => f.appProperties.caseId === 'c1')).toMatchObject({ name: 'Ahmed', appProperties: { lay: '2' } });
    expect(drive.live('photo').filter((f) => f.appProperties.caseId === 'c1').map((f) => f.name).sort()).toEqual(['01 Extraoral (face).jpg', '02 Intraoral.jpg']);
    expect(drive.live('casedir').find((f) => f.appProperties.caseId === 'c2')!.name).toBe('c2'); // untouched
    expect(drive.contents()).toEqual(before);
    // A second look is nearly free.
    drive.log.length = 0;
    await p.prepareCase('c1', display);
    expect(drive.log.length).toBeLessThanOrEqual(2);
    expect(writes()).toHaveLength(0);
  });
});

describe('the cost, in Drive requests', () => {
  /** Not an assertion of exact numbers: a guard against a step that suddenly costs much more. */
  it('tidying one case that is not on the device with 6 pictures, an original, an export and a twin takes a bounded number of requests', async () => {
    seedOldDrive(drive, [{ id: 'c1', patient: 'Ahmed', photos: 6, originals: [2], exports: ['pptx'], twins: ['photosdir'] }]);
    const p = make();
    await tidyAll(p, depsFor());
    console.info(`tidy-up of one case (6 pictures): ${drive.requests} requests`);
    expect(drive.requests).toBeLessThan(80);
    drive.log.length = 0;
    await p.tidy!(depsFor());
    console.info(`a look at a tidy Drive: ${drive.log.length} requests`);
  });
});
