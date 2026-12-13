// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay, TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { FOLDER_MIME } from './driveCore';
import { HttpDrive, seedOldDrive, type Item } from './driveHttpFake';
import { caseFolderBase, photoFileNames } from './names';

/**
 * The OAuth permission is \`drive.file\`: the app sees only what it made. Whatever the dentist adds by hand inside one of its folders
 * ("Consent form.pdf", "Price list.xlsx") is invisible to every listing and get, yet goes to the bin with its folder. So nothing may
 * ever be sent to the bin on the strength of "a fresh listing shows it empty". The fake hides such items (\`addHand\`) and these tests
 * seed one in every kind of folder, run every operation that used to bin folders, and check that none of them is ever binned.
 */

let drive: HttpDrive;
let clock = 5_000_000;
const make = (over: Partial<ConstructorParameters<typeof GoogleDriveProvider>[0]> = {}) =>
  new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock, retireMs: 1000, ...over });
beforeEach(() => {
  drive = new HttpDrive();
  clock = 5_000_000;
});

const SP: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics' };
const displayFrom = (raw: unknown): CaseDisplay | null => {
  const r = raw as { case?: { id: string; specialty: string; patient: { name: string }; updatedAt?: number }; photos?: { id: string; name: string; category: string; order: number; createdAt: number }[] };
  if (!r?.case) return null;
  return { folderName: caseFolderBase(r.case), specialtyId: r.case.specialty, specialtyName: SP[r.case.specialty] ?? r.case.specialty, photoNames: Object.fromEntries(photoFileNames(r.photos ?? [], { extraoral: 'Extraoral', intraoral: 'Intraoral' })), updatedAt: r.case.updatedAt };
};
const deps = (): TidyDeps => ({ limit: 100, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: displayFrom });
const display = (name = 'Ali', specialty = 'ortho', photos: Record<string, string> = {}): CaseDisplay => ({ folderName: name, specialtyId: specialty, specialtyName: SP[specialty]!, photoNames: photos });

/** Run the tidy-up until nothing is left, and keep looking after the retirement time so every binning step has had its chance. */
async function tidyForever(p: GoogleDriveProvider) {
  for (let i = 0; i < 6; i++) {
    const r = await p.tidy!(deps());
    clock += 2000;
    if (r.finished && i > 2) break;
  }
}

const hands = (): Item[] => [...drive.items.values()].filter((i) => i.hand);
/** No hand-added item is in the bin, and every one still has its parent. */
function expectHandSafe() {
  expect(hands().length).toBeGreaterThan(0);
  for (const h of hands()) {
    expect(drive.trashedNow(h), `${h.name} (in ${drive.pathOf(h.parents[0] ?? '')}) went to the bin`).toBe(false);
    for (const p of h.parents) expect(drive.items.has(p), `${h.name} lost its folder`).toBe(true);
  }
}
const plant = (parent: Item | string | undefined, name = 'Consent form.pdf') => {
  const id = typeof parent === 'string' ? parent : parent!.id;
  return drive.addHand({ name, parents: [id] }, Buffer.from('the dentist wrote this'));
};

