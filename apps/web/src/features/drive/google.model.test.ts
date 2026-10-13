// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseDisplay, TidyDeps } from './provider';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { ALIVE_MS, DRIVE_API, FOLDER_MIME } from './driveCore';
import { HttpDrive } from './driveHttpFake';
import { photoFileNames } from './names';

/**
 * A model-based test: hundreds of random actions of a dentist on two devices (new case, rename the patient, change the specialty,
 * add / delete / reorder pictures, back up, export, delete for good, an older app version writing, a look by the tidy-up) against
 * the request-level fake Drive, and after every action the Drive is compared with what the rules say it must look like. A failure
 * prints the seed and the step so it can be replayed.
 */

const SPECIALTY_NAME: Record<string, string> = { ortho: 'Orthodontics', endo: 'Endodontics', perio: 'Periodontics' };
const CATS = { extraoral: 'Extraoral (face)', intraoral: 'Intraoral', opg: 'Panoramic (OPG)' };
type Category = keyof typeof CATS;

interface MPhoto {
  id: string;
  category: Category;
  order: number;
  name: string;
  createdAt: number;
}
interface MCase {
  id: string;
  patient: string;
  specialty: string;
  photos: MPhoto[];
  /** Pictures whose files are in Drive (by photo id). */
  uploaded: Set<string>;
  /** Deletions of uploaded pictures the engine has not pushed yet. */
  pendingDeletes: Set<string>;
  /** Every picture ever deleted on its own (to run those deletions again once a slow index has caught up). */
  everDeleted: Set<string>;
  backedUp: boolean;
  deleted: boolean;
  exports: Set<string>;
  json: string;
  seq: number;
  rev: number;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const display = (c: MCase): CaseDisplay => ({
  folderName: c.patient,
  specialtyId: c.specialty,
  specialtyName: SPECIALTY_NAME[c.specialty]!,
  photoNames: Object.fromEntries(photoFileNames(c.photos, CATS)),
});

/**
 * `lag` > 0: the search index is slow, so two devices keep making twins of folders and files. The rules are then only required to hold
 * once the index has caught up and the periodic look (plus a backup of each case) has run: the twins are merged, nothing is lost.
 */
async function run(seed: number, steps: number, lag = 0) {
  let strict = lag === 0;
  const pathOf = (id: string) => drive.pathOf(id);
  const rand = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const drive = new HttpDrive();
  drive.searchLag = lag;
  if (lag) drive.timeResolution = 3;
  // The dentist's actions are minutes apart: the provider trusts "this folder / these pictures are still there" for 3 minutes, so every backup here is later than that.
  let clock = 1_000_000;
  const device = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined, now: () => clock });
  let devices = [device(), device()];
  const cases: MCase[] = [];
  const log: string[] = [];
  const blob = (s: string) => new Blob([s]);

  const fail = (msg: string): never => {
    throw new Error(`seed ${seed}, step ${log.length}: ${msg}\n  last steps: ${log.slice(-6).join(' | ')}`);
  };
  const same = <T,>(actual: T, expected: T, what: string) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  };

  /* ---- what the engine does for one case ---- */
  const backup = async (c: MCase, dev: GoogleDriveProvider) => {
    clock += ALIVE_MS + 1_000;
    // Deletions of pictures are pushed first.
    for (const id of c.pendingDeletes) await dev.deletePhoto(c.id, id);
    c.pendingDeletes.clear();
    const d = display(c);
    await dev.prepareCase(c.id, d);
    for (const p of c.photos) {
      if (c.uploaded.has(p.id)) continue;
      await dev.putPhoto(c.id, p.id, 'thumb', blob(`thumb-${p.id}`), 'image/jpeg');
      await dev.putPhoto(c.id, p.id, 'full', blob(`full-${p.id}`), 'image/jpeg', undefined, { name: d.photoNames![p.id]! });
      c.uploaded.add(p.id);
    }
    c.rev++;
    c.json = JSON.stringify({ id: c.id, rev: c.rev, patient: c.patient });
    await dev.putCase(c.id, c.json, { updatedAt: c.rev }, undefined, d);
    c.backedUp = true;
  };

  /* ---- what must be true ---- */
  const dirsOf = (c: MCase) => drive.live('casedir').filter((f) => f.appProperties.caseId === c.id);
  const checkFolder = (c: MCase) => {
    if (!strict) return;
    const dirs = dirsOf(c);
    if (dirs.length !== 1) fail(`case ${c.id} has ${dirs.length} patient folders`);
    same(pathOf(dirs[0]!.id), `CaseCapture/${SPECIALTY_NAME[c.specialty]}/${c.patient}`, `folder of ${c.id}`);
  };
  const checkBackedUp = (c: MCase) => {
    if (!strict) return;
    checkFolder(c);
    const home = dirsOf(c)[0]!.id;
    const names = photoFileNames(c.photos, CATS);
    const photos = drive.live('photo').filter((f) => f.appProperties.caseId === c.id);
    same(photos.map((f) => f.appProperties.photoId).sort(), c.photos.filter((p) => c.uploaded.has(p.id)).map((p) => p.id).sort(), `pictures of ${c.id}`);
    for (const f of photos) {
      same(f.name, `${names.get(f.appProperties.photoId!)}.jpg`, `name of ${f.appProperties.photoId}`);
      same(pathOf(f.id), `CaseCapture/${SPECIALTY_NAME[c.specialty]}/${c.patient}/Photos/${f.name}`, `place of ${f.name}`);
      same(f.content.toString(), `full-${f.appProperties.photoId}`, 'picture content');
    }
    const thumbs = drive.live('thumb').filter((f) => f.appProperties.caseId === c.id);
    same(thumbs.map((f) => f.appProperties.photoId).sort(), photos.map((f) => f.appProperties.photoId).sort(), `thumbnails of ${c.id}`);
    for (const f of thumbs) same(pathOf(f.id), `CaseCapture/${SPECIALTY_NAME[c.specialty]}/${c.patient}/App backup (do not edit)/thumbs/${f.appProperties.photoId}.jpg`, 'thumb place');
    const files = drive.live('case').filter((f) => f.appProperties.caseId === c.id);
    same(files.length, 1, `case files of ${c.id}`);
    same(pathOf(files[0]!.id), `CaseCapture/${SPECIALTY_NAME[c.specialty]}/${c.patient}/App backup (do not edit)/case.json`, 'case file place');
    same(files[0]!.content.toString(), c.json, 'case file content');
    if (home !== files[0]!.parents.map((p) => drive.items.get(p)!.parents[0])[0]) fail('case file is not inside the patient folder');
  };
  const checkExports = (c: MCase) => {
    if (!strict) return;
    const files = drive.live('export').filter((f) => f.appProperties.caseId === c.id);
    same(files.map((f) => f.appProperties.format).sort(), [...c.exports].sort(), `exports of ${c.id}`);
    for (const f of files) {
      same(f.name, `${c.patient}.${f.appProperties.format}`, 'export name');
      same(pathOf(f.id), `CaseCapture/${SPECIALTY_NAME[c.specialty]}/${c.patient}/${f.name}`, 'export place');
    }
  };
  const checkGlobal = () => {
    if (!strict) return;
    for (const f of drive.items.values()) {
      if (f.mimeType !== FOLDER_MIME && drive.trashedNow(f)) fail(`a file went to the trash: ${f.name}`);
    }
    // No twin folders anywhere (a specialty folder is never removed, even when it looks empty).
    for (const cc of ['root', 'specialtydir', 'appdatadir', 'deleteddir']) {
      const live = drive.live(cc);
      const keys = new Set(live.map((f) => `${f.appProperties.specialty ?? ''}`));
      if (live.length !== keys.size) fail(`twin folders of kind ${cc}`);
    }
    for (const c of cases) {
      if (c.deleted) continue;
      const dirs = dirsOf(c);
      if (dirs.length > 1) fail(`case ${c.id} has twin folders`);
    }
  };
  const checkDeleted = (c: MCase) => {
    if (!strict) return;
    for (const cc of ['photo', 'thumb', 'orig']) {
      if (drive.live(cc).some((f) => f.appProperties.caseId === c.id)) fail(`pictures of the deleted case ${c.id} are still there`);
    }
    const notes = drive.live('case').filter((f) => f.appProperties.caseId === c.id);
    same(notes.length, 1, `note of ${c.id}`);
    same(notes[0]!.appProperties.deleted, '1', 'note flag');
    same(pathOf(notes[0]!.id), 'CaseCapture/App data (do not edit)/deleted/case.json', 'note place');
    const dirs = dirsOf(c);
    // The patient's folder (with its exported files and whatever the dentist added) is LEFT, deleted case or not.
    same(dirs.length, 1, `folder of the deleted case ${c.id}`);
    for (const x of drive.live('export').filter((f) => f.appProperties.caseId === c.id)) same(x.parents[0], dirs[0]!.id, 'exports stay in the patient folder');
  };

  const tidyDeps = (): TidyDeps => ({ limit: 50, check: () => undefined, onProgress: () => undefined, local: async () => null, fromBackup: () => null });

  /* ---- the random dentist ---- */
  let nextId = 1;
  const newPhoto = (c: MCase): MPhoto => {
    const category = pick(['extraoral', 'intraoral', 'opg'] as const);
    const id = `${c.id}-p${++c.seq}`;
    return { id, category, order: c.photos.length === 0 ? 0 : Math.max(...c.photos.map((p) => p.order)) + 1, name: pick(['IMG_0001.jpg', 'Smile before.jpg', 'DSC_22.jpg', 'x.png']), createdAt: c.seq };
  };
  const live = () => cases.filter((c) => !c.deleted);

  for (let step = 0; step < steps; step++) {
    const roll = rand();
    const dev = pick(devices);
    const lv = live();
    const c = lv.length ? pick(lv) : undefined;
    if (rand() < 0.04) devices = [device(), devices[1]!]; // the app restarted on one device: nothing remembered
    if (!c || roll < 0.08) {
      const k = nextId++;
      const nc: MCase = { id: `case${k}`, patient: `Patient ${k}`, specialty: pick(['ortho', 'endo', 'perio']), photos: [], uploaded: new Set(), pendingDeletes: new Set(), everDeleted: new Set(), backedUp: false, deleted: false, exports: new Set(), json: '', seq: 0, rev: 0 };
      for (let i = 0; i < Math.floor(rand() * 4); i++) nc.photos.push(newPhoto(nc));
      cases.push(nc);
      log.push(`new ${nc.id}`);
    } else if (roll < 0.34) {
      log.push(`backup ${c.id}`);
      await backup(c, dev);
      checkBackedUp(c);
    } else if (roll < 0.42) {
      c.patient = `${c.patient.split(' v')[0]} v${step}`;
      log.push(`rename ${c.id} -> ${c.patient}`);
    } else if (roll < 0.5) {
      c.specialty = pick(['ortho', 'endo', 'perio'].filter((s) => s !== c.specialty));
      log.push(`specialty ${c.id} -> ${c.specialty}`);
    } else if (roll < 0.6) {
      c.photos.push(newPhoto(c));
      log.push(`add picture to ${c.id}`);
    } else if (roll < 0.66 && c.photos.length) {
      const gone = pick(c.photos);
      c.photos = c.photos.filter((p) => p !== gone);
      if (c.uploaded.delete(gone.id)) {
        c.pendingDeletes.add(gone.id);
        c.everDeleted.add(gone.id);
      }
      log.push(`delete picture ${gone.id}`);
    } else if (roll < 0.72 && c.photos.length > 1) {
      const [a, b] = [pick(c.photos), pick(c.photos)];
      [a.order, b.order] = [b.order, a.order];
      log.push(`reorder ${c.id}`);
    } else if (roll < 0.84) {
      const format = pick(['pptx', 'pdf', 'html']);
      log.push(`export ${format} of ${c.id}`);
      await dev.saveExport({ caseId: c.id, format, display: display(c), fileName: `${c.patient}.${format}`, blob: blob(`export-${step}`), mime: 'application/octet-stream' });
      c.exports.add(format);
      checkFolder(c);
      checkExports(c);
    } else if (roll < 0.88 && c.backedUp) {
      log.push(`delete ${c.id} for good`);
      // Exactly the engine's order: the pictures, then the note.
      for (const id of new Set([...c.uploaded, ...c.pendingDeletes])) await dev.deletePhoto(c.id, id);
      await dev.markDeleted(c.id, 1000 + step);
      c.deleted = true;
      checkDeleted(c);
    } else if (roll < 0.92 && c.backedUp && c.uploaded.size) {
      // An older app version puts its machine name back over a picture (it finds files by tag and sends the details it knows).
      const id = pick([...c.uploaded]);
      const file = drive.live('photo').find((f) => f.appProperties.photoId === id);
      if (file) {
        log.push(`old app renames ${id}`);
        await drive.fetch(`${DRIVE_API}/files/${file.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `${id}.jpg`, appProperties: { cc: 'photo', caseId: c.id, photoId: id } }) });
        // Healed by the next backup of the case.
        await backup(c, dev);
        checkBackedUp(c);
      }
    } else if (roll < 0.96) {
      log.push('tidy look');
      await dev.tidy!(tidyDeps());
    } else {
      // One device backs the case up while the other exports it, at the same moment: both look for (or make) the same folders.
      const format = pick(['pptx', 'pdf', 'html']);
      log.push(`device 0 backs up ${c.id} while device 1 exports ${format}`);
      drive.latency = 1;
      await Promise.all([
        backup(c, devices[0]!),
        devices[1]!.saveExport({ caseId: c.id, format, display: display(c), fileName: `${c.patient}.${format}`, blob: blob(`export-${step}`), mime: 'application/octet-stream' }),
      ]);
      drive.latency = 0;
      c.exports.add(format);
      checkFolder(c);
      checkExports(c);
      await backup(c, dev);
      checkBackedUp(c);
    }
    checkGlobal();
    for (const k of cases) if (k.deleted && k.backedUp) checkDeleted(k);
  }
  if (lag) {
    // The index catches up; the periodic look merges the twins; a backup of each case puts its names right.
    drive.searchLag = 0;
    drive.requests += 100_000;
    strict = true;
    for (let i = 0; i < 4; i++) await devices[0]!.tidy!(tidyDeps());
    for (const c of live()) await backup(c, devices[1]!);
    for (let i = 0; i < 3; i++) await devices[0]!.tidy!(tidyDeps());
    // A look never deletes pictures: the device that deleted the case runs its deletion again (a picture a slow index hid the first time).
    for (const k of cases) if (k.deleted && k.backedUp) for (const id of new Set([...k.uploaded, ...k.pendingDeletes, ...k.everDeleted])) await devices[0]!.deletePhoto(k.id, id);
    for (const k of cases) if (k.deleted && k.backedUp) checkDeleted(k);
  }
  // At the end, back every case up once more: everything lines up.
  for (const c of live()) {
    await backup(c, devices[0]!);
    // With a slow index a device's remembered file can be a superseded copy: the periodic look settles that before anything is checked.
    if (!lag) {
      checkBackedUp(c);
      if (c.exports.size) checkExports(c);
    }
  }
  if (lag) {
    for (let i = 0; i < 3; i++) await devices[0]!.tidy!(tidyDeps());
    for (const c of live()) {
      checkBackedUp(c);
      if (c.exports.size) checkExports(c);
    }
  }
  checkGlobal();
  return log.length;
}

describe('random dentist, two devices: the Drive always matches the rules', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('seed %i', async (seed) => {
    expect(await run(seed, 160)).toBeGreaterThan(100);
  }, 60_000);
});

describe('the same dentist with a SLOW search index (twins of folders and files are made, then merged)', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("seed %i", async (seed) => {
    expect(await run(seed, 120, 7)).toBeGreaterThan(80);
  }, 60_000);
});
