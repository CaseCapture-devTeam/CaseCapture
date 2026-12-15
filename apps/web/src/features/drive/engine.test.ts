import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { photoWithSync } from '@/storage/photoSync';
import { KV } from './bookkeeping';
import { bindHealth, emitHealth } from '@/features/photos/health/signal';
import { AFTER_ACTIVITY_MS, PICTURES_RETRY_MS, SEND_AFTER_PASS_MS, SEND_QUIET_MS, createDriveEngine, type DriveEngine, type EngineDeps, type EngineStatus } from './engine';
import { AuthExpired, Cancelled, Offline, PicturesUnreadable, QuotaExceeded, RateLimited, ServerError, type BackupProvider, type CaseDisplay, type PhotoDisplay, type PhotoPart, type TidyDeps, type TidyResult } from './provider';
import { caseBackupFile, type CaseBackupFile } from './serialize';

// A stuck reader cannot be made out of the plain objects this test database stores as pictures: the readability check is told which photos are "stuck".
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

/** The test database cannot keep real Blobs, so a picture is a small object with the two fields the engine reads. */
const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, ...over,
});
const mkCase = (id: string, updatedAt = 5000, over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id, updatedAt, createdAt: 1, charge: null, ...over });

/** An in-memory backup place that records every call, in order, and can be told to fail. */
class FakeProvider implements BackupProvider {
  calls: string[] = [];
  cases = new Map<string, { json: string; updatedAt: number; deleted: boolean }>();
  photos = new Map<string, { size: number }>();
  library: string | null = null;
  rootCreated = false;
  /** The layout version the root reports. */
  layout: string | null = '2';
  /** A property, so a test can give the provider a tidy-up. */
  tidy: ((deps: TidyDeps) => Promise<TidyResult>) | undefined = undefined;
  /** Throws this on the call that `when` matches (consumed `times` times). */
  failures: { when: (call: string) => boolean; error: () => Error; times: number }[] = [];
  /** Runs before a call completes, e.g. to edit the case while it is being uploaded. */
  before: ((call: string) => Promise<void>) | null = null;
  inFlight = 0;
  maxInFlight = 0;
  photoDelay = 0;

  private async enter(call: string) {
    this.calls.push(call);
    await this.before?.(call);
    const f = this.failures.find((x) => x.times > 0 && x.when(call));
    if (f) {
      f.times--;
      throw f.error();
    }
  }
  async ensureRoot() {
    await this.enter('root');
    const created = this.rootCreated;
    this.rootCreated = false;
    return { id: 'root-1', created, layout: this.layout };
  }
  async *listCases() {
    for (const [caseId, c] of this.cases) yield { caseId, updatedAt: c.updatedAt, deleted: c.deleted, fileId: `f-${caseId}` };
  }
  /** What the engine told the provider about each case and each picture. */
  displays = new Map<string, CaseDisplay>();
  photoNames = new Map<string, string>();
  /** Cases whose folder the next `prepareCase` reports as made again (deleted by hand in Drive). */
  recreate = new Set<string>();
  prepareHints: unknown[] = [];
  async prepareCase(caseId: string, display: CaseDisplay, hint?: unknown) {
    await this.enter(`prepareCase:${caseId}`);
    this.displays.set(caseId, display);
    this.prepareHints.push(hint);
    return { folderId: `dir-${caseId}`, recreated: this.recreate.delete(caseId) };
  }
  /** What the next `putCase` calls add to their answer (`recreated`, `missing`), and the hints they were given. */
  putCaseExtra: { recreated?: boolean; missing?: string[] }[] = [];
  putCaseHints: unknown[] = [];
  photoStamps = new Map<string, number | undefined>();
  async putCase(caseId: string, json: string, meta: { updatedAt: number }, hint?: { folderId?: string | null; expectPhotos?: readonly { id: string; fileId: string | null }[] }, display?: CaseDisplay) {
    this.putCaseHints.push(hint);
    await this.enter(`putCase:${caseId}`);
    if (display) this.displays.set(`put:${caseId}`, display);
    this.cases.set(caseId, { json, updatedAt: meta.updatedAt, deleted: false });
    return { folderId: `dir-${caseId}`, fileId: `f-${caseId}`, ...(this.putCaseExtra.shift() ?? {}) };
  }
  async getCase() {
    return null;
  }
  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, _mime?: string, _hint?: { fileId?: string | null }, display?: PhotoDisplay) {
    if (display?.name) this.photoNames.set(`${photoId}/${part}`, display.name);
    this.photoStamps.set(`${photoId}/${part}`, display?.stamp);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await this.enter(`putPhoto:${caseId}/${photoId}/${part}`);
      if (this.photoDelay) await new Promise((r) => setTimeout(r, this.photoDelay));
      this.photos.set(`${caseId}/${photoId}/${part}`, { size: blob.size });
      return { fileId: `file-${photoId}-${part}` };
    } finally {
      this.inFlight--;
    }
  }
  async getPhoto() {
    return null;
  }
  async deletePhoto(caseId: string, photoId: string) {
    await this.enter(`deletePhoto:${caseId}/${photoId}`);
    this.photos.delete(`${caseId}/${photoId}/full`);
    this.photos.delete(`${caseId}/${photoId}/thumb`);
  }
  deleteOptions: unknown[] = [];
  async markDeleted(caseId: string, at: number, opts?: unknown) {
    this.deleteOptions.push(opts);
    await this.enter(`markDeleted:${caseId}@${at}`);
    this.cases.set(caseId, { json: '{}', updatedAt: at, deleted: true });
  }
  async putLibrary(json: string) {
    await this.enter('putLibrary');
    this.library = json;
  }
  async getLibrary() {
    return null;
  }

  fail(match: string | ((c: string) => boolean), error: () => Error, times = 1) {
    this.failures.push({ when: typeof match === 'string' ? (c) => c.startsWith(match) : match, error, times });
  }
  count(prefix: string) {
    return this.calls.filter((c) => c.startsWith(prefix)).length;
  }
}

let userId: string;
let n = 0;
let provider: FakeProvider;
let engine: DriveEngine;
let statuses: EngineStatus[];
let timers: { id: number; fn: () => void; ms: number }[];
let online: boolean;
let refreshAuth: ReturnType<typeof vi.fn>;
let clock: number;

function make(over: Partial<EngineDeps> = {}) {
  engine = createDriveEngine({
    db,
    provider,
    refreshAuth: refreshAuth as unknown as () => Promise<unknown>,
    now: () => ++clock,
    isOnline: () => online,
    onStatus: (s) => void statuses.push(s),
    random: () => 1,
    setTimer: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimer: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    listen: false,
    ...over,
  });
  return engine;
}
const last = () => statuses.at(-1)!;
const retryTimers = () => timers.filter((t) => t.ms !== 1_000 && t.ms !== 1_500);

beforeEach(async () => {
  userId = `drive-engine-${++n}`;
  await openUserDb(userId);
  provider = new FakeProvider();
  statuses = [];
  timers = [];
  online = true;
  clock = 10_000_000;
  refreshAuth = vi.fn(async () => undefined);
  make();
  engine.start();
});
afterEach(async () => {
  engine.stop();
  closeUserDb();
  await deleteUserDb(userId);
});

async function seed() {
  await db.cases.bulkPut([mkCase('c1', 5000), mkCase('c2', 6000)]);
  await db.photos.bulkPut([photo('c1', 0), photo('c1', 1), photo('c2', 0)]);
}

