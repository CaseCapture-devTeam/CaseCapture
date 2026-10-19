import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { duplicateCase } from '@/features/cases/repo';
import { generateFiles } from '@/features/export/generate';
import { hashPhotos } from '@/features/photos/dhash';
import { replacePhotoImage } from '@/features/photos/service';
import { getSpecialty } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { bindHealth } from '@/features/photos/health/signal';
import { createDriveEngine, type DriveEngine } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import {
  BACKGROUND_CASES_PER_SESSION,
  FullPhotosError,
  backgroundDownloadAllowed,
  casesWithPendingPhotos,
  downloadPendingInBackground,
  nextBackgroundRetryMs,
  ensureAllFullPhotos,
  ensureFullPhotos,
  pendingPhotosOf,
  resetBackgroundSession,
  setFullPhotoSource,
} from './fullPhotos';
import { AuthExpired, Offline } from './provider';
import { photoSignature } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;
let refreshAuth: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  userId = `drive-full-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  online = true;
  refreshAuth = vi.fn(async () => undefined);
  resetBackgroundSession();
  setFullPhotoSource({ provider: drive, db, isOnline: () => online, refreshAuth: refreshAuth as unknown as () => Promise<unknown> });
});
afterEach(async () => {
  setFullPhotoSource(null);
  closeUserDb();
  await deleteUserDb(userId);
});

/** A case as a restore leaves it: the thumbnail stands in for the full image; Drive holds the full ones. */
async function seedPending(caseId = 'c1', count = 2, updatedAt = 5000) {
  await db.cases.put(makeCase(caseId, updatedAt, { driveSyncedAt: updatedAt }));
  const rows: PhotoRecord[] = [];
  for (let i = 0; i < count; i++) {
    const full = makePhoto(caseId, i);
    drive.fulls.set(`${caseId}/${full.id}`, full.blob);
    rows.push({ ...full, blob: full.thumb, pending: true, driveFileId: null, driveSyncedAt: 1000 + i, driveSig: photoSignature(full) });
  }
  await db.photos.bulkPut(rows);
}

describe('ensureFullPhotos', () => {
  it('is not held back by a device that cannot open its pictures: the images come from Drive, and a refused write fails the call cleanly (that picture stays as it was) and the call can be repeated', async () => {
    await seedPending('c1', 2);
    const asked: string[] = [];
    bindHealth({ check: (r) => void asked.push(r), stuck: () => true });
    const spy = vi.spyOn(db.photos, 'put').mockRejectedValueOnce(new DOMException('The blob could not be read', 'UnknownError'));
    try {
      await expect(ensureFullPhotos('c1')).rejects.toThrow();
      // The picture whose write was refused is untouched (its thumbnail still stands in); the other one, which was written on its own, is done.
      expect((await db.photos.where('caseId').equals('c1').toArray()).filter((p) => p.pending)).toHaveLength(1);
      await ensureFullPhotos('c1');
      expect((await db.photos.where('caseId').equals('c1').toArray()).every((p) => !p.pending)).toBe(true);
    } finally {
      spy.mockRestore();
      bindHealth(null);
    }
    expect(asked).toEqual([]);
  });

  it('downloads the real images: blob replaced, pending cleared; no new stamp, no edit, nothing to back up', async () => {
    await seedPending('c1', 2);
    const progress: [number, number][] = [];
    await ensureFullPhotos('c1', { onProgress: (d, t) => void progress.push([d, t]) });

    const photos = (await db.photos.where('caseId').equals('c1').sortBy('order')) as PhotoRecord[];
    expect(photos.map((p) => [p.pending, (p.blob as unknown as { size: number }).size])).toEqual([[false, 100], [false, 101]]);
    // The fingerprint, the stamps and the case are untouched: it is not an edit.
    expect(photos[0]).toMatchObject({ hash: '0000000000000000', updatedAt: 1000, driveSyncedAt: 1000, driveFileId: 'file-c1-p0-full', driveSig: '100:10:4x3:image/jpeg' });
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 5000, driveSyncedAt: 5000 });
    expect(progress[0]).toEqual([0, 2]);
    expect(progress.at(-1)).toEqual([2, 2]);

    // The upload engine has nothing to send for it.
    const engine: DriveEngine = createDriveEngine({ db, provider: drive, refreshAuth: async () => undefined, now: () => 20_000_000, isOnline: () => true, onStatus: () => undefined, listen: false });
    engine.start();
    try {
      // (No case is waiting: the case and its photos are not. The library file is not a case and is not counted.)
      await engine.refreshPending();
      expect(engine.status().pending).toBe(0);
      await engine.runPass();
      expect(drive.count('putPhoto')).toBe(0);
      expect(drive.count('putCase')).toBe(0);
    } finally {
      engine.stop();
    }
  });

  it('does nothing (no network) when nothing is pending', async () => {
    await db.cases.put(makeCase('c1'));
    await db.photos.put(makePhoto('c1', 0));
    await ensureFullPhotos('c1');
    expect(drive.calls).toEqual([]);
  });

  it('offline: stops with a clear reason and changes nothing', async () => {
    await seedPending();
    online = false;
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ name: 'FullPhotosError', reason: 'offline', count: 2 });
    expect(drive.calls).toEqual([]);
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(2);
  });

  it('Drive not connected (no source): a clear reason', async () => {
    await seedPending();
    setFullPhotoSource(null);
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'not_connected' });
  });

  it('a connection that drops half way keeps what was downloaded; the next call carries on with the rest only', async () => {
    await seedPending('c1', 3);
    drive.fail('getPhoto:c1/c1-p1/full', () => new Offline('down'));
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'offline' });
    const left = (await pendingPhotosOf(db, 'c1')).map((p) => p.id).sort();
    expect(left).toContain('c1-p1');
    expect(left).not.toContain('c1-p0');

    drive.calls.length = 0;
    await ensureFullPhotos('c1');
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(0);
    expect(drive.count('getPhoto:c1/c1-p0')).toBe(0);
  });

  it('an image that is no longer in Drive: the others are completed, then it stops saying how many are missing', async () => {
    await seedPending('c1', 3);
    drive.fulls.delete('c1/c1-p1');
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'missing', count: 1 });
    expect((await pendingPhotosOf(db, 'c1')).map((p) => p.id)).toEqual(['c1-p1']);
  });

  it('a download that is not the image the case file describes (cut short) is never accepted as the full image', async () => {
    await seedPending('c1', 2);
    drive.fulls.set('c1/c1-p1', pic(37)); // Drive's case file says 101 bytes
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'failed', count: 1 });
    const left = await pendingPhotosOf(db, 'c1');
    expect(left.map((p) => p.id)).toEqual(['c1-p1']);
    expect((left[0]!.blob as unknown as { size: number }).size).toBe(11); // still the thumbnail
    // Once Drive has the right one, it completes.
    drive.fulls.set('c1/c1-p1', pic(101));
    await ensureFullPhotos('c1');
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(0);
  });

  it('a refused sign-in is renewed once and the download goes on; a second refusal is reported', async () => {
    await seedPending('c1', 1);
    drive.fail('getPhoto', () => new AuthExpired('no'), 1);
    await ensureFullPhotos('c1');
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(0);

    await seedPending('c2', 1);
    drive.fail('getPhoto', () => new AuthExpired('no'), 99);
    await expect(ensureFullPhotos('c2')).rejects.toMatchObject({ reason: 'auth' });
  });

  it('two callers at once (the editor and the export button) share ONE download', async () => {
    await seedPending('c1', 2);
    drive.delay = 3;
    await Promise.all([ensureFullPhotos('c1'), ensureFullPhotos('c1')]);
    expect(drive.count('getPhoto:c1/c1-p0/full')).toBe(1);
    expect(drive.count('listPhotoFiles')).toBe(1);
  });

  it('only the asked-for photos can be fetched', async () => {
    await seedPending('c1', 3);
    await ensureFullPhotos('c1', { photoIds: ['c1-p2'] });
    expect((await pendingPhotosOf(db, 'c1')).map((p) => p.id).sort()).toEqual(['c1-p0', 'c1-p1']);
  });

  it('a photo the dentist replaced meanwhile (no longer pending) is never overwritten', async () => {
    await seedPending('c1', 1);
    drive.before = async (call) => {
      if (call.startsWith('getPhoto')) await db.photos.update('c1-p0', { blob: pic(777), pending: false });
    };
    await ensureFullPhotos('c1');
    expect(((await db.photos.get('c1-p0'))!.blob as unknown as { size: number }).size).toBe(777);
  });

  it('with a stand-in thumbnail the signature Drive gave is kept (the stand-in must never be described as Drive\'s copy)', async () => {
    await seedPending('c1', 1);
    await db.photos.update('c1-p0', { thumbPlaceholder: true });
    await ensureFullPhotos('c1');
    expect(await db.photos.get('c1-p0')).toMatchObject({ thumbPlaceholder: true, driveSig: '100:10:4x3:image/jpeg', pending: false });
  });

  it('works with a provider that cannot index pictures (the file id stays unknown, so the photo is sent again once)', async () => {
    await seedPending('c1', 1);
    drive.listPhotoFiles = undefined;
    await ensureFullPhotos('c1');
    expect(await db.photos.get('c1-p0')).toMatchObject({ pending: false, driveFileId: null });
  });
});

describe('the gate really waits', () => {
  it('stays unresolved while the download is slow, and the photos are still pending until it ends', async () => {
    await seedPending('c1', 1);
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    drive.before = async (call) => {
      if (call.startsWith('getPhoto')) await hold;
    };
    let finished = false;
    const gate = ensureFullPhotos('c1').then(() => (finished = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(finished).toBe(false);
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(1);
    release();
    await gate;
    expect(finished).toBe(true);
    expect(await pendingPhotosOf(db, 'c1')).toHaveLength(0);
  });

  it('a file is never built from small previews', async () => {
    const c = makeCase('c1');
    const pending = [makePhoto('c1', 0, { pending: true })];
    await expect(generateFiles(c, getSpecialty('endo'), pending, { formats: ['pdf'] })).rejects.toBeInstanceOf(FullPhotosError);
  });
});

describe('duplicate', () => {
  it('copies a case whose photos were previews only after fetching the real images; the copy is complete and unknown to Drive', async () => {
    await seedPending('c1', 2);
    const copyId = (await duplicateCase('c1'))!;
    const copies = (await db.photos.where('caseId').equals(copyId).sortBy('order')) as PhotoRecord[];
    expect(copies).toHaveLength(2);
    expect(copies.every((p) => !p.pending && (p.blob as unknown as { size: number }).size >= 100)).toBe(true);
    expect(copies.every((p) => p.driveFileId === null && p.driveSig === null)).toBe(true);
  });

  it('offline: refuses with the reason and creates nothing', async () => {
    await seedPending('c1', 1);
    online = false;
    await expect(duplicateCase('c1')).rejects.toBeInstanceOf(FullPhotosError);
    expect(await db.cases.count()).toBe(1);
  });

  it('"use as template" has no photos, so it needs none', async () => {
    await seedPending('c1', 1);
    online = false;
    expect(await duplicateCase('c1', true)).toBeTruthy();
  });
});

describe('everything else that reads the image', () => {
  it('the fingerprint check uses the stored hash, never the stand-in; a photo with no hash and a stand-in is not judged', async () => {
    const rows = [
      { ...makePhoto('c1', 0, { hash: 'abcdefabcdefabcd', pending: true }), thumb: pic(1, 'image/png') },
      { ...makePhoto('c1', 1, { hash: undefined, thumbPlaceholder: true, pending: true }), thumb: pic(1, 'image/png') },
    ];
    expect(await hashPhotos(rows)).toEqual(['abcdefabcdefabcd']);
  });

  it('replacing a photo\'s image makes it complete (no longer pending)', async () => {
    await seedPending('c1', 1);
    await replacePhotoImage('c1-p0', pic(900), pic(90), 4, 3, 'image/jpeg');
    expect(await db.photos.get('c1-p0')).toMatchObject({ pending: false, thumbPlaceholder: false });
  });

  it('the whole-device gate (used by the .ccbackup export) fetches every case with progress', async () => {
    await seedPending('c1', 2);
    await seedPending('c2', 1);
    expect([...(await casesWithPendingPhotos(db)).entries()].sort()).toEqual([['c1', 2], ['c2', 1]]);
    const progress: number[] = [];
    await ensureAllFullPhotos((done) => void progress.push(done));
    expect(Math.max(...progress)).toBe(3);
    expect((await casesWithPendingPhotos(db)).size).toBe(0);
  });
});

describe('slowly, in the background', () => {
  const idle = async () => undefined;

  it('on an unmetered connection, the most recently updated cases first, one at a time', async () => {
    await seedPending('old', 1, 1000);
    await seedPending('new', 1, 9000);
    expect(await downloadPendingInBackground({ connection: { type: 'wifi' }, idle })).toBe(2);
    expect(drive.calls.filter((c) => c.startsWith('getPhoto')).map((c) => c.split(':')[1]!.split('/')[0])).toEqual(['new', 'old']);
  });

  it('not on mobile data or with data saving on; unknown (no Network Information API) counts as allowed', async () => {
    expect(backgroundDownloadAllowed({ type: 'cellular' })).toBe(false);
    expect(backgroundDownloadAllowed({ saveData: true })).toBe(false);
    expect(backgroundDownloadAllowed({ type: 'wifi' })).toBe(true);
    expect(backgroundDownloadAllowed(undefined)).toBe(true);
    await seedPending('c1', 1);
    expect(await downloadPendingInBackground({ connection: { type: 'cellular' }, idle })).toBe(0);
    expect(drive.calls).toEqual([]);
  });

  it('at most five cases per session; a case open in the editor is left to the editor', async () => {
    for (let i = 0; i < 7; i++) await seedPending(`k${i}`, 1, 1000 + i);
    expect(await downloadPendingInBackground({ connection: null, idle, skip: (id) => id === 'k6' })).toBe(BACKGROUND_CASES_PER_SESSION);
    expect((await casesWithPendingPhotos(db)).size).toBe(2);
    expect(await db.photos.where('caseId').equals('k6').filter((p) => !!p.pending).count()).toBe(1);
    // A second call in the same session adds nothing.
    expect(await downloadPendingInBackground({ connection: null, idle })).toBe(0);
  });

  it('stops quietly when offline, and never throws', async () => {
    await seedPending('c1', 1);
    drive.fail('getPhoto', () => new Offline('down'), 99);
    await expect(downloadPendingInBackground({ connection: null, idle })).resolves.toBe(0);
  });

  it('big files the other device has not sent yet: the case is tried again after 15 s, then 45 s (and the other cases are not held up); once they are there it is fetched', async () => {
    await seedPending('late', 1, 9000);
    await seedPending('ready', 1, 5000);
    drive.fulls.delete('late/late-p0'); // the other device sent the case file and thumbnails first
    const t0 = 50_000_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0);
    try {
      // The first round: 'late' finds nothing, 'ready' is fetched anyway.
      expect(await downloadPendingInBackground({ connection: null, idle })).toBe(1);
      expect(await db.photos.get('ready-p0')).toMatchObject({ pending: false });
      expect(await db.photos.get('late-p0')).toMatchObject({ pending: true });
      expect(nextBackgroundRetryMs(t0)).toBe(15_000);
      // Too early: nothing is asked.
      now.mockReturnValue(t0 + 5_000);
      const asked = drive.calls.length;
      expect(await downloadPendingInBackground({ connection: null, idle })).toBe(0);
      expect(drive.calls.length).toBe(asked);
      // After 15 s it asks again; still nothing there: the next wait is 45 s.
      now.mockReturnValue(t0 + 16_000);
      expect(await downloadPendingInBackground({ connection: null, idle })).toBe(0);
      expect(nextBackgroundRetryMs(t0 + 16_000)).toBe(45_000);
      // The big file lands; after the wait it is fetched, and nothing is left to retry.
      drive.fulls.set('late/late-p0', makePhoto('late', 0).blob);
      now.mockReturnValue(t0 + 16_000 + 46_000);
      expect(await downloadPendingInBackground({ connection: null, idle })).toBe(1);
      expect(await db.photos.get('late-p0')).toMatchObject({ pending: false });
      expect(nextBackgroundRetryMs(t0 + 100_000)).toBeNull();
    } finally {
      now.mockRestore();
    }
  });
});