describe('the dentist\'s own files are never binned (drive.file: invisible to the app)', () => {
  it('the fake really hides them: not in listings, 404 on get, still trashed with a trashed parent, kept when a parent is renamed', async () => {
    const p = make();
    await p.prepareCase('c1', display());
    const dir = drive.live('casedir')[0]!;
    const h = plant(dir);
    expect((await (await drive.fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${dir.id}' in parents and trashed = false`)}`)).json()).files.map((f: Item) => f.name)).not.toContain(h.name);
    expect((await drive.fetch(`https://www.googleapis.com/drive/v3/files/${h.id}`)).status).toBe(404);
    dir.name = 'renamed by hand';
    expect(drive.trashedNow(h)).toBe(false);
    dir.trashed = true;
    expect(drive.trashedNow(h)).toBe(true);
  });

  it('the tidy-up of today\'s tree (old cases/<id> folders, old exports patient folders, the old exports root, twins) bins none of them', async () => {
    const old = seedOldDrive(drive, [
      { id: 'c1', patient: 'Ali', photos: 3, exports: ['pdf'], twins: ['casedir', 'photosdir', 'thumbsdir'] },
      { id: 'c2', deleted: true },
      { id: 'c3', patient: 'Mona', photos: 1, exports: ['pptx'] },
    ]);
    plant(old.byCase.c1!.dir); // cases/c1
    plant(old.byCase.c1!.photosDir!, 'Photo of the referral.jpg');
    plant(old.byCase.c1!.exportDir!, 'Consent form.pdf'); // old exports patient folder
    plant(old.exportsRoot!, 'Price list.xlsx'); // old exports root
    plant(old.cases, 'My notes.txt'); // cases/
    plant(old.root, 'Backup README.txt');
    plant(old.byCase.c2!.dir, 'Referral letter.pdf'); // cases/c2 of a case deleted for good
    for (const t of drive.byProp('casedir').filter((f) => f.appProperties.caseId === 'c1' && f.id !== old.byCase.c1!.dir.id)) plant(t, 'In the twin.pdf');
    plant(old.byCase.c3!.exportDir!, 'Another letter.pdf');
    await tidyForever(make());
    expectHandSafe();
    // The structure still came out right.
    expect(drive.live('casedir').map((f) => drive.pathOf(f.id)).filter((x) => !x.includes('cases/')).sort()).toEqual(['CaseCapture/Orthodontics/Ali', 'CaseCapture/Orthodontics/Mona']);
  });

  it('a specialty change never bins the old specialty folder, whatever is in it', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali', 'ortho'));
    plant(drive.live('specialtydir')[0]!, 'Orthodontics price list.xlsx');
    await p.prepareCase('c1', display('Ali', 'endo'));
    expect(drive.live('specialtydir').map((f) => f.name).sort()).toEqual(['Endodontics', 'Orthodontics']);
    await tidyForever(p);
    expectHandSafe();
  });

  it('a patient rename and an export replace leave the patient folder, Photos and everything in them alone', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
    await p.putPhoto('c1', 'p1', 'full', new Blob(['x']), 'image/jpeg', undefined, { name: '01 A' });
    plant(drive.live('casedir')[0]!);
    plant(drive.live('photosdir')[0]!, 'X-ray from the lab.pdf');
    await p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali'), fileName: 'Ali.pdf', blob: new Blob(['1']), mime: 'application/pdf' });
    await p.prepareCase('c1', display('Ali Hassan', 'ortho', { p1: '01 A' }));
    await p.saveExport({ caseId: 'c1', format: 'pdf', display: display('Ali Hassan'), fileName: 'Ali Hassan.pdf', blob: new Blob(['2']), mime: 'application/pdf' });
    await tidyForever(p);
    expectHandSafe();
    expect(drive.live('export')).toHaveLength(1);
  });

  it('delete for good (the box left off) removes the pictures and retires the app backup folder, and leaves the patient folder and Photos with everything the dentist put there', async () => {
    const p = make();
    const d = display('Ali', 'ortho', { p1: '01 A' });
    await p.putCase('c1', '{"patient":"x"}', { updatedAt: 1 }, undefined, d);
    await p.putPhoto('c1', 'p1', 'full', new Blob(['x']), 'image/jpeg', undefined, { name: '01 A' });
    await p.putPhoto('c1', 'p1', 'thumb', new Blob(['t']), 'image/jpeg');
    plant(drive.live('casedir')[0]!, 'Referral letter.pdf');
    plant(drive.live('photosdir')[0]!, 'Scan.pdf');
    await p.saveExport({ caseId: 'c1', format: 'pdf', display: d, fileName: 'Ali.pdf', blob: new Blob(['1']), mime: 'application/pdf' });
    await p.deletePhoto('c1', 'p1');
    await p.markDeleted('c1', 900);
    await tidyForever(p);
    expectHandSafe();
    expect(drive.live('casedir')).toHaveLength(1);
    expect(drive.live('photosdir')).toHaveLength(1);
    expect(drive.live('export')).toHaveLength(1);
    expect(drive.live('photo')).toHaveLength(0);
    // The app's own backup folder went to the bin in the end (a later look, nothing visible left in it).
    expect(drive.byProp('retired').filter((f) => f.appProperties.was === 'backupdir').every((f) => f.trashed)).toBe(true);
  });

  it('twins of a patient folder, Photos and a specialty folder are merged (what the app sees moves) and left renamed - never binned, hand files stay in the leftover', async () => {
    const p = make();
    await p.prepareCase('c1', display('Ali', 'ortho', { p1: '01 A' }));
    await p.putPhoto('c1', 'p1', 'full', new Blob(['x']), 'image/jpeg', undefined, { name: '01 A' });
    const dir = drive.live('casedir')[0]!;
    const photos = drive.live('photosdir')[0]!;
    const sp = drive.live('specialtydir')[0]!;
    const folder = (name: string, parents: string[], props: Record<string, string>) => drive.add({ name, mimeType: FOLDER_MIME, parents, appProperties: props }, Buffer.alloc(0));
    const twinSp = folder('Orthodontics', [drive.live('root')[0]!.id], { cc: 'specialtydir', specialty: 'ortho' });
    const twinDir = folder('Ali', [twinSp.id], { cc: 'casedir', caseId: 'c1', nm: 'x', sp: 'ortho', lay: '2' });
    const twinPhotos = folder('Photos', [twinDir.id], { cc: 'photosdir', caseId: 'c1' });
    const file = drive.add({ name: '02 B.jpg', parents: [twinPhotos.id], appProperties: { cc: 'photo', caseId: 'c1', photoId: 'p2' } }, Buffer.from('b'));
    for (const t of [twinSp, twinDir, twinPhotos]) plant(t, 'In the twin.pdf');
    await tidyForever(make());
    expectHandSafe();
    // The app's file moved into the keeper; the leftovers are renamed and retired, not binned.
    expect(drive.items.get(file.id)!.parents).toEqual([photos.id]);
    expect(drive.live('casedir').map((f) => f.id)).toEqual([dir.id]);
    expect(drive.live('specialtydir').map((f) => f.id)).toEqual([sp.id]);
    for (const t of [twinSp, twinDir, twinPhotos]) {
      expect(t.appProperties.cc).toBe('retired');
      expect(t.name).toBe(`${t.name.split(' (')[0]} (duplicate - you can delete it)`);
      expect(drive.trashedNow(t)).toBe(false);
    }
  });
});