describe('a pass', () => {
  it('turns waiting into backed up: the case file FIRST, then the thumbnails, then the full images, then the stamps; a second pass does nothing', async () => {
    await seed();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0, lastError: null });

    // For every case: the case file (the text) first, then the small pictures (thumbnails), and only then the full-size images.
    for (const id of ['c1', 'c2']) {
      const caseAt = provider.calls.indexOf(`putCase:${id}`);
      const thumbAt = provider.calls.flatMap((c, i) => (c.startsWith(`putPhoto:${id}/`) && c.endsWith('/thumb') ? [i] : []));
      const fullAt = provider.calls.flatMap((c, i) => (c.startsWith(`putPhoto:${id}/`) && c.endsWith('/full') ? [i] : []));
      expect(caseAt).toBeGreaterThan(-1);
      expect(thumbAt.length).toBeGreaterThan(0);
      expect(fullAt.length).toBe(thumbAt.length);
      expect(Math.min(...thumbAt)).toBeGreaterThan(caseAt);
      expect(Math.min(...fullAt)).toBeGreaterThan(Math.max(...thumbAt));
    }
    // Thumbnail before full image for each photo.
    expect(provider.calls.indexOf('putPhoto:c1/c1-p0/thumb')).toBeLessThan(provider.calls.indexOf('putPhoto:c1/c1-p0/full'));

    const c1 = (await db.cases.get('c1'))!;
    expect(c1).toMatchObject({ driveSyncedAt: 5000, driveFolderId: 'dir-c1' });
    expect(await photoWithSync(db, 'c1-p0')).toMatchObject({ driveFileId: 'file-c1-p0-full', driveSyncedAt: 1000, driveSig: '100:10:4x3:image/jpeg' });
    expect(provider.library).not.toBeNull();
    expect(await db.kv.get(KV.lastBackupAt)).toBeDefined();

    const before = provider.calls.length;
    await engine.runPass();
    // Nothing is sent, and nothing is asked: the CaseCapture folder was confirmed a moment ago (it is trusted for 3 minutes).
    expect(provider.calls.slice(before)).toEqual([]);
    expect(last().pending).toBe(0);
    // A pass the dentist asked for looks at the CaseCapture folder again.
    await engine.runNow();
    expect(provider.calls.slice(before)).toEqual(['root']);
  });

  it('writes the case file with the full case and its photos\' details (no bookkeeping, no pictures), formatVersion 1', async () => {
    await db.cases.put(mkCase('c1', 5000, { syncId: 'sync-1', countedAt: 77, charge: { cycle: 1, chargedAt: 3, photoHashes: ['a'] }, driveFolderId: 'old', driveSyncedAt: 1 }));
    await db.photos.bulkPut([photo('c1', 1, { hash: 'abc', cover: true }), photo('c1', 0)]);
    await engine.runPass();
    const file = JSON.parse(provider.cases.get('c1')!.json) as CaseBackupFile;
    expect(file).toMatchObject({ formatVersion: 1, kind: 'case' });
    expect(file.case).toMatchObject({ id: 'c1', syncId: 'sync-1', countedAt: 77, charge: { cycle: 1 } });
    expect('driveFolderId' in file.case).toBe(false);
    expect('driveSyncedAt' in file.case).toBe(false);
    expect(file.photos.map((p) => p.id)).toEqual(['c1-p0', 'c1-p1']);
    expect(file.photos[1]).toMatchObject({ hash: 'abc', cover: true, mime: 'image/jpeg', w: 4, h: 3 });
    for (const p of file.photos) {
      expect(Object.keys(p)).not.toEqual(expect.arrayContaining(['blob']));
      expect('blob' in p || 'thumb' in p || 'driveFileId' in p || 'driveSyncedAt' in p || 'driveSig' in p).toBe(false);
    }
  });

  it('a change that only moves or renames a photo updates the case file but does not upload the pictures again', async () => {
    await seed();
    await engine.runPass();
    provider.calls.length = 0;
    await db.photos.update('c1-p0', { category: 'intraoral', updatedAt: 9000 });
    await db.cases.update('c1', { updatedAt: 9000 });
    await engine.runPass();
    expect(provider.count('putPhoto')).toBe(0);
    expect(provider.count('putCase:c1')).toBe(1);
    expect(JSON.parse(provider.cases.get('c1')!.json).photos[0].category).toBe('intraoral');
    // A replaced image is uploaded again.
    provider.calls.length = 0;
    await db.photos.update('c1-p0', { blob: pic(555), updatedAt: 9500 });
    await db.cases.update('c1', { updatedAt: 9500 });
    await engine.runPass();
    expect(provider.count('putPhoto:c1/c1-p0')).toBe(2);
    expect(provider.count('putPhoto:c1/c1-p1')).toBe(0);
  });

  it('a photo that is waiting while its case is not still gets its case backed up', async () => {
    await seed();
    await engine.runPass();
    provider.calls.length = 0;
    await db.photos.update('c2-p0', { updatedAt: 99_999 }); // the case row stays clean
    await engine.refreshPending();
    expect(last().pending).toBe(1);
    await engine.runPass();
    expect(provider.count('putCase:c2')).toBe(1);
    expect(await photoWithSync(db, 'c2-p0')).toMatchObject({ driveSyncedAt: 99_999 });
  });

  it('sends photos at most two at a time', async () => {
    await db.cases.put(mkCase('c1'));
    await db.photos.bulkPut([0, 1, 2, 3, 4, 5].map((i) => photo('c1', i)));
    provider.photoDelay = 5;
    await engine.runPass();
    expect(provider.maxInFlight).toBe(2);
    expect(provider.photos.size).toBe(12);
  });

  it('reports progress as cases done of cases waiting', async () => {
    await seed();
    await engine.runPass();
    const progress = statuses.map((s) => s.progress).filter(Boolean);
    expect(progress[0]).toEqual({ done: 0, total: 2 });
    expect(progress.at(-1)).toEqual({ done: 2, total: 2 });
    expect(last().progress).toBeNull();
  });

  it('trashed cases are backed up too (they can be brought back)', async () => {
    await db.cases.put(mkCase('c1', 5000, { deletedAt: 4000 }));
    await engine.runPass();
    expect(JSON.parse(provider.cases.get('c1')!.json).case.deletedAt).toBe(4000);
  });
});

