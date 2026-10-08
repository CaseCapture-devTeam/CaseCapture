import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { hasFreshTiny, thumbKey } from '@/features/photos/tiny';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { mergePhoto } from '@/storage/merge';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { runRestore, type RestoreDeps } from './restore';
import { caseBackupFile, parseCaseBackup, photoSignature } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The display copy of a thumbnail is device-only: it must never be written to Drive, never come in from a file, and a restore must keep or drop the local one for the right reason. */

const MARK = 'TINYMARKER';
const withTiny = (p: PhotoRecord): PhotoRecord => ({ ...p, tiny: new TextEncoder().encode(MARK).buffer as ArrayBuffer, tinyType: 'image/jpeg', tinyOf: thumbKey(p) });

describe('what is written to Google Drive', () => {
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', updatedAt: 5000, createdAt: 1, charge: null };

  it('the case file has no display copy, and its signature does not depend on it', () => {
    const plain = makePhoto('c1', 0);
    const file = caseBackupFile(c, [withTiny(plain), withTiny(makePhoto('c1', 1, { pending: true, driveSig: 'sigX' }))], 1);
    const text = JSON.stringify(file);
    expect(text).not.toContain('tiny');
    expect(text).not.toContain(MARK);
    expect(file.photos[0]!.sig).toBe(photoSignature(plain));
    expect(file.photos[1]!.sig).toBe('sigX');
    // the same file as without a copy
    expect(file).toEqual(caseBackupFile(c, [plain, makePhoto('c1', 1, { pending: true, driveSig: 'sigX' })], 1));
  });

  it('a file that carries one anyway (hand-edited, or from another build) is read without it', () => {
    const file = JSON.parse(JSON.stringify(caseBackupFile(c, [makePhoto('c1', 0)], 1)));
    Object.assign(file.photos[0], { tiny: 'AAAA', tinyType: 'image/jpeg', tinyOf: '1:2:3' });
    const parsed = parseCaseBackup(file);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(Object.keys(parsed.file.photos[0]!).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });
});

describe('merging a photo from somewhere else', () => {
  const mine = withTiny(makePhoto('c1', 0));

  it('a newer copy of the details keeps the copy of the same thumbnail', () => {
    const merged = mergePhoto(mine, { ...mine, name: 'renamed.jpg', updatedAt: (mine.updatedAt ?? 0) + 10 });
    expect(merged?.name).toBe('renamed.jpg');
    expect(hasFreshTiny(merged!)).toBe(true);
  });

  it('a full image replacing a preview brings its own thumbnail: the old copy is dropped', () => {
    const preview = withTiny(makePhoto('c1', 0, { pending: true }));
    const merged = mergePhoto(preview, { ...makePhoto('c1', 0), thumb: pic(77), pending: false });
    expect(merged?.thumb.size).toBe(77);
    expect(merged && Object.keys(merged).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });
});

describe('a Google Drive restore', () => {
  let userId: string;
  let n = 0;
  let drive: FakeDrive;
  let clock: number;
  beforeEach(async () => {
    userId = `drive-tiny-${++n}`;
    await openUserDb(userId);
    drive = new FakeDrive();
    clock = 10_000_000;
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });
  const deps = (): RestoreDeps => ({
    db,
    provider: drive,
    now: () => ++clock,
    check: () => undefined,
    isOpen: () => false,
    labels: () => ({ fromOtherDevice: 'Copy', replacedHere: 'Replaced' }),
    placeholder: () => pic(1, 'image/png'),
    newId: () => 'made-up-id',
    onProgress: () => undefined,
  });
  const restore = () => runRestore(deps(), { confirmed: true, declined: false });
  const synced = (p: PhotoRecord): PhotoRecord => ({ ...p, driveFileId: `file-${p.id}`, driveSyncedAt: p.updatedAt ?? 0, driveSig: photoSignature(p) });

  it('a photo that is new here comes without any copy, even from a file that names one', async () => {
    const c = makeCase('c1', 5000);
    drive.seedCase(c, [makePhoto('c1', 0)]);
    const file = JSON.parse(drive.cases.get('c1')!.json);
    Object.assign(file.photos[0], { tiny: 'AAAA', tinyType: 'image/jpeg', tinyOf: 'x' });
    drive.seedRaw('c1', JSON.stringify(file), 5000);
    await restore();
    const [row] = await db.photos.toArray();
    expect(row).toBeDefined();
    expect(Object.keys(row!).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });

  it('when only the details changed in Drive the local copy stays; when the picture changed it goes with the old thumbnail', async () => {
    const local = makePhoto('c1', 0, { thumb: pic(500), updatedAt: 1000 });
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    await db.photos.put(withTiny(synced(local)));

    // 1. Drive: the same picture, renamed on another device.
    drive.seedCase(makeCase('c1', 6000), [{ ...local, name: 'renamed.jpg', updatedAt: 3000 }]);
    await restore();
    let row = (await db.photos.get('c1-p0'))!;
    expect(row.name).toBe('renamed.jpg');
    expect(hasFreshTiny(row)).toBe(true);

    // 2. Drive: another picture (different size) from another device.
    drive.seedCase(makeCase('c1', 7000), [{ ...local, thumb: pic(900), blob: pic(4000), name: 'renamed.jpg', updatedAt: 4000 }]);
    await restore();
    row = (await db.photos.get('c1-p0'))!;
    expect(row.pending).toBe(true);
    expect(row.thumb.size).toBe(900);
    expect(Object.keys(row).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });
});
