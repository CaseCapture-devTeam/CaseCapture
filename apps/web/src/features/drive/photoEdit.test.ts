import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { identityRecipe, type EditRecipe } from '@casecapture/shared';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { photoWithSync } from '@/storage/photoSync';
import { createDriveEngine, type DriveEngine } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { ensureFullPhotos, setFullPhotoSource } from './fullPhotos';
import { runRestore, type RestoreDeps } from './restore';
import { caseBackupFile, origSizeOfSignature, parseCaseBackup, photoSignature } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
let drive: FakeDrive;
let clock: number;

const RECIPE: EditRecipe = {
  ...identityRecipe(),
  rotate90: 1,
  straighten: 2.5,
  crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  brightness: 10,
  annotations: [{ type: 'arrow', id: 'a1', from: { x: 0.1, y: 0.1 }, to: { x: 0.5, y: 0.5 }, color: '#E53935', width: 0.008 }],
};
/** An edited photo: the rendered picture (`blob`) is 100 bytes, the untouched original 300. */
const edited = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => makePhoto(caseId, n, { orig: pic(300), edit: RECIPE, ...over });

beforeEach(async () => {
  userId = `drive-edit-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  clock = 20_000_000;
});
afterEach(async () => {
  setFullPhotoSource(null);
  closeUserDb();
  await deleteUserDb(userId);
});

function engine(): DriveEngine {
  return createDriveEngine({ db, provider: drive, refreshAuth: async () => undefined, now: () => ++clock, isOnline: () => true, onStatus: () => undefined, listen: false });
}
const calls = (prefix: string) => drive.calls.filter((c) => c.startsWith(prefix));

describe('what goes into the case file', () => {
  it('keeps how a photo was edited and what a before/after picture is made of, never the original itself', () => {
    const composite = { kind: 'beforeAfter' as const, leftId: 'c1-p0', rightId: 'c1-p1', layout: { orientation: 'side' as const, divider: true, showLabels: true, beforeLabel: 'Before', afterLabel: 'After', left: { zoom: 1, panX: 0, panY: 0 }, right: { zoom: 2, panX: 0.5, panY: 0 } } };
    const file = caseBackupFile(makeCase('c1'), [edited('c1', 0), makePhoto('c1', 1), makePhoto('c1', 2, { composite })], 1);
    const [a, b, c] = file.photos;
    expect(a!.edit).toEqual(RECIPE);
    expect('orig' in a!).toBe(false);
    expect(a!.sig).toBe(photoSignature(edited('c1', 0)));
    expect(b!.edit).toBeUndefined();
    expect(c!.composite).toEqual(composite);
    expect(JSON.stringify(file)).not.toContain('"orig"');
  });

  it('the signature of an edited photo says its original was sent; a plain photo has the old shape', () => {
    expect(photoSignature(makePhoto('c1', 0))).toBe('100:10:4x3:image/jpeg');
    expect(photoSignature(edited('c1', 0))).toBe('100:10:4x3:image/jpeg:o300');
    expect(origSizeOfSignature('100:10:4x3:image/jpeg:o300')).toBe(300);
    expect(origSizeOfSignature('100:10:4x3:image/jpeg')).toBeUndefined();
    expect(origSizeOfSignature(null)).toBeUndefined();
    // The size of the full image stays the first part (the download check relies on it).
    expect(Number(photoSignature(edited('c1', 0)).split(':')[0])).toBe(100);
  });

  it('reads edit details back tolerantly: a recipe from a newer app is repaired, a damaged one is dropped, the case still opens', () => {
    const file = JSON.parse(JSON.stringify(caseBackupFile(makeCase('c1'), [edited('c1', 0), edited('c1', 1), edited('c1', 2)], 1)));
    file.photos[0].edit.v = 2;
    file.photos[0].edit.hologram = true;
    file.photos[1].edit = 'broken';
    file.photos[2].composite = { kind: 'collage' };
    const parsed = parseCaseBackup(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.photos[0]!.edit).toMatchObject({ v: 1, rotate90: 1, straighten: 2.5 });
    expect('hologram' in parsed.file.photos[0]!.edit!).toBe(false);
    expect(parsed.file.photos[1]!.edit).toBeUndefined();
    expect(parsed.file.photos[2]!.composite).toBeUndefined();
    expect(parsed.file.photos[2]!.edit).toBeDefined();
  });

  it('an old case file (before the editor) restores as before', () => {
    const old = JSON.parse(JSON.stringify(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)));
    expect(parseCaseBackup(old).ok).toBe(true);
    expect('edit' in old.photos[0]).toBe(false);
  });
});

describe('backing up an edited photo', () => {
  it('sends the thumbnail, the picture and the untouched original, once', async () => {
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.put(edited('c1', 0));
    const e = engine();
    e.start();
    try {
      await e.runPass();
      expect(calls('putPhoto:c1/c1-p0/')).toEqual(['putPhoto:c1/c1-p0/thumb', 'putPhoto:c1/c1-p0/full', 'putPhoto:c1/c1-p0/orig']);
      expect(drive.origs.get('c1/c1-p0')?.size).toBe(300);
      expect((await photoWithSync(db, 'c1-p0'))!.driveSig).toBe('100:10:4x3:image/jpeg:o300');
      // The case file (written last) carries the recipe.
      expect(JSON.parse(drive.cases.get('c1')!.json).photos[0].edit.rotate90).toBe(1);

      drive.calls.length = 0;
      await e.runPass();
      expect(calls('putPhoto')).toEqual([]);
    } finally {
      e.stop();
    }
  });

  it('editing again sends the new picture but not the original again; a plain photo never sends one', async () => {
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.bulkPut([edited('c1', 0), makePhoto('c1', 1)]);
    const e = engine();
    e.start();
    try {
      await e.runPass();
      expect(calls('putPhoto:c1/c1-p1/')).toEqual(['putPhoto:c1/c1-p1/thumb', 'putPhoto:c1/c1-p1/full']);
      drive.calls.length = 0;
      // A second edit: another rendered picture, the same original.
      await db.photos.update('c1-p0', { blob: pic(150), thumb: pic(15), updatedAt: 9000 });
      await db.cases.update('c1', { updatedAt: 9000 });
      await e.runPass();
      expect(calls('putPhoto')).toEqual(['putPhoto:c1/c1-p0/thumb', 'putPhoto:c1/c1-p0/full']);
      expect((await photoWithSync(db, 'c1-p0'))!.driveSig).toBe('150:15:4x3:image/jpeg:o300');
    } finally {
      e.stop();
    }
  });

  it('putting a photo back to its original removes the copy of the original from Drive', async () => {
    await db.cases.put(makeCase('c1', 5000));
    await db.photos.put(edited('c1', 0));
    const e = engine();
    e.start();
    try {
      await e.runPass();
      expect(drive.origs.size).toBe(1);
      drive.calls.length = 0;
      const row = (await db.photos.get('c1-p0'))!;
      const { orig: _orig, edit: _edit, ...rest } = row;
      await db.photos.put({ ...rest, blob: pic(300), thumb: pic(30), updatedAt: 9500 });
      await db.cases.update('c1', { updatedAt: 9500 });
      await e.runPass();
      expect(calls('deletePhoto')).toEqual(['deletePhoto:c1/c1-p0:orig']);
      expect(drive.origs.size).toBe(0);
      expect(drive.fulls.get('c1/c1-p0')?.size).toBe(300);
    } finally {
      e.stop();
    }
  });
});

describe('bringing an edited photo back', () => {
  const deps = (): RestoreDeps => ({
    db,
    provider: drive,
    now: () => ++clock,
    check: () => undefined,
    isOpen: () => false,
    labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }),
    placeholder: () => pic(1, 'image/png'),
    onProgress: () => undefined,
  });

  it('the recipe comes with the case at once; the original arrives with the full picture, and nothing is sent back to Drive', async () => {
    drive.seedCase(makeCase('c1', 5000), [edited('c1', 0)]);
    await runRestore(deps(), { confirmed: true, declined: false });
    const back = (await db.photos.get('c1-p0'))!;
    expect(back.pending).toBe(true);
    expect(back.edit).toEqual(RECIPE);
    expect(back.orig).toBeUndefined();
    expect(back.driveSig).toBe('100:10:4x3:image/jpeg:o300');

    setFullPhotoSource({ provider: drive, db, isOnline: () => true });
    await ensureFullPhotos('c1');
    const full = (await db.photos.get('c1-p0'))!;
    expect(full.pending).toBe(false);
    expect(full.blob.size).toBe(100);
    expect(full.orig?.size).toBe(300);
    expect(full.edit).toEqual(RECIPE);
    expect(full.driveSig).toBe(photoSignature(full));
    expect(drive.calls).toContain('getPhoto:c1/c1-p0/orig');

    // The restored copy matches Drive: a backup pass has nothing to send for it.
    const e = engine();
    e.start();
    try {
      drive.calls.length = 0;
      await e.runPass();
      expect(calls('putPhoto')).toEqual([]);
    } finally {
      e.stop();
    }
  });

  it('a plain photo never asks for an original', async () => {
    drive.seedCase(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    await runRestore(deps(), { confirmed: true, declined: false });
    setFullPhotoSource({ provider: drive, db, isOnline: () => true });
    await ensureFullPhotos('c1');
    expect(drive.calls.filter((c) => c.endsWith('/orig'))).toEqual([]);
  });

  it('when the original is missing in Drive the picture stays good, only the edit history is let go', async () => {
    drive.seedCase(makeCase('c1', 5000), [edited('c1', 0)]);
    drive.origs.clear();
    await runRestore(deps(), { confirmed: true, declined: false });
    setFullPhotoSource({ provider: drive, db, isOnline: () => true });
    await ensureFullPhotos('c1');
    const full = (await db.photos.get('c1-p0'))!;
    expect(full.pending).toBe(false);
    expect(full.blob.size).toBe(100);
    expect(full.orig).toBeUndefined();
    expect(full.edit).toBeUndefined();
  });

  it('a damaged original (wrong size) is not accepted', async () => {
    drive.seedCase(makeCase('c1', 5000), [edited('c1', 0)]);
    drive.origs.set('c1/c1-p0', pic(7));
    await runRestore(deps(), { confirmed: true, declined: false });
    setFullPhotoSource({ provider: drive, db, isOnline: () => true });
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'failed' });
    expect((await db.photos.get('c1-p0'))!.pending).toBe(true);
  });

  it('a photo another device edited replaces the plain picture here, as a preview with its recipe, and the old original is dropped', async () => {
    const plain = makePhoto('c1', 0);
    await db.cases.put(makeCase('c1', 4000, { driveSyncedAt: 4000 }));
    await db.photos.put({ ...plain, driveFileId: 'file-c1-p0-full', driveSyncedAt: 1000, driveSig: photoSignature(plain), orig: undefined });
    // On the other device the photo was edited (newer, different picture, with an original).
    const theirs = edited('c1', 0, { blob: pic(222), thumb: pic(22), updatedAt: 6000 });
    drive.seedCase(makeCase('c1', 6000), [theirs]);
    await runRestore(deps(), { confirmed: true, declined: false });
    const row = (await db.photos.get('c1-p0'))!;
    expect(row.pending).toBe(true);
    expect(row.edit).toEqual(RECIPE);
    expect(row.orig).toBeUndefined();
    expect(row.driveSig).toBe('222:22:4x3:image/jpeg:o300');
  });
});