describe('folders and names', () => {
  it('the case folders are prepared BEFORE its first picture goes up (two pictures at once never both make a folder), and again for every case', async () => {
    await db.cases.put(mkCase('c1'));
    await db.photos.bulkPut([0, 1, 2, 3, 4, 5].map((i) => photo('c1', i)));
    provider.photoDelay = 5;
    await engine.runPass();
    const firstPicture = provider.calls.findIndex((c) => c.startsWith('putPhoto:c1/'));
    expect(provider.calls.indexOf('prepareCase:c1')).toBeGreaterThan(-1);
    expect(provider.calls.indexOf('prepareCase:c1')).toBeLessThan(firstPicture);
    expect(provider.count('prepareCase:c1')).toBe(1);
  });

  it('tells the provider the patient name, the specialty (id and the name in the app language) and a readable name for each picture', async () => {
    await db.cases.put(mkCase('c1', 5000, { patient: { ...mkCase('x').patient, name: ' Ahmed / Mohamed Ali ' } }));
    await db.photos.bulkPut([photo('c1', 1, { category: 'intraoral', name: 'IMG_0042.JPG' }), photo('c1', 0, { category: 'preop', name: 'IMG_0041.JPG' })]);
    await engine.runPass();
    const display = provider.displays.get('c1')!;
    expect(display).toMatchObject({ folderName: 'Ahmed Mohamed Ali', specialtyId: 'endo', specialtyName: getSpecialty('endo').name });
    expect(display.photoNames).toEqual({ 'c1-p0': '01 Pre-op periapical', 'c1-p1': '02 Clinical intraoral photo' });
    expect(provider.displays.get('put:c1')).toEqual(display);
    expect(provider.photoNames.get('c1-p0/full')).toBe('01 Pre-op periapical');
    expect(provider.photoNames.get('c1-p1/full')).toBe('02 Clinical intraoral photo');
    // Thumbnails keep machine names: no readable name is passed for them.
    expect(provider.photoNames.has('c1-p0/thumb')).toBe(false);
  });

  it('a case without a patient name is "Unnamed case <first 6 of its id>"', async () => {
    await db.cases.put(mkCase('abcdef123456', 5000));
    await engine.runPass();
    expect(provider.displays.get('abcdef123456')!.folderName).toBe('Unnamed case abcdef');
  });

  it('a patient renamed on the device reaches the provider on the next backup of that case', async () => {
    await db.cases.put(mkCase('c1', 5000, { patient: { ...mkCase('x').patient, name: 'Ali' } }));
    await engine.runPass();
    await db.cases.update('c1', { patient: { ...mkCase('x').patient, name: 'Ali Hassan' }, updatedAt: 9000 });
    await engine.runPass();
    expect(provider.displays.get('c1')!.folderName).toBe('Ali Hassan');
    expect(provider.count('prepareCase:c1')).toBe(2);
  });

  it('a case deleted for good: its pictures are deleted first, then its note', async () => {
    await db.tombstones.bulkPut([
      { id: 'case:c1', kind: 'case', refId: 'c1', caseId: 'c1', at: 20_000_000 },
      { id: 'photo:p1', kind: 'photo', refId: 'p1', caseId: 'c1', at: 20_000_000 },
      { id: 'photo:p2', kind: 'photo', refId: 'p2', caseId: 'c1', at: 20_000_000 },
    ]);
    await engine.runPass();
    const del = provider.calls.filter((c) => c.startsWith('deletePhoto:') || c.startsWith('markDeleted:'));
    expect(del.at(-1)).toMatch(/^markDeleted:c1@/);
    expect(del.slice(0, 2).sort()).toEqual(['deletePhoto:c1/p1', 'deletePhoto:c1/p2']);
  });

  it('the CaseCapture folder is remembered for Settings (and a renamed root is not a new root)', async () => {
    await engine.runPass();
    expect((await db.kv.get(KV.exportsRoot))?.value).toEqual({ id: 'root-1', link: 'https://drive.google.com/drive/folders/root-1' });
  });
});

describe('an edit during the upload', () => {
  it('stays waiting (the stamp is only written if the case did not change meanwhile) and is uploaded on the next pass', async () => {
    await db.cases.put(mkCase('c1', 5000));
    let edited = false;
    provider.before = async (call) => {
      if (call === 'putCase:c1' && !edited) {
        edited = true;
        await db.cases.update('c1', { updatedAt: 7000 });
      }
    };
    await engine.runPass();
    const row = (await db.cases.get('c1'))!;
    expect(row.updatedAt).toBe(7000);
    expect(row.driveSyncedAt).toBeUndefined();
    expect(last().pending).toBe(1);
    // The first copy is in Drive, the newer one is still waiting.
    expect(provider.cases.get('c1')!.updatedAt).toBe(5000);
    // The edit was made while the pass ran: the next pass follows right when it ends.
    expect(timers.some((t) => t.ms === SEND_AFTER_PASS_MS)).toBe(true);

    await engine.runPass();
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(7000);
    expect(provider.cases.get('c1')!.updatedAt).toBe(7000);
    expect(last().pending).toBe(0);
  });

  it('a photo replaced during its upload is uploaded again (its signature no longer matches)', async () => {
    await db.cases.put(mkCase('c1'));
    await db.photos.put(photo('c1', 0));
    let swapped = false;
    provider.before = async (call) => {
      if (call === 'putPhoto:c1/c1-p0/full' && !swapped) {
        swapped = true;
        await db.photos.update('c1-p0', { blob: pic(999), updatedAt: 20_000 });
        await db.cases.update('c1', { updatedAt: 20_000 });
      }
    };
    await engine.runPass();
    expect((await photoWithSync(db, 'c1-p0'))!.driveSig).not.toBe('999:10:4x3:image/jpeg');
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putPhoto:c1/c1-p0/full')).toBe(1);
    expect((await photoWithSync(db, 'c1-p0'))!.driveSig).toBe('999:10:4x3:image/jpeg');
  });
});

describe('a crash in the middle of a case', () => {
  it('a crash before the case file: no picture is sent either (the text goes first); the next pass resumes without duplicates', async () => {
    await seed();
    provider.fail('putCase:c1', () => new ServerError('boom', 500));
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'server' });
    // Nothing of c1 is up (its text goes before any picture), and it is still waiting.
    expect(provider.calls.some((c) => c.startsWith('putPhoto:c1/'))).toBe(false);
    expect(provider.cases.has('c1')).toBe(false);
    expect((await db.cases.get('c1'))!.driveSyncedAt ?? 0).toBeLessThan(5000);
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId ?? null).toBeNull();

    provider.calls.length = 0;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(provider.count('putCase:c1')).toBe(1);
    expect(provider.count('putPhoto:c1/c1-p0/full')).toBe(1);
    expect(provider.photos.size).toBe(6);
    expect(provider.cases.size).toBe(2);
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId).toBe('file-c1-p0-full');
  });

  it('a crash after the case file, in the middle of the full images: the case file is up and lists every photo; the next pass sends only the full images that are missing', async () => {
    await seed();
    provider.fail('putPhoto:c1/c1-p1/full', () => new ServerError('boom', 500));
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'server' });
    // The case file is in Drive (the other devices can read the case's text) and lists BOTH photos; only one full image is up; the case still waits.
    expect(provider.cases.has('c1')).toBe(true);
    const listed = (JSON.parse(provider.cases.get('c1')!.json) as { photos: { id: string }[] }).photos.map((p) => p.id).sort();
    expect(listed).toEqual(['c1-p0', 'c1-p1']);
    expect(provider.photos.has('c1/c1-p0/full')).toBe(true);
    expect(provider.photos.has('c1/c1-p1/full')).toBe(false);
    // The TEXT is in Drive and is not waiting any more (the case is stamped); the picture that failed is what still waits, and the other case's text went too.
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
    expect(provider.cases.has('c2')).toBe(true);
    expect(last().pending).toBe(1);
    expect((await photoWithSync(db, 'c1-p1'))!.driveFileId ?? null).toBeNull();

    provider.calls.length = 0;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    // c1-p0 is not sent again; c1-p1 is (its thumbnail again, harmlessly, and its full image); the case text is not sent again (it was up already).
    expect(provider.count('putCase:c1')).toBe(0);
    expect(provider.count('putPhoto:c1/c1-p0/')).toBe(0);
    expect(provider.count('putPhoto:c1/c1-p1/full')).toBe(1);
    expect(provider.photos.size).toBe(6);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
  });

  it('THE TEXT FIRST: a picture that keeps failing never holds back the case text, never re-queues it, and never holds back the other cases', async () => {
    await seed();
    // c1's thumbnail upload fails over and over (Drive trouble); c1 is edited (a link, a tick) while its picture is stuck.
    provider.fail('putPhoto:c1/c1-p0/thumb', () => new ServerError('boom', 500), 99);
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'server' });
    // The text of BOTH cases is in Drive and stamped; only c1's pictures wait.
    expect(provider.cases.has('c1')).toBe(true);
    expect(provider.cases.has('c2')).toBe(true);
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: 5000 });
    expect(await db.cases.get('c2')).toMatchObject({ driveSyncedAt: 6000 });
    expect(last().pending).toBe(1);
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId ?? null).toBeNull();

    // The dentist edits the text of c1 on this device: the new version goes up although the pictures still fail.
    await db.cases.update('c1', { updatedAt: 7000 });
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putCase:c1')).toBe(1);
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: 7000 });
    // A retry with nothing new to say about the text does not send the text again.
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putCase:c1')).toBe(0);

    // Drive recovers: the pictures go up, and the case is complete.
    provider.failures.length = 0;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId).toBe('file-c1-p0-full');
  });

  it('a case the provider refuses for good does not hold up the others, and is reported', async () => {
    await seed();
    provider.fail('putCase:c1', () => new ServerError('too big', 413), 99);
    await engine.runPass();
    expect(provider.cases.has('c2')).toBe(true);
    expect(last()).toMatchObject({ phase: 'error', lastError: 'some_cases_failed' });
    expect((await db.cases.get('c1'))!.driveSyncedAt ?? 0).toBeLessThan(5000);
    expect(last().pending).toBe(1);
  });
});

