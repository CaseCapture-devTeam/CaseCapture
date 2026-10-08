import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { hasFreshTiny, thumbKey } from '@/features/photos/tiny';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { withTiny } from '@/features/photos/tinyStore';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { runRestore, type RestoreDeps } from './restore';
import { caseBackupFile, parseCaseBackup, photoSignature } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The display copy of a thumbnail is device-only: it must never be written to Drive, never come in from a file, and a restore must keep or drop the local one for the right reason. */

const MARK = 'TINYMARKER';
const carrying = (p: PhotoRecord): PhotoRecord => ({ ...p, tiny: new TextEncoder().encode(MARK).buffer as ArrayBuffer, tinyType: 'image/jpeg', tinyOf: thumbKey(p) });

describe('what is written to Google Drive', () => {
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', updatedAt: 5000, createdAt: 1, charge: null };

  it('the case file has no display copy, and its signature does not depend on it', () => {
    const plain = makePhoto('c1', 0);
    const file = caseBackupFile(c, [carrying(plain), carrying(makePhoto('c1', 1, { pending: true, driveSig: 'sigX' }))], 1);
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

  it('when the picture changed in Drive the old copy is no longer used for it (and the photo row never holds one)', async () => {
    const local = makePhoto('c1', 0, { thumb: pic(500), updatedAt: 1000 });
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    await db.photos.put(synced(local));
    await db.photoTiny.put({ id: 'c1-p0', bytes: new ArrayBuffer(500), type: 'image/jpeg', of: thumbKey(local) });
    expect(hasFreshTiny((await withTiny([(await db.photos.get('c1-p0'))!]))[0]!)).toBe(true);

    drive.seedCase(makeCase('c1', 7000), [{ ...local, thumb: pic(900), blob: pic(4000), updatedAt: 4000 }]);
    await restore();
    const row = (await db.photos.get('c1-p0'))!;
    expect(row.thumb.size).toBe(900);
    expect(Object.keys(row).filter((k) => k.startsWith('tiny'))).toEqual([]);
    expect(hasFreshTiny((await withTiny([row]))[0]!)).toBe(false);
  });
});
