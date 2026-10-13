import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { FullPhotosError, ensureFullPhotos, setFullPhotoSource } from './fullPhotos';
import { runRestore } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * A device that reads a case between the other device's case file and its full-size images (the sender now puts the thumbnails and the case file first, the big
 * files after): it shows the thumbnail, keeps the photo `pending`, fetches the full image on a later look, and NEVER concludes the photo was deleted. A photo that the
 * case file lists is a photo; whether its big file is in Drive yet changes nothing about that.
 */
let userId: string;
let n = 0;
let drive: FakeDrive;
let clock: number;

const look = () =>
  runRestore(
    { db, provider: drive, now: () => ++clock, check: () => undefined, isOpen: () => false, labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }), placeholder: () => pic(1, 'image/png'), onProgress: () => undefined },
    { confirmed: true, declined: false },
  );
const photosOf = async (caseId: string): Promise<PhotoRecord[]> => (await db.photos.where('caseId').equals(caseId).toArray()).sort((a, b) => a.order - b.order);

beforeEach(async () => {
  userId = `drive-partial-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  clock = 10_000_000;
  setFullPhotoSource({ provider: drive, db, isOnline: () => true });
});
afterEach(async () => {
  setFullPhotoSource(null);
  closeUserDb();
  await deleteUserDb(userId);
});

/** The sender's state after its case file and thumbnails, before its full images: the case file lists the photos, only the thumbnails are in Drive. */
function senderBetweenCaseFileAndFullImages(photos: PhotoRecord[], updatedAt = 5000) {
  drive.seedCase(makeCase('c1', updatedAt), photos, { withImages: false });
  for (const p of photos) drive.thumbs.set(`c1/${p.id}`, p.thumb);
}

describe('a look between the case file and the full images', () => {
  it('a new photo: the thumbnail is shown, the photo is pending, and it is still there after more looks (never taken for deleted)', async () => {
    const photo = makePhoto('c1', 0);
    senderBetweenCaseFileAndFullImages([photo]);
    const first = await look();
    expect(first).toMatchObject({ restored: 1, added: 1, unreadable: 0 });
    let rows = await photosOf('c1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: photo.id, pending: true, driveSyncedAt: 1000 });
    expect(rows[0]!.blob).toEqual(photo.thumb); // the thumbnail stands in for the image
    expect(rows[0]!.thumb).toEqual(photo.thumb);
    expect(rows[0]!.thumbPlaceholder).toBeUndefined(); // a real thumbnail, not a stand-in

    // Looking again and again while the big file is not there: nothing is removed, nothing is sent, the case is simply up to date.
    for (let i = 0; i < 3; i++) {
      const again = await look();
      expect(again).toMatchObject({ restored: 0, removed: 0, conflicts: 0 });
      rows = await photosOf('c1');
      expect(rows.map((p) => [p.id, p.pending])).toEqual([[photo.id, true]]);
    }
    expect(drive.calls.some((c) => c.startsWith('putPhoto') || c.startsWith('deletePhoto') || c.startsWith('putCase'))).toBe(false);
  });

  it('the full image is asked for before it is there: it says "missing", the photo stays pending and stays in the case; once it is in Drive a later ask fetches it', async () => {
    const photo = makePhoto('c1', 0);
    senderBetweenCaseFileAndFullImages([photo]);
    await look();
    await expect(ensureFullPhotos('c1')).rejects.toMatchObject({ reason: 'missing' } satisfies Partial<FullPhotosError>);
    let row = (await photosOf('c1'))[0]!;
    expect(row.pending).toBe(true);
    expect(row.blob).toEqual(photo.thumb);

    // The sender's big file lands.
    drive.fulls.set(`c1/${photo.id}`, photo.blob);
    await ensureFullPhotos('c1');
    row = (await photosOf('c1'))[0]!;
    expect(row.pending).toBeFalsy();
    expect(row.blob).toEqual(photo.blob);
    // ...and a look after that finds nothing to do.
    expect(await look()).toMatchObject({ restored: 0, removed: 0 });
    expect((await photosOf('c1'))[0]!.blob).toEqual(photo.blob);
  });

  it('a photo this device already holds is not lost when the case file is read before the sender finished: a text change brings the text and keeps the photo (and its full image)', async () => {
    const photo = makePhoto('c1', 0);
    // This device holds the case as it was (with its full image), matching Drive.
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    await db.photos.put({ ...photo, driveFileId: 'f', driveSyncedAt: 1000, driveSig: `${photo.blob.size}:${photo.thumb.size}:${photo.w}x${photo.h}:${photo.mime}` });
    // The sender saved a text change and added a SECOND photo: its case file and thumbnails are up, the full images are not.
    const second = makePhoto('c1', 1);
    drive.seedCase(makeCase('c1', 6000, { patient: { ...makeCase('x').patient, name: 'New name' } }), [photo, second], { withImages: false });
    drive.thumbs.set(`c1/${photo.id}`, photo.thumb);
    drive.thumbs.set(`c1/${second.id}`, second.thumb);
    expect(await look()).toMatchObject({ restored: 1, removed: 0 });
    expect((await db.cases.get('c1'))!.patient.name).toBe('New name');
    const rows = await photosOf('c1');
    expect(rows.map((p) => [p.id, !!p.pending])).toEqual([
      [photo.id, false], // the one it had, with its own full image
      [second.id, true], // the new one: the thumbnail now, the big file later
    ]);
    expect(rows[0]!.blob).toEqual(photo.blob);
  });

  it('an edited photo (same file, new picture): the new thumbnail is shown at once; the old big file in Drive is not taken for the new one; the new one comes when it is there', async () => {
    const old = makePhoto('c1', 0);
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    await db.photos.put({ ...old, driveFileId: 'f', driveSyncedAt: 1000, driveSig: `${old.blob.size}:${old.thumb.size}:${old.w}x${old.h}:${old.mime}` });
    // The sender edited the picture: other sizes and a later stamp. Its thumbnail and case file are up; Drive still holds the OLD big file.
    const edited = { ...old, blob: pic(777), thumb: pic(33), updatedAt: 2000 };
    drive.seedCase(makeCase('c1', 6000), [edited], { withImages: false });
    drive.thumbs.set(`c1/${edited.id}`, edited.thumb);
    drive.fulls.set(`c1/${old.id}`, old.blob);
    expect(await look()).toMatchObject({ restored: 1 });
    let row = (await photosOf('c1'))[0]!;
    expect(row).toMatchObject({ pending: true });
    expect(row.blob).toEqual(edited.thumb);
    // The old big file is the wrong size for the new picture: refused, the photo stays pending (and in the case).
    await expect(ensureFullPhotos('c1')).rejects.toBeInstanceOf(FullPhotosError);
    row = (await photosOf('c1'))[0]!;
    expect(row.pending).toBe(true);
    // The new big file lands.
    drive.fulls.set(`c1/${edited.id}`, edited.blob);
    await ensureFullPhotos('c1');
    row = (await photosOf('c1'))[0]!;
    expect(row.pending).toBeFalsy();
    expect(row.blob).toEqual(edited.blob);
  });

  it('a photo the case file no longer lists IS removed (deleted on the other device and unchanged here): the rule that decides it is the case file\'s list, nothing else', async () => {
    const a = makePhoto('c1', 0);
    const b = makePhoto('c1', 1);
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    await db.photos.bulkPut([a, b].map((p) => ({ ...p, driveFileId: `f-${p.id}`, driveSyncedAt: 1000 + p.order, driveSig: `${p.blob.size}:${p.thumb.size}:${p.w}x${p.h}:${p.mime}` })));
    drive.seedCase(makeCase('c1', 6000), [a], { withImages: true });
    await look();
    expect((await photosOf('c1')).map((p) => p.id)).toEqual([a.id]);
  });
});