describe('deletions', () => {
  it('are pushed once: a case note flags the case, a photo note deletes its pictures', async () => {
    await seed();
    await engine.runPass();
    provider.calls.length = 0;
    await db.tombstones.bulkPut([
      { id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 20_000_000 },
      { id: 'photo:gone-p1', kind: 'photo', refId: 'gone-p1', caseId: 'gone', at: 20_000_000 },
      { id: 'photo:c1-px', kind: 'photo', refId: 'c1-px', caseId: 'c1', at: 20_000_005 },
    ]);
    await engine.runPass();
    expect(provider.calls.filter((c) => /^(markDeleted|deletePhoto)/.test(c)).sort()).toEqual(['deletePhoto:c1/c1-px', 'deletePhoto:gone/gone-p1', 'markDeleted:gone@20000000']);
    expect((await db.kv.get(KV.lastTombstoneAt))!.value).toBe(20_000_005);
    provider.calls.length = 0;
    await engine.runPass();
    await engine.runPass();
    expect(provider.calls.filter((c) => /^(markDeleted|deletePhoto)/.test(c))).toEqual([]);
  });

  it('notes from before the connection are not pushed', async () => {
    await db.kv.put({ key: KV.lastTombstoneAt, value: 500 });
    await db.tombstones.put({ id: 'case:old', kind: 'case', refId: 'old', caseId: 'old', at: 400 });
    await engine.runPass();
    expect(provider.count('markDeleted')).toBe(0);
  });

  it('a failed push is repeated on the next pass (and nothing is marked as pushed)', async () => {
    await db.tombstones.put({ id: 'case:g', kind: 'case', refId: 'g', caseId: 'g', at: 20_000_000 });
    provider.fail('markDeleted', () => new RateLimited('slow', null));
    await engine.runPass();
    expect((await db.kv.get(KV.lastTombstoneAt))?.value ?? 0).toBeLessThan(20_000_000);
    await engine.runPass();
    expect(provider.count('markDeleted')).toBe(2);
    expect((await db.kv.get(KV.lastTombstoneAt))!.value).toBe(20_000_000);
  });
});

describe('photos that are only placeholders', () => {
  it('a `pending` photo is never uploaded (not the full image, not the thumbnail), is not waiting, but is listed in the case file', async () => {
    await db.cases.put(mkCase('c1'));
    await db.photos.bulkPut([photo('c1', 0, { pending: true }), photo('c1', 1)]);
    await engine.runPass();
    expect(provider.calls.some((c) => c.startsWith('putPhoto:c1/c1-p0'))).toBe(false);
    expect(provider.photos.has('c1/c1-p1/full')).toBe(true);
    const file = JSON.parse(provider.cases.get('c1')!.json) as CaseBackupFile;
    expect(file.photos.map((p) => [p.id, p.pending])).toEqual([['c1-p0', true], ['c1-p1', undefined]]);
    expect(last().pending).toBe(0);
    await engine.runPass();
    expect(provider.calls.some((c) => c.startsWith('putPhoto:c1/c1-p0'))).toBe(false);
  });
});

describe('the library file', () => {
  it('is uploaded when it changed and not otherwise; the Google sign-in keys never count or travel', async () => {
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr Mona' } });
    await db.learned.put({ id: 'f::x', field: 'f', value: 'x', count: 1, lastUsed: 1, custom: false, pinned: false, hidden: false });
    await engine.runPass();
    expect(provider.count('putLibrary')).toBe(1);
    const lib = JSON.parse(provider.library!);
    expect(lib).toMatchObject({ formatVersion: 1, kind: 'library', learned: [{ id: 'f::x' }] });
    expect(lib.kv.map((r: { key: string }) => r.key)).toEqual(['settings']);

    // Tokens and bookkeeping change all the time and must neither trigger an upload nor be inside it.
    await db.kv.put({ key: 'drive.auth', value: { refreshToken: 'SECRET-REFRESH' } });
    await db.kv.put({ key: KV.lastBackupAt, value: 1 });
    await engine.runPass();
    expect(provider.count('putLibrary')).toBe(1);
    expect(provider.library).not.toContain('SECRET-REFRESH');

    await db.pairs.put({ id: 'a||b', a: 'a', b: 'b', count: 2 });
    await engine.runPass();
    expect(provider.count('putLibrary')).toBe(2);
  });
});

describe('problems', () => {
  it('a full Drive stops everything with a sticky state: no retry storm, automatic triggers do nothing, "Back up now" tries again', async () => {
    await seed();
    provider.fail('putPhoto', () => new QuotaExceeded('full'), 999);
    timers = [];
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error_full', nextRetryAt: null });
    expect(retryTimers()).toHaveLength(0);
    const calls = provider.calls.length;

    // Timer, edit and visibility style triggers run a pass: it is skipped.
    await engine.runPass();
    await engine.runPass();
    engine.schedule(10);
    timers.at(-1)!.fn();
    await engine.runPass();
    expect(provider.calls.length).toBe(calls);

    // The dentist freed space and presses the button.
    provider.failures = [];
    await engine.runNow();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(provider.cases.size).toBe(2);
  });

  it('an expired sign-in is renewed ONCE and the pass retried; a second refusal is a sticky "reconnect"', async () => {
    await seed();
    provider.fail('putCase:c1', () => new AuthExpired('expired'), 1);
    await engine.runPass();
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });

    await db.cases.update('c1', { updatedAt: 99_000 });
    provider.fail('putCase', () => new AuthExpired('still no'), 99);
    refreshAuth.mockClear();
    timers = [];
    await engine.runPass();
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ phase: 'error_auth', nextRetryAt: null });
    const calls = provider.calls.length;
    await engine.runPass();
    expect(provider.calls.length).toBe(calls);
    expect(retryTimers()).toHaveLength(0);
  });

  it('when renewing the sign-in itself fails for good the state is error_auth', async () => {
    await seed();
    provider.fail('root', () => new AuthExpired('x'), 1);
    refreshAuth.mockRejectedValueOnce(new AuthExpired('revoked'));
    await engine.runPass();
    expect(last().phase).toBe('error_auth');
  });

  it('offline: nothing is attempted, the state is paused; it resumes when the internet is back', async () => {
    await seed();
    online = false;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'paused_offline' });
    expect(provider.calls).toHaveLength(0);
    online = true;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(provider.cases.size).toBe(2);
  });

  it('losing the connection mid-way pauses and retries with growing, jittered delays', async () => {
    await seed();
    const rnd = vi.fn(() => 1);
    make({ random: rnd });
    engine.start();
    provider.fail('putCase', () => new Offline('down'), 99);
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      await engine.runPass();
      expect(last().phase).toBe('paused_offline');
      delays.push(retryTimers().at(-1)!.ms);
    }
    expect(delays).toEqual([5000, 10_000, 20_000, 40_000]);
    rnd.mockReturnValue(0);
    await engine.runPass();
    expect(retryTimers().at(-1)!.ms).toBe(0.5 * 5000 * 2 ** 4);
    expect(last().nextRetryAt).toBeGreaterThan(clock);
    // It recovers by itself and the waiting time starts over.
    provider.failures = [];
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    provider.fail('putCase', () => new Offline('down'), 1);
    await db.cases.update('c1', { updatedAt: 99_000 });
    rnd.mockReturnValue(1);
    await engine.runPass();
    expect(retryTimers().at(-1)!.ms).toBe(5000);
  });

  it('rate limiting backs off and never retries sooner than Google asked', async () => {
    await seed();
    provider.fail('putCase', () => new RateLimited('slow', 120_000), 1);
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'error', lastError: 'rate_limited' });
    expect(retryTimers().at(-1)!.ms).toBeGreaterThanOrEqual(120_000);
  });
});

describe('stopping', () => {
  it('sign-out cancels a running pass: nothing more is uploaded or stamped and no status is published afterwards', async () => {
    await seed();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    provider.before = async (call) => {
      if (call === 'putPhoto:c1/c1-p0/thumb') await gate;
    };
    const running = engine.runPass();
    await vi.waitFor(() => expect(provider.calls).toContain('putPhoto:c1/c1-p0/thumb'));
    engine.stop();
    const seen = statuses.length;
    release();
    await running;
    // The case text had gone before the thumbnail; nothing after the sign-out: no full image, no second case, no status.
    expect(provider.cases.size).toBe(1);
    expect(provider.calls.some((c) => c.endsWith('/full'))).toBe(false);
    expect(statuses.length).toBe(seen);
    // A pass asked for after stopping does nothing.
    const sent = provider.calls.length;
    await engine.runPass();
    expect(provider.calls.length).toBe(sent);
    expect(timers.filter((t) => t.ms === SEND_QUIET_MS)).toHaveLength(0);
  });

  it('a cancelled provider call is not an error', async () => {
    await seed();
    provider.fail('putCase', () => new Cancelled('x'), 99);
    await engine.runPass();
    expect(last().phase).not.toBe('error');
  });
});

describe('triggers', () => {
  it('a change to a case, a photo or a deletion note schedules a pass in about 1.5 seconds; the engine\'s own stamps do not', async () => {
    await db.cases.put(mkCase('c1'));
    expect(timers.some((t) => t.ms === SEND_QUIET_MS)).toBe(true);
    timers = [];
    await db.cases.update('c1', { patient: { name: 'x', age: '', dob: '', gender: '', cc: '', fileNo: '' } as never });
    expect(timers.some((t) => t.ms === SEND_QUIET_MS)).toBe(true);

    timers = [];
    await db.cases.update('c1', { driveSyncedAt: 5, driveFolderId: 'x' });
    await db.photos.put(photo('c1', 0));
    expect(timers.filter((t) => t.ms === SEND_QUIET_MS)).toHaveLength(1); // only the new photo

    timers = [];
    await db.photos.update('c1-p0', { driveFileId: 'f', driveSig: 's', driveSyncedAt: 1 });
    expect(timers.filter((t) => t.ms === SEND_QUIET_MS)).toHaveLength(0);
    await db.photos.update('c1-p0', { category: 'x' });
    expect(timers.filter((t) => t.ms === SEND_QUIET_MS)).toHaveLength(1);

    timers = [];
    await db.tombstones.put({ id: 'case:z', kind: 'case', refId: 'z', caseId: 'z', at: 1 });
    expect(timers.some((t) => t.ms === SEND_QUIET_MS)).toBe(true);
  });

  it('starts with a pass shortly after start and counts what is waiting at once', async () => {
    expect(timers.some((t) => t.ms === 1_500)).toBe(true);
    make();
    await seed();
    engine.start();
    await vi.waitFor(() => expect(last().pending).toBe(2)); // two cases (the library file is not a case, so it is not counted)
  });

  it('an edit while a pass runs asks for one more pass soon', async () => {
    await db.cases.put(mkCase('c1'));
    provider.before = async (call) => {
      if (call === 'putCase:c1') {
        engine.schedule(0);
        void engine.runPass();
      }
    };
    await engine.runPass();
    expect(timers.some((t) => t.ms === AFTER_ACTIVITY_MS || t.ms === SEND_AFTER_PASS_MS)).toBe(true);
  });
});

describe('the backup folder', () => {
  it('a new (or deleted and re-made) backup folder means everything is uploaded again, and old deletion notes are not pushed', async () => {
    await seed();
    await engine.runPass();
    expect(provider.cases.size).toBe(2);
    provider.cases.clear();
    provider.photos.clear();
    await db.tombstones.put({ id: 'case:old', kind: 'case', refId: 'old', caseId: 'old', at: 10_000_001 });
    await db.kv.put({ key: KV.lastTombstoneAt, value: 10_000_002 });

    make();
    engine.start();
    provider.rootCreated = true;
    await engine.runPass();
    expect(provider.cases.size).toBe(2);
    expect(provider.photos.size).toBe(6);
    expect(provider.count('markDeleted')).toBe(0);
  });
});

describe('the tidy-up of an older Drive folder', () => {
  const done = (d: Partial<TidyResult> = {}): TidyResult => ({ total: 2, done: 2, finished: true, handled: d.finished === false ? 1 : 0, ...d });
  const calls = () => provider.calls;

  it('runs after the root is checked and BEFORE anything is uploaded, in the same pass (under the same lock)', async () => {
    await seed();
    provider.layout = null;
    provider.tidy = async () => {
      provider.calls.push('tidy');
      return done();
    };
    await engine.runPass();
    expect(calls().indexOf('root')).toBeLessThan(calls().indexOf('tidy'));
    expect(calls().indexOf('tidy')).toBeLessThan(calls().indexOf('prepareCase:c1'));
    expect(provider.count('tidy')).toBe(1);
    expect(last()).toMatchObject({ phase: 'idle', tidy: null, lastError: null });
  });

  it('shows "12 of 40" while it works, remembers where it stands in the device-only kv, and clears the progress at the end', async () => {
    provider.layout = null;
    provider.tidy = async (deps) => {
      deps.onProgress({ done: 12, total: 40 });
      deps.onProgress({ done: 13, total: 40 });
      return done({ total: 40, done: 40 });
    };
    await engine.runPass();
    expect(statuses.filter((x) => x.tidy).map((x) => x.tidy)).toEqual([{ done: 12, total: 40 }, { done: 13, total: 40 }]);
    expect(statuses.filter((x) => x.tidy).every((x) => x.phase === 'backing_up')).toBe(true);
    expect(last().tidy).toBeNull();
    expect((await db.kv.get(KV.tidy))?.value).toMatchObject({ done: 40, total: 40, finished: true });
    expect(KV.tidy.startsWith('drive.')).toBe(true);
  });

  it('a few cases per pass: not finished means another pass soon (it carries on where it stopped)', async () => {
    provider.layout = null;
    let looks = 0;
    provider.tidy = async (deps) => {
      looks++;
      expect(deps.limit).toBeGreaterThan(0);
      return done({ total: 40, done: looks === 1 ? 15 : 40, finished: looks > 1 });
    };
    await engine.runPass();
    expect(timers.some((t) => t.ms === 10_000)).toBe(true);
    clock += 1_000;
    await engine.runPass();
    expect(looks).toBe(2);
    clock += 1_000;
    await engine.runPass();
    expect(looks).toBe(2); // finished: no more
  });

  it('a Drive already in the new layout is only looked at (a few listings) when the app starts and then every half hour', async () => {
    let looks = 0;
    provider.tidy = async () => {
      looks++;
      return done();
    };
    await engine.runPass();
    await engine.runPass();
    expect(looks).toBe(1);
    clock += 31 * 60 * 1000;
    await engine.runPass();
    expect(looks).toBe(2);
  });

  it('a hiccup (offline, Google busy, a 500) is waited out quietly: no error is shown, the backup carries on, and the tidy-up resumes later', async () => {
    await seed();
    provider.layout = null;
    let looks = 0;
    provider.tidy = async () => {
      looks++;
      if (looks === 1) throw new RateLimited('slow', 4000);
      if (looks === 2) throw new Offline('x');
      return done();
    };
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', lastError: null, tidy: null });
    expect(provider.count('putCase')).toBe(2);
    expect(statuses.some((x) => x.phase === 'error' || x.phase === 'paused_offline')).toBe(false);
    // Paused for a while: the next pass does not hit the Drive again at once...
    await engine.runPass();
    expect(looks).toBe(1);
    // ... and tries again after the pause (which grows with each hiccup).
    clock += 60_000;
    await engine.runPass();
    expect(looks).toBe(2);
    clock += 10 * 60_000;
    await engine.runPass();
    expect(looks).toBe(3);
    expect(last()).toMatchObject({ phase: 'idle', lastError: null });
  });

  it('an expired sign-in during the tidy-up is renewed once (like any step), then the pass goes on', async () => {
    provider.layout = null;
    let looks = 0;
    provider.tidy = async () => {
      if (looks++ === 0) throw new AuthExpired('x');
      return done();
    };
    await engine.runPass();
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(looks).toBe(2);
    expect(last()).toMatchObject({ phase: 'idle' });
  });

  it('stopping the engine cancels a tidy-up in progress without an error', async () => {
    provider.layout = null;
    provider.tidy = async (deps) => {
      engine.stop();
      deps.check();
      return done();
    };
    await engine.runPass();
    expect(statuses.some((x) => x.phase === 'error')).toBe(false);
  });

  it('names a case it is asked about from the device (patient, specialty, pictures) and one that is not here from its case file', async () => {
    await db.cases.put(mkCase('c1', 5000, { patient: { ...mkCase('x').patient, name: 'On This Device' } }));
    await db.photos.put(photo('c1', 0, { category: 'preop' }));
    let seen: TidyDeps | null = null;
    provider.layout = null;
    provider.tidy = async (deps) => {
      seen = deps;
      return done();
    };
    await engine.runPass();
    const deps = seen!;
    expect(await deps.local('c1')).toMatchObject({ folderName: 'On This Device', specialtyId: 'endo', photoNames: { 'c1-p0': '01 Pre-op periapical' } });
    expect(await deps.local('not-here')).toBeNull();
    const elsewhere = mkCase('c2', 7000, { patient: { ...mkCase('x').patient, name: 'Only In Drive' }, specialty: 'endo' });
    const file = JSON.parse(JSON.stringify(caseBackupFile(elsewhere, [photo('c2', 0, { category: 'postop' })], 1)));
    expect(deps.fromBackup(file)).toMatchObject({ folderName: 'Only In Drive', specialtyId: 'endo', photoNames: { 'c2-p0': '01 Post-op obturation film' } });
    expect(deps.fromBackup({ nonsense: true })).toBeNull();
    expect(deps.fromBackup(null)).toBeNull();
  });

  it('a new backup folder (made in the new layout) is looked at once, not again before the next half hour', async () => {
    let looks = 0;
    provider.rootCreated = true;
    provider.tidy = async () => {
      looks++;
      return done({ total: 0, done: 0 });
    };
    await engine.runPass();
    await engine.runPass();
    expect(looks).toBe(1);
  });
});

describe('a folder deleted by hand in Drive', () => {
  it('when the provider says the case\'s folder was made again, every picture of the case is sent again (the old ones are in the bin) and the stamps are rewritten', async () => {
    await seed();
    await engine.runPass();
    expect(provider.count('putPhoto:c1/')).toBe(4); // 2 pictures x (thumbnail + full image)
    provider.recreate.add('c1');
    await db.cases.update('c1', { updatedAt: 9000 });
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putPhoto:c1/')).toBe(4); // sent again
    expect(provider.count('putPhoto:c2/')).toBe(0); // other cases untouched
    const hint = provider.prepareHints.at(-1) as { hadPictures?: boolean } | undefined;
    expect(hint?.hadPictures).toBe(true);
    expect(await photoWithSync(db, 'c1-p0')).toMatchObject({ driveFileId: 'file-c1-p0-full', driveSyncedAt: 1000, driveSig: '100:10:4x3:image/jpeg' });
    // The next ordinary change does not resend them.
    await db.cases.update('c1', { updatedAt: 9500 });
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putPhoto')).toBe(0);
  });
});

describe('the tidy-up\'s pace and what it knows', () => {
  const done = (d: Partial<TidyResult> = {}): TidyResult => ({ total: 2, done: 2, finished: true, handled: 0, ...d });

  it('after a hiccup the pause is 30 s the first time, doubles, and is never shorter than the Retry-After Google gave', async () => {
    provider.layout = null;
    let looks = 0;
    provider.tidy = async () => {
      looks++;
      throw looks === 3 ? new RateLimited('slow', 20 * 60_000) : new Offline('x');
    };
    const gap = (ms: number) => {
      clock += ms;
    };
    await engine.runPass();
    expect(looks).toBe(1);
    gap(29_000);
    await engine.runPass();
    expect(looks).toBe(1); // still paused: the first pause is 30 s, not 60
    gap(2_000);
    await engine.runPass();
    expect(looks).toBe(2);
    gap(61_000);
    await engine.runPass();
    expect(looks).toBe(3); // the second pause was 60 s
    gap(10 * 60_000);
    await engine.runPass();
    expect(looks).toBe(3); // Google said 20 minutes
    gap(11 * 60_000);
    await engine.runPass();
    expect(looks).toBe(4);
  });

  it('a look that could do nothing (cases waiting for their specialty) is repeated after a few minutes, not every ten seconds', async () => {
    provider.layout = null;
    let looks = 0;
    provider.tidy = async () => {
      looks++;
      return done({ finished: false, handled: 0, done: 0 });
    };
    await engine.runPass();
    expect(timers.some((t) => t.ms === 10_000)).toBe(false);
    clock += 60_000;
    await engine.runPass();
    expect(looks).toBe(1);
    clock += 10 * 60_000;
    await engine.runPass();
    expect(looks).toBe(1); // not before the normal half-hour look
    clock += 25 * 60_000;
    await engine.runPass();
    expect(looks).toBe(2);
  });

  it('a tidy-up that finished a moment ago (remembered on this device) is not looked at again at once after a reload', async () => {
    await db.kv.put({ key: KV.tidy, value: { done: 3, total: 3, finished: true, at: clock } });
    engine.stop();
    make();
    engine.start();
    await new Promise((r) => setTimeout(r, 20));
    let looks = 0;
    provider.tidy = async () => {
      looks++;
      return done();
    };
    await engine.runPass();
    expect(looks).toBe(0);
    clock += 31 * 60_000;
    await engine.runPass();
    expect(looks).toBe(1);
  });

  it('the library is brought in (the restore step) before the tidy-up names anything', async () => {
    const order: string[] = [];
    engine.stop();
    make({
      restore: {
        everyMs: 1,
        onDone: () => void order.push('restore-done'),
      },
    });
    engine.start();
    provider.layout = null;
    provider.tidy = async () => {
      order.push('tidy');
      return done();
    };
    await engine.runPass();
    expect(order).toEqual(['restore-done', 'tidy']);
  });

  it('a case on this device is named from the device only when its copy is not older than the case file in Drive; the specialty is "provisional" while the device does not know it', async () => {
    await db.cases.put(mkCase('c1', 5000, { specialty: 'unknown-custom-specialty-id' }));
    let seen: TidyDeps | null = null;
    provider.layout = null;
    provider.tidy = async (deps) => {
      seen = deps;
      return done();
    };
    await engine.runPass();
    const local = await seen!.local('c1');
    expect(local).toMatchObject({ provisional: true, updatedAt: 5000 });
    const known = mkCase('c2', 7000, { specialty: 'endo' });
    await db.cases.put(known);
    expect(await seen!.local('c2')).toMatchObject({ updatedAt: 7000 });
    expect((await seen!.local('c2'))!.provisional).toBeUndefined();
    const fromFile = seen!.fromBackup(JSON.parse(JSON.stringify(caseBackupFile(mkCase('c3', 9000, { specialty: 'endo' }), [], 1))));
    expect(fromFile).toMatchObject({ updatedAt: 9000 });
  });
});

describe('delete for good with the dentist\'s choice about the Drive folder', () => {
  it('every case of a bulk delete that carries the choice asks the provider to bin its folder; the others do not', async () => {
    await db.tombstones.bulkPut([
      { id: 'case:a', kind: 'case', refId: 'a', caseId: 'a', at: 20_000_000, trashDriveFolder: true },
      { id: 'case:b', kind: 'case', refId: 'b', caseId: 'b', at: 20_000_000, trashDriveFolder: true },
      { id: 'case:c', kind: 'case', refId: 'c', caseId: 'c', at: 20_000_000 },
    ]);
    await engine.runPass();
    expect(provider.count('markDeleted')).toBe(3);
    expect(provider.deleteOptions.filter((o) => (o as { trashFolder?: boolean } | undefined)?.trashFolder === true)).toHaveLength(2);
    expect(provider.deleteOptions.filter((o) => o === undefined)).toHaveLength(1);
  });
});

describe('the folder choice after it was carried out', () => {
  it('is cleared from the deletion note (it is never kept, shared or applied twice)', async () => {
    await db.tombstones.put({ id: 'case:a', kind: 'case', refId: 'a', caseId: 'a', at: 20_000_000, trashDriveFolder: true });
    await engine.runPass();
    expect(provider.deleteOptions).toEqual([{ trashFolder: true }]);
    expect((await db.tombstones.get('case:a'))!.trashDriveFolder).toBeUndefined();
    await db.kv.put({ key: KV.lastTombstoneAt, value: 0 });
    await engine.runPass();
    expect(provider.deleteOptions.filter((o) => o !== undefined)).toHaveLength(1); // not asked again
  });
});

describe('a folder deleted in Drive while the pass runs, or a picture deleted by hand', () => {
  it('when the provider says a folder was found binned while writing, the pictures go up again and the case is NOT marked as backed up until they have', async () => {
    await seed();
    provider.putCaseExtra.push({ recreated: true });
    await engine.runPass();
    const c1 = (await db.cases.get('c1'))!;
    expect(c1.driveSyncedAt).toBe(5000); // the text is in Drive
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId).toBeNull(); // the pictures still wait
    expect(last().pending).toBeGreaterThan(0);
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putPhoto:c1/')).toBe(4); // sent again
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000);
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId).toBe('file-c1-p0-full');
  });

  it('pictures the provider says are missing from Drive are sent again, and only those', async () => {
    await seed();
    await engine.runPass();
    await db.cases.update('c1', { updatedAt: 9000 });
    provider.putCaseExtra.push({ missing: ['c1-p1'] });
    provider.calls.length = 0;
    await engine.runPass();
    expect((provider.putCaseHints.at(-1) as { expectPhotos: { id: string; fileId: string }[] }).expectPhotos.map((e) => e.id).sort()).toEqual(['c1-p0', 'c1-p1']); // what an earlier pass stored (with the file id the device remembers)
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(9000); // the text is stamped, the missing picture still waits
    expect((await photoWithSync(db, 'c1-p1'))!.driveFileId).toBeNull();
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId).toBe('file-c1-p0-full');
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.count('putPhoto:c1/c1-p1')).toBe(2);
    expect(provider.count('putPhoto:c1/c1-p0')).toBe(0);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(9000);
  });

  it('every picture goes up with its content stamp (thumbnail, full image and original), so of two copies the later one is the real one', async () => {
    await db.cases.put(mkCase('c1', 5000));
    await db.photos.put(photo('c1', 0, { updatedAt: 4242, orig: pic(7) }));
    await engine.runPass();
    expect(provider.photoStamps.get('c1-p0/thumb')).toBe(4242);
    expect(provider.photoStamps.get('c1-p0/full')).toBe(4242);
    expect(provider.photoStamps.get('c1-p0/orig')).toBe(4242);
  });
});

describe('R7: a newer case in Drive decides what the pictures are', () => {
  it('pictures reported missing are NOT sent again while Drive holds a newer copy of the case (another device changed it): they come in with that copy', async () => {
    await seed();
    await engine.runPass();
    engine.stop();
    make({ restore: { everyMs: 1 } });
    engine.start();
    // Another device saved a newer copy of c1 meanwhile; this device still has a waiting edit of its own.
    provider.cases.set('c1', { json: provider.cases.get('c1')!.json, updatedAt: 99_999, deleted: false });
    await db.cases.update('c1', { updatedAt: 6000 });
    provider.putCaseExtra.push({ missing: ['c1-p1'], recreated: false });
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.calls).toContain('putCase:c1'); // the pass did reach the case file, which reported the picture missing
    // No re-send: the picture keeps its file id and the case counts as backed up. A re-send would have emptied the id and held the stamp back.
    expect((await photoWithSync(db, 'c1-p1'))!.driveFileId).toBe('file-c1-p1-full');
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(6000);
    provider.calls.length = 0;
    await engine.runPass();
    expect(provider.calls.filter((c) => c.startsWith('putPhoto:c1/'))).toEqual([]);
  });
});

describe('S5: a re-send that is not allowed leaves the case waiting and says so', () => {
  it('after the hourly cap the case is NOT marked as backed up, the picture is not sent again, and the dentist is told some cases could not be backed up', async () => {
    await seed();
    await engine.runPass();
    for (let i = 0; i < 3; i++) {
      await db.cases.update('c1', { updatedAt: 9000 + i });
      provider.putCaseExtra.push({ missing: ['c1-p1'] });
      await engine.runPass(); // reported missing: allowed (1st to 3rd time this hour)
      await engine.runPass(); // the picture goes up again and the case is stamped
      expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(9000 + i);
    }
    await db.cases.update('c1', { updatedAt: 9100 });
    provider.putCaseExtra.push({ missing: ['c1-p1'] });
    provider.calls.length = 0;
    await engine.runPass(); // the fourth time within the hour: not allowed
    expect(provider.calls.filter((c) => c.startsWith('putPhoto:c1/'))).toEqual([]);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(9002); // NOT stamped for 9100
    expect((await photoWithSync(db, 'c1-p1'))!.driveFileId).toBe('file-c1-p1-full'); // untouched
    expect(last().lastError).toBe('some_cases_failed');
    expect(last().pending).toBeGreaterThan(0);
  });
});

describe('a device that cannot open its pictures', () => {
  const driveMarks = (p: PhotoRecord) => [p.driveFileId ?? null, p.driveSig ?? null, p.driveSyncedAt ?? null];
  let stuck = false;
  let asked: string[] = [];
  beforeEach(() => {
    stuck = false;
    asked = [];
    guard.unreadable.clear();
    bindHealth({ check: (r) => void asked.push(r), stuck: () => stuck });
  });
  afterEach(() => {
    bindHealth(null);
    guard.unreadable.clear();
  });

  it('holds the PICTURES of that case, never its text: the text goes up and is stamped; says so in its own state (not offline, no backoff); the other case is backed up; readable again, the pictures go up as always', async () => {
    await seed();
    guard.unreadable.add('c1-p1');
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'paused_pictures', lastError: 'pictures' });
    expect(last().nextRetryAt).not.toBeNull();
    expect(provider.calls.filter((c) => c.startsWith('putPhoto:c1'))).toEqual([]);
    expect(provider.count('putCase:c1')).toBe(1);
    expect(asked).toContain('drive');
    const c1 = (await db.cases.get('c1'))!;
    expect(c1.driveSyncedAt).toBe(5000);
    expect(c1.driveFolderId).toBe('dir-c1');
    for (const id of ['c1-p0', 'c1-p1']) expect(driveMarks((await db.photos.get(id))!)).toEqual([null, null, null]);
    // The other case did not wait for it.
    expect((await db.cases.get('c2'))!.driveSyncedAt).toBe(6000);
    expect(last().pending).toBeGreaterThan(0);
    // The normal rhythm is kept (a retry is scheduled), and it is not a failure: no backoff counted.
    // (A change made while that pass ran asks for one more pass right after it: it is run by hand here, and ends in the same calm state.)
    for (const t of timers.filter((x) => x.ms === SEND_AFTER_PASS_MS)) {
      timers = timers.filter((x) => x !== t);
      t.fn();
    }
    await vi.waitFor(() => expect(timers.some((t) => t.ms === PICTURES_RETRY_MS)).toBe(true));

    guard.unreadable.clear();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0, lastError: null });
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: 5000, driveFolderId: 'dir-c1' });
    expect(await photoWithSync(db, 'c1-p1')).toMatchObject({ driveFileId: 'file-c1-p1-full', driveSyncedAt: 1001, driveSig: '101:11:4x3:image/jpeg' });
  });

  it('a device known to be stuck sends no picture, but every case text goes (also the case that has pictures to send)', async () => {
    await seed();
    await engine.runPass();
    provider.calls.length = 0;
    await db.photos.put(photo('c1', 2)); // a new picture to send
    await db.cases.update('c1', { updatedAt: 9000 });
    await db.cases.update('c2', { updatedAt: 9100 }); // text only: every picture is in Drive already
    stuck = true;
    await engine.runPass();
    expect(last().phase).toBe('paused_pictures');
    expect(provider.calls.filter((c) => c.startsWith('putPhoto'))).toEqual([]);
    expect(provider.count('putCase:c2')).toBe(1);
    expect(provider.count('putCase:c1')).toBe(1);
    expect((await db.cases.get('c2'))!.driveSyncedAt).toBe(9100);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(9000);
    expect(driveMarks((await db.photos.get('c1-p2'))!)).toEqual([null, null, null]);
    stuck = false;
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
    expect(provider.count('putPhoto:c1/c1-p2')).toBe(2);
  });

  it('an upload that finds out the picture cannot be read is a hold, not an offline pause', async () => {
    await seed();
    provider.fail('putPhoto:c1/c1-p0/full', () => new PicturesUnreadable('x'));
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'paused_pictures', lastError: 'pictures' });
    expect(asked).toContain('drive');
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000); // the text went up
    expect((await photoWithSync(db, 'c1-p0'))!.driveFileId ?? null).toBeNull(); // the picture waits
    expect((await db.cases.get('c2'))!.driveSyncedAt).toBe(6000);
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'idle', pending: 0 });
  });

  it('runs again by itself: at once when the device recovers, once after a clean check, never in a loop', async () => {
    await seed();
    stuck = true;
    await engine.runPass();
    expect(last().phase).toBe('paused_pictures');
    timers = [];
    // A check that still finds it stuck changes nothing.
    emitHealth({ state: 'stuck', lastCheckAt: 1 });
    expect(timers).toEqual([]);
    // It recovers: a pass is scheduled soon.
    stuck = false;
    emitHealth({ state: 'ok', lastCheckAt: 2 });
    expect(timers.map((t) => t.ms)).toEqual([AFTER_ACTIVITY_MS]);
    timers = [];
    // Held again (the picture still does not read): a further clean check does not start another pass, and neither does a second one.
    guard.unreadable.add('c1-p0');
    await engine.runPass();
    expect(last().phase).toBe('paused_pictures');
    timers = [];
    emitHealth({ state: 'ok', lastCheckAt: 3 });
    emitHealth({ state: 'ok', lastCheckAt: 4 });
    expect(timers).toEqual([]);
  });

  it('a hiccup (a clean check without a stuck period in between) gives one quick retry, and a backup that is not waiting for pictures is left alone', async () => {
    await seed();
    guard.unreadable.add('c1-p0');
    await engine.runPass();
    timers = [];
    emitHealth({ state: 'ok', lastCheckAt: 5 });
    expect(timers.map((t) => t.ms)).toEqual([AFTER_ACTIVITY_MS]);
    guard.unreadable.clear();
    await engine.runPass();
    expect(last().phase).toBe('idle');
    timers = [];
    emitHealth({ state: 'ok', lastCheckAt: 6 });
    expect(timers).toEqual([]);
  });
});
