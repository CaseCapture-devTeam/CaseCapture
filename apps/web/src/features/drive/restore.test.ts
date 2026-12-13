import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { evaluateExport } from '@/features/sync/exportPlan';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { photoWithSync } from '@/storage/photoSync';
import { KV } from './bookkeeping';
import { AFTER_ACTIVITY_MS, SEND_AFTER_PASS_MS, createDriveEngine, type DriveEngine, type EngineStatus, type RestoreSummary } from './engine';
import { FakeDrive, makeCase, makePhoto, pic } from './fakeDrive';
import { bindHealth } from '@/features/photos/health/signal';
import { Offline } from './provider';
import { RESTORE_EVERY_MS, runRestore, type RestoreDeps, type RestoreOutcome, type RestoreRequest } from './restore';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
let drive: FakeDrive;
let clock: number;
let open: Set<string>;
let progress: { done: number; total: number }[];

const LABELS = { fromOtherDevice: 'Copy from another device', replacedHere: 'Replaced here' };

function deps(over: Partial<RestoreDeps> = {}): RestoreDeps {
  return {
    db,
    provider: drive,
    now: () => ++clock,
    check: () => undefined,
    isOpen: (id) => open.has(id),
    labels: () => LABELS,
    placeholder: () => pic(1, 'image/png'),
    newId: () => 'made-up-id',
    onProgress: (p) => void progress.push(p),
    ...over,
  };
}
const restore = (req: Partial<RestoreRequest> = {}, over: Partial<RestoreDeps> = {}): Promise<RestoreOutcome> => runRestore(deps(over), { confirmed: true, declined: false, ...req });

beforeEach(async () => {
  userId = `drive-restore-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  clock = 10_000_000;
  open = new Set();
  progress = [];
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const photosOf = async (caseId: string) => (await db.photos.where('caseId').equals(caseId).toArray()).sort((a, b) => a.order - b.order);
const paid = (over: Partial<CaseRecord> = {}) =>
  makeCase('c1', 5000, { syncId: 'sync-1', countedAt: 77, charge: { cycle: 1, chargedAt: 3, photoHashes: ['0000000000000000'] }, ...over });
/** A case this device already has, matching Drive (as after a backup). */
async function haveSynced(c: CaseRecord, photos: PhotoRecord[] = [], synced = c.updatedAt) {
  await db.cases.put({ ...c, driveSyncedAt: synced });
  await db.photos.bulkPut(photos.map((p) => ({ ...p, driveFileId: `file-${p.id}-full`, driveSyncedAt: photoStampOf(p), driveSig: `${p.blob.size}:${p.thumb.size}:${p.w}x${p.h}:${p.mime}` })));
}
const photoStampOf = (p: PhotoRecord) => p.updatedAt ?? p.createdAt;

describe('an empty device', () => {
  it('brings back every case with its photo details and thumbnails; each photo is pending with the thumbnail standing in; stamps match Drive', async () => {
    const c1 = paid({ patient: { ...makeCase('x').patient, name: 'Ali' } });
    drive.seedCase(c1, [makePhoto('c1', 0), makePhoto('c1', 1, { cover: true, category: 'intraoral' })]);
    drive.seedCase(makeCase('c2', 6000), [makePhoto('c2', 0)]);

    const out = await restore();
    expect(out).toMatchObject({ restored: 2, added: 2, removed: 0, conflicts: 0, unreadable: 0, offered: null, held: [] });

    const row = (await db.cases.get('c1'))!;
    // The whole case, the paid-export memory and the anonymous ids included; stamped as matching Drive.
    expect(row).toMatchObject({ id: 'c1', patient: { name: 'Ali' }, syncId: 'sync-1', countedAt: 77, charge: { cycle: 1, chargedAt: 3 }, updatedAt: 5000, driveSyncedAt: 5000, driveFolderId: null });
    const photos = await photosOf('c1');
    expect(photos.map((p) => [p.id, p.pending, p.hash, p.driveSyncedAt, p.cover, p.category])).toEqual([
      ['c1-p0', true, '0000000000000000', 1000, false, 'extraoral'],
      ['c1-p1', true, '1111111111111111', 1001, true, 'intraoral'],
    ]);
    // Every consumer that reads `blob` keeps working: it is the thumbnail (10 bytes), not the full image (100).
    expect(photos[0]!.blob).toMatchObject({ size: 10 });
    expect(photos[0]!.thumb).toMatchObject({ size: 10 });
    expect(photos[0]!.driveSig).toBe('100:10:4x3:image/jpeg');
    expect(photos[0]!.driveFileId).toBeNull();
    // No full image was downloaded.
    expect(drive.calls.some((c) => c.endsWith('/full'))).toBe(false);
    // Progress: how many of how many.
    expect(progress).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }]);
  });

  it('asks first (nothing is written) unless the dentist said yes; "Not now" leaves it alone', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c2'), []);
    const asked = await restore({ confirmed: false });
    expect(asked).toMatchObject({ offered: 2, restored: 0, declined: false });
    expect(await db.cases.count()).toBe(0);
    expect(drive.count('getCase')).toBe(0);

    const declined = await restore({ confirmed: false, declined: true });
    expect(declined).toMatchObject({ offered: null, declined: true, restored: 0 });
    expect(await db.cases.count()).toBe(0);
  });

  it('a second run is a no-op: only the cheap listing (and the library) is read', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    await restore();
    drive.calls.length = 0;
    const again = await restore({ confirmed: false });
    expect(again).toMatchObject({ restored: 0, removed: 0, conflicts: 0, unreadable: 0, offered: null });
    expect(drive.calls).toEqual(['listCases', 'getLibrary']);
  });
});

describe('a device that already has cases', () => {
  it('a newer remote copy replaces a clean local one (no version saved); a newer local copy stays; equal does nothing; missing ones are added quietly', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    await haveSynced(makeCase('c3', 9000));
    await haveSynced(makeCase('c4', 4000));
    drive.seedCase(makeCase('c1', 8000, { patient: { ...makeCase('x').patient, name: 'Changed' } }), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c2', 6000), [makePhoto('c2', 0)]);
    drive.seedCase(makeCase('c3', 7000, { patient: { ...makeCase('x').patient, name: 'Old remote' } }));
    drive.seedCase(makeCase('c4', 4000));

    const out = await restore({ confirmed: false });
    expect(out).toMatchObject({ restored: 2, added: 1, conflicts: 0 });
    expect(await db.cases.get('c1')).toMatchObject({ patient: { name: 'Changed' }, updatedAt: 8000, driveSyncedAt: 8000 });
    expect(await db.cases.get('c2')).toMatchObject({ updatedAt: 6000, driveSyncedAt: 6000 });
    expect((await db.cases.get('c3'))!.patient.name).not.toBe('Old remote');
    expect(await db.snapshots.count()).toBe(0);
    expect(drive.calls.filter((c) => c.startsWith('getCase')).sort()).toEqual(['getCase:c1', 'getCase:c2']);
  });

  it('a photo whose image did not change keeps its full image (a pending copy never overwrites it) and its thumbnail is not downloaded', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0, { category: 'intraoral', updatedAt: 7000 })]);
    await restore();
    const p = (await photosOf('c1'))[0]!;
    expect(p).toMatchObject({ category: 'intraoral', updatedAt: 7000 });
    expect(p.pending).toBeFalsy();
    expect(p.blob).toMatchObject({ size: 100 });
    expect(drive.count('getPhoto')).toBe(0);
  });

  it('a photo whose image was replaced on another device comes back as a pending thumbnail; one replaced here is never overwritten', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    // Here: photo 1's image was replaced after the last backup (its signature no longer matches what Drive has).
    await db.photos.update('c1-p1', { blob: pic(555), updatedAt: 5500 });
    // Drive (newer): photo 0 has a different image; photo 1 has its old one.
    drive.seedCase(makeCase('c1', 9000), [makePhoto('c1', 0, { blob: pic(300), thumb: pic(30), w: 8, updatedAt: 8000 }), makePhoto('c1', 1)]);
    await restore();
    const [p0, p1] = await photosOf('c1');
    expect(p0).toMatchObject({ pending: true, w: 8, driveSig: '300:30:8x3:image/jpeg' });
    expect(p0!.blob).toMatchObject({ size: 30 });
    expect(p1!.blob).toMatchObject({ size: 555 });
    expect(p1!.pending).toBeFalsy();
    // This device holds something Drive does not: the merged case is a NEW version that goes back to Drive.
    const row = (await db.cases.get('c1'))!;
    expect(row.driveSyncedAt).toBe(9000);
    expect(row.updatedAt).toBeGreaterThan(9000);
  });

  it('photos deleted on another device are removed here; photos added here and not sent yet are kept', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    await db.photos.put(makePhoto('c1', 2, { updatedAt: 6000 })); // added here, never in Drive
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0)]); // photo 1 was deleted elsewhere
    await restore();
    expect((await photosOf('c1')).map((p) => p.id)).toEqual(['c1-p0', 'c1-p2']);
    expect((await db.cases.get('c1'))!.updatedAt).toBeGreaterThan(8000); // still has work of its own to send
  });

  it('a photo deleted here after that version stays deleted; one edited since comes back', async () => {
    await haveSynced(makeCase('c1', 5000));
    await db.tombstones.put({ id: 'photo:c1-p0', kind: 'photo', refId: 'c1-p0', caseId: 'c1', at: 9000 });
    await db.tombstones.put({ id: 'photo:c1-p1', kind: 'photo', refId: 'c1-p1', caseId: 'c1', at: 1500 });
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0, { updatedAt: 1000 }), makePhoto('c1', 1, { updatedAt: 2000 })]);
    await restore();
    expect((await photosOf('c1')).map((p) => p.id)).toEqual(['c1-p1']);
    expect(await db.tombstones.get('photo:c1-p1')).toBeUndefined();
    expect(await db.tombstones.get('photo:c1-p0')).toBeDefined();
  });
});

describe('both devices changed the same case', () => {
  const named = (name: string) => ({ patient: { ...makeCase('x').patient, name } });

  it('the newer copy wins; the losing one is saved as a version, once, so nothing is lost', async () => {
    // Here: edited after the last backup (5000) at 7000. Drive: another device saved 9000.
    await haveSynced(makeCase('c1', 7000, named('Local edit')), [], 5000);
    drive.seedCase(makeCase('c1', 9000, named('Remote edit')));
    const out = await restore();
    expect(out).toMatchObject({ restored: 1, conflicts: 1 });
    expect((await db.cases.get('c1'))!.patient.name).toBe('Remote edit');
    const snaps = await db.snapshots.toArray();
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ caseId: 'c1', label: LABELS.replacedHere });
    expect(snaps[0]!.data.patient.name).toBe('Local edit');
    // Running again changes nothing and saves nothing more.
    await restore();
    expect(await db.snapshots.count()).toBe(1);
  });

  it('when this device is the newer one it stays, and the other copy is saved as a version (and a newer paid-export memory is kept)', async () => {
    await haveSynced(makeCase('c1', 9000, named('Local edit')), [], 5000);
    drive.seedCase(makeCase('c1', 7000, { ...named('Remote edit'), charge: { cycle: 2, chargedAt: 6500, photoHashes: [] }, countedAt: 6500 }));
    const out = await restore();
    expect(out).toMatchObject({ restored: 0, conflicts: 1 });
    const row = (await db.cases.get('c1'))!;
    expect(row).toMatchObject({ updatedAt: 9000, driveSyncedAt: 5000, charge: { cycle: 2 }, countedAt: 6500 });
    expect(row.patient.name).toBe('Local edit');
    const snaps = await db.snapshots.toArray();
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ label: LABELS.fromOtherDevice });
    expect(snaps[0]!.data.patient.name).toBe('Remote edit');
    await restore();
    expect(await db.snapshots.count()).toBe(1);
  });

  it('a case changed only here (Drive still holds the copy it was last matched with) is left for the upload, with no version', async () => {
    await haveSynced(makeCase('c1', 7000), [], 5000);
    drive.seedCase(makeCase('c1', 5000));
    const out = await restore();
    expect(out).toMatchObject({ restored: 0, conflicts: 0 });
    expect(drive.count('getCase')).toBe(0);
    expect(await db.snapshots.count()).toBe(0);
  });

  it('only the newest few versions are kept per case', async () => {
    for (let i = 0; i < 22; i++) await db.snapshots.put({ id: `old-${i}`, caseId: 'c1', at: i + 1, label: 'x', data: makeCase('c1') });
    await haveSynced(makeCase('c1', 7000), [], 5000);
    drive.seedCase(makeCase('c1', 9000));
    await restore();
    expect(await db.snapshots.where('caseId').equals('c1').count()).toBe(20);
  });
});

describe('deleted cases', () => {
  it('a remote deletion note newer than the local case removes it (photos and versions too) and is remembered', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    await db.snapshots.put({ id: 's1', caseId: 'c1', at: 1, label: 'x', data: makeCase('c1') });
    drive.seedDeleted('c1', 9000);
    const out = await restore();
    expect(out).toMatchObject({ removed: 1, restored: 0 });
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(await db.photos.count()).toBe(0);
    expect(await db.snapshots.count()).toBe(0);
    expect(await db.tombstones.get('case:c1')).toMatchObject({ at: 9000, kind: 'case', refId: 'c1' });
    // Again: nothing left to do.
    expect(await restore()).toMatchObject({ removed: 0 });
  });

  it('a case saved after the remote deletion (even much later) is removed too: deleted for good is final', async () => {
    await haveSynced(makeCase('c1', 9500), [makePhoto('c1', 0)], 9500);
    drive.seedDeleted('c1', 9000);
    const out = await restore();
    expect(out).toMatchObject({ removed: 1, restored: 0 });
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(await db.photos.count()).toBe(0);
    expect(await db.tombstones.get('case:c1')).toMatchObject({ at: 9000 });
  });

  it('only a case brought back from a file after the remote deletion stays: it is marked to go back to Drive', async () => {
    await haveSynced(makeCase('c1', 9500, { revivedAt: 9100 }), [makePhoto('c1', 0)], 9500);
    drive.seedDeleted('c1', 9000);
    const out = await restore();
    expect(out).toMatchObject({ removed: 0 });
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: null, driveFolderId: null });
    expect(await photoWithSync(db, 'c1-p0')).toMatchObject({ driveFileId: null, driveSyncedAt: null, driveSig: null });
    expect(await db.tombstones.get('case:c1')).toBeUndefined();
  });

  it('a deletion note for a case that is not here is remembered; a live copy in Drive of a case deleted HERE does not come in (whatever its time); one brought back from a file after our deletion does', async () => {
    drive.seedDeleted('gone', 9000);
    await db.tombstones.put({ id: 'case:mine', kind: 'case', refId: 'mine', caseId: 'mine', at: 9000 });
    await db.tombstones.put({ id: 'case:later', kind: 'case', refId: 'later', caseId: 'later', at: 4000 });
    await db.tombstones.put({ id: 'case:back', kind: 'case', refId: 'back', caseId: 'back', at: 4000 });
    drive.seedCase(makeCase('mine', 5000));
    drive.seedCase(makeCase('later', 6000)); // saved after our deletion by a device on an older version: still deleted
    drive.seedCase(makeCase('back', 6000, { revivedAt: 4500 }));
    await haveSynced(makeCase('other', 1000)); // the device is not empty
    const out = await restore({ confirmed: false });
    expect(out).toMatchObject({ restored: 1, added: 1 });
    expect(await db.tombstones.get('case:gone')).toMatchObject({ at: 9000 });
    expect(await db.cases.get('mine')).toBeUndefined();
    expect(await db.cases.get('later')).toBeUndefined();
    expect(await db.cases.get('back')).toMatchObject({ revivedAt: 4500 });
    expect(await db.tombstones.get('case:back')).toBeUndefined();
    expect(await db.tombstones.get('case:mine')).toBeDefined();
    expect(await db.tombstones.get('case:later')).toBeDefined();
  });

  it('a live copy of a case this device deleted is not brought in, and its note is made newer so that Drive is told again (once; the copy in Drive is read once per pass)', async () => {
    await db.tombstones.put({ id: 'case:mine', kind: 'case', refId: 'mine', caseId: 'mine', at: 9000 });
    drive.seedCase(makeCase('mine', 12_000));
    await haveSynced(makeCase('other', 1000));
    await restore();
    expect(await db.cases.get('mine')).toBeUndefined();
    const note = (await db.tombstones.get('case:mine'))!;
    expect(note.at).toBeGreaterThan(12_000);
    expect(drive.count('getCase:mine')).toBe(1);
  });
});

describe('unreadable case files', () => {
  it('damaged, from a newer app version, for another case, or not JSON: skipped and counted; the rest goes on', async () => {
    drive.seedCase(makeCase('good', 5000));
    drive.seedRaw('empty', JSON.stringify({ formatVersion: 1, kind: 'case' }), 6000);
    drive.seedRaw('future', JSON.stringify({ formatVersion: 2, kind: 'case', case: {}, photos: [] }), 7000);
    drive.seedRaw('nojson', 'not json at all', 8000);
    const good = JSON.parse(drive.cases.get('good')!.json) as { case: { id: string } };
    good.case.id = 'someone-else';
    drive.seedRaw('mismatch', JSON.stringify(good), 9000);

    const out = await restore();
    expect(out).toMatchObject({ restored: 1, unreadable: 4 });
    expect((await db.cases.toArray()).map((c) => c.id)).toEqual(['good']);
  });
});

describe('a case open in the editor', () => {
  it('is not replaced under the dentist\'s hands; it is reported as held and comes in once it is closed', async () => {
    await haveSynced(makeCase('c1', 5000));
    drive.seedCase(makeCase('c1', 8000));
    open.add('c1');
    const out = await restore();
    expect(out).toMatchObject({ restored: 0, held: ['c1'] });
    expect((await db.cases.get('c1'))!.updatedAt).toBe(5000);
    // The file was read once to see whether the newer copy puts the case in the trash (it does not); the same state is not read again.
    expect(drive.count('getCase')).toBe(1);
    expect(await restore()).toMatchObject({ restored: 0, held: ['c1'] });
    expect(drive.count('getCase')).toBe(1);

    open.clear();
    expect(await restore()).toMatchObject({ restored: 1, held: [] });
    expect((await db.cases.get('c1'))!.updatedAt).toBe(8000);
  });

  it('opening the case while its pictures are coming still protects it (checked again just before writing)', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    drive.before = async (call) => {
      if (call.startsWith('getPhoto:c1/c1-p1/thumb')) open.add('c1');
    };
    const out = await restore();
    expect(out).toMatchObject({ restored: 0, held: ['c1'] });
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 5000 });
    expect(await photosOf('c1')).toHaveLength(1);
  });

  it('an edit made here while the pictures were coming is not overwritten (the case is looked at again next time)', async () => {
    await haveSynced(makeCase('c1', 5000));
    drive.seedCase(makeCase('c1', 8000), [makePhoto('c1', 0)]);
    drive.before = async (call) => {
      if (call.startsWith('getPhoto:c1/c1-p0/thumb')) await db.cases.update('c1', { updatedAt: 8500 });
    };
    const out = await restore();
    expect(out.restored).toBe(0);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(8500);
    // Next time both sides count as changed and this device is the newer one: it stays, and Drive's copy is saved as a version.
    drive.before = null;
    expect(await restore()).toMatchObject({ restored: 0, conflicts: 1 });
    expect((await db.snapshots.toArray())[0]).toMatchObject({ label: LABELS.fromOtherDevice });
  });
});

describe('the library file', () => {
  it('is merged by the shared rules, once per pass: never overwrites what is here, newer templates win, device-only keys stay out', async () => {
    await db.learned.put({ id: 'f::x', field: 'f', value: 'x', count: 1, lastUsed: 1, custom: true, pinned: false, hidden: false });
    await db.pairs.put({ id: 'a||b', a: 'a', b: 'b', count: 2 });
    await db.kv.put({ key: 'settings', value: { doctor: 'Local' } });
    await db.templates.put({ id: 'tpl-1', baseId: 'endo', updatedAt: 3000, name: 'Mine' } as never);
    await db.corrections.add({ specialty: 'endo', features: [], nameHint: 'a', from: 'x', to: 'y', at: 5 });
    drive.seedLibrary({
      learned: [
        { id: 'f::x', field: 'f', value: 'x', count: 9, lastUsed: 9, custom: false, pinned: true, hidden: false },
        { id: 'f::y', field: 'f', value: 'y', count: 1, lastUsed: 2, custom: true, pinned: false, hidden: false },
      ],
      pairs: [{ id: 'a||b', a: 'a', b: 'b', count: 5 }],
      kv: [
        { key: 'settings', value: { doctor: 'Remote' } },
        { key: 'extra', value: 1 },
        { key: 'drive.auth', value: 'secret' },
      ],
      templates: [{ id: 'tpl-1', baseId: 'endo', updatedAt: 4000, name: 'Newer' } as never],
      corrections: [
        { specialty: 'endo', features: [], nameHint: 'a', from: 'x', to: 'y', at: 5 },
        { specialty: 'endo', features: [], nameHint: 'b', from: 'x', to: 'z', at: 6 },
      ],
    });
    const out = await restore();
    expect(out.libraryChanged).toBe(true);
    expect(drive.count('getLibrary')).toBe(1);
    expect(await db.learned.get('f::x')).toMatchObject({ count: 1, custom: true, pinned: false });
    expect(await db.learned.get('f::y')).toBeDefined();
    expect(await db.pairs.get('a||b')).toMatchObject({ count: 5 });
    expect((await db.kv.get('settings'))!.value).toEqual({ doctor: 'Local' });
    expect((await db.kv.get('extra'))!.value).toBe(1);
    expect(await db.kv.get('drive.auth')).toBeUndefined();
    expect(await db.templates.get('tpl-1')).toMatchObject({ updatedAt: 4000, name: 'Newer' });
    expect(await db.corrections.count()).toBe(2);
    // Repeating adds nothing.
    expect((await restore()).libraryChanged).toBe(false);
    expect(await db.corrections.count()).toBe(2);
  });

  it('a damaged library file is skipped without stopping the cases', async () => {
    drive.library = 'not json';
    drive.seedCase(makeCase('c1'));
    const out = await restore();
    expect(out).toMatchObject({ restored: 1, libraryChanged: false });
  });
});

describe('failures', () => {
  it('a failure in the middle of the cases leaves nothing half-written, and the next run carries on without repeating what is done', async () => {
    drive.seedCase(makeCase('c1', 9000), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    drive.seedCase(makeCase('c2', 8000), [makePhoto('c2', 0), makePhoto('c2', 1)]);
    drive.fail('getPhoto:c2/', () => new Offline('down'), 99);
    await expect(restore()).rejects.toBeInstanceOf(Offline);
    // The first case is complete; the second is not there at all (no case without its photos, no photos without their case).
    expect(await db.cases.count()).toBe(1);
    expect(await photosOf('c1')).toHaveLength(2);
    expect(await photosOf('c2')).toHaveLength(0);

    drive.failures = [];
    drive.calls.length = 0;
    const out = await restore({ confirmed: false });
    expect(out).toMatchObject({ restored: 1 });
    expect(await photosOf('c2')).toHaveLength(2);
    expect(drive.count('getCase:c1')).toBe(0);
  });

  it('a rejected write of the stored pictures (the device cannot open them) leaves the case exactly as it was, is counted, and the next pass brings it in', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    await haveSynced(makeCase('c2', 5000));
    drive.seedCase(makeCase('c1', 8000, { patient: { ...makeCase('x').patient, name: 'Changed' } }), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c2', 8000, { patient: { ...makeCase('x').patient, name: 'Changed too' } }));
    const asked: string[] = [];
    bindHealth({ check: (r) => void asked.push(r), stuck: () => true });
    const spy = vi.spyOn(db.photos, 'bulkPut').mockRejectedValueOnce(new DOMException('The blob could not be read', 'UnknownError'));
    try {
      const out = await restore({ confirmed: false });
      expect(out).toMatchObject({ restored: 1, blocked: 1, unreadable: 0 });
      // Nothing of the failed case changed (one transaction), and the other case was not held up by it.
      expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 5000, driveSyncedAt: 5000 });
      expect(asked).toContain('drive-restore');
      expect((await db.cases.get('c2'))!.patient.name).toBe('Changed too');

      const again = await restore({ confirmed: false });
      expect(again).toMatchObject({ restored: 1, blocked: 0 });
      expect(await db.cases.get('c1')).toMatchObject({ patient: { name: 'Changed' }, updatedAt: 8000, driveSyncedAt: 8000 });
    } finally {
      spy.mockRestore();
      bindHealth(null);
    }
  });

  it('a rejected write that has nothing to do with pictures is still an error for the pass (and still leaves the case untouched)', async () => {
    await haveSynced(makeCase('c1', 5000), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c1', 8000, { patient: { ...makeCase('x').patient, name: 'Changed' } }), [makePhoto('c1', 0)]);
    const spy = vi.spyOn(db.photos, 'bulkPut').mockRejectedValueOnce(new DOMException('disk full', 'QuotaExceededError'));
    try {
      await expect(restore({ confirmed: false })).rejects.toThrow();
      expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 5000 });
    } finally {
      spy.mockRestore();
    }
  });

  it('a thumbnail missing in Drive: the case still comes back with a neutral picture, flagged to be fetched again later', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    drive.thumbs.delete('c1/c1-p1');
    const out = await restore();
    expect(out).toMatchObject({ restored: 1, unreadable: 0 });
    const [p0, p1] = await photosOf('c1');
    expect(p0!.thumbPlaceholder).toBeUndefined();
    expect(p1).toMatchObject({ pending: true, thumbPlaceholder: true });
    expect(p1!.thumb).toMatchObject({ type: 'image/png' });
    expect((await db.kv.get(KV.restoreRetry))!.value).toEqual(['c1']);

    // The thumbnail is still missing: stays flagged. Once it is there, the next pass repairs it.
    await restore();
    expect((await db.kv.get(KV.restoreRetry))!.value).toEqual(['c1']);
    // The missing thumbnail is not asked for again at once (the back-off), only after the wait.
    clock += 10 * 60_000;
    drive.thumbs.set('c1/c1-p1', pic(11));
    await restore();
    const fixed = (await photosOf('c1'))[1]!;
    expect(fixed.thumbPlaceholder).toBeUndefined();
    expect(fixed.thumb).toMatchObject({ size: 11 });
    expect(fixed.blob).toMatchObject({ size: 11 });
    expect(fixed.pending).toBe(true);
    expect(await db.kv.get(KV.restoreRetry)).toBeUndefined();
  });

  it('a provider that cannot index a case\'s pictures still restores (one lookup per image)', async () => {
    drive.listPhotoFiles = undefined;
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    expect(await restore()).toMatchObject({ restored: 1 });
    expect((await photosOf('c1'))).toHaveLength(1);
  });

  it('downloads thumbnails a few at a time', async () => {
    drive.seedCase(makeCase('c1'), [0, 1, 2, 3, 4, 5].map((i) => makePhoto('c1', i)));
    drive.delay = 3;
    await restore();
    expect(drive.maxInFlight).toBeLessThanOrEqual(3);
    expect(drive.maxInFlight).toBeGreaterThan(1);
  });
});

describe('charges after a restore', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const HASHES = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f'];
  const claims = (): LicenceClaims =>
    ({
      v: 2,
      sub: 'u',
      name: 'Dr',
      plan: { id: 'trial', name: 'Free trial', billing: null },
      features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true },
      quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
      subscriptionEnd: null,
      countRule: 'export',
      offlineUntil: Date.now() + DAY,
      serverTime: Date.now(),
      iat: 0,
      exp: 0,
    }) as LicenceClaims;

  beforeEach(() => {
    useSession.setState({ licence: claims() });
  });
  afterEach(() => {
    useSession.setState({ licence: null });
  });

  it('a paid case restored on an empty device exports again for free inside the window, comparing with the STORED fingerprints (never the stand-in thumbnails); replacing most photos still starts a new cycle', async () => {
    const charge = { cycle: 1, chargedAt: Date.now() - 2 * DAY, photoHashes: HASHES };
    drive.seedCase(
      makeCase('c1', 5000, { charge, countedAt: charge.chargedAt }),
      HASHES.map((hash, i) => makePhoto('c1', i, { hash })),
    );
    await restore();
    const c = (await db.cases.get('c1'))!;
    expect(c.charge).toEqual(charge);
    const restored = await photosOf('c1');
    expect(restored.every((p) => p.pending)).toBe(true);

    // Same photos (still only thumbnails): free.
    expect((await evaluateExport(c, restored)).plan).toMatchObject({ kind: 'free' });

    // The dentist replaced three of the four photos with new ones: a new cycle, as before the restore.
    const fresh = ['5a5a5a5a5a5a5a5a', '3c3c3c3c3c3c3c3c', 'a5a5a5a5a5a5a5a5'].map((hash, i) => makePhoto('c1', 10 + i, { hash }));
    const { plan } = await evaluateExport(c, [restored[0]!, ...fresh]);
    expect(plan).toMatchObject({ kind: 'charge', reason: 'photos_replaced', cycle: 2 });
  });

  it('keeps the newer charge when both sides have one (the other copy never lowers it)', async () => {
    await haveSynced(makeCase('c1', 5000, { charge: { cycle: 3, chargedAt: 900, photoHashes: [] } }));
    drive.seedCase(makeCase('c1', 8000, { charge: { cycle: 2, chargedAt: 800, photoHashes: [] } }));
    await restore();
    expect((await db.cases.get('c1'))!.charge).toMatchObject({ cycle: 3 });
  });
});

/* ------------------------------ together with the upload engine ------------------------------ */

describe('inside the engine: restore first, then upload, one pass', () => {
  let engine: DriveEngine;
  let statuses: EngineStatus[];
  let summaries: RestoreSummary[];
  let online: boolean;
  let timers: { id: number; fn: () => void; ms: number }[];

  function make(extra: Partial<Parameters<typeof createDriveEngine>[0]> = {}) {
    engine = createDriveEngine({
      db,
      provider: drive,
      refreshAuth: async () => undefined,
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
      restore: { isOpen: (id) => open.has(id), labels: () => LABELS, placeholder: () => pic(1, 'image/png'), onDone: (s) => void summaries.push(s) },
      ...extra,
    });
    engine.start();
    return engine;
  }
  const last = () => statuses.at(-1)!;

  beforeEach(() => {
    statuses = [];
    summaries = [];
    timers = [];
    online = true;
  });
  afterEach(() => {
    engine.stop();
  });

  it('a restored case is NOT sent straight back: no uploads at all, nothing waiting', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0), makePhoto('c1', 1)]);
    drive.seedCase(makeCase('c2', 6000), [makePhoto('c2', 0)]);
    make();
    await engine.restoreNow();
    expect(summaries.at(-1)).toMatchObject({ restored: 2, added: 2, manual: true });
    expect(drive.count('putPhoto')).toBe(0);
    expect(drive.count('putCase')).toBe(0);
    expect(last()).toMatchObject({ phase: 'idle', pending: 0, restore: null, restoreOffer: null });
    expect(last().lastRestoreAt).not.toBeNull();
    expect((await db.kv.get(KV.lastRestoreAt))!.value).toBe(last().lastRestoreAt);
    // And later passes do not send it either.
    await engine.runPass();
    expect(drive.count('putCase')).toBe(0);
  });

  it('restore comes before the upload in the same pass; a case changed here is then uploaded', async () => {
    drive.seedCase(makeCase('remote', 6000), [makePhoto('remote', 0)]);
    await db.cases.put(makeCase('mine', 7000));
    make();
    await engine.runPass();
    expect(summaries.at(-1)).toMatchObject({ restored: 1, manual: false });
    const firstUpload = drive.calls.findIndex((c) => c.startsWith('putCase') || c.startsWith('putPhoto'));
    const lastRestoreCall = drive.calls.map((c, i) => (c.startsWith('getCase') || c.includes('/thumb') ? i : -1)).filter((i) => i >= 0).at(-1)!;
    expect(lastRestoreCall).toBeLessThan(firstUpload);
    expect(drive.count('putCase:mine')).toBe(1);
    expect(drive.count('putCase:remote')).toBe(0);
  });

  it('a case changed only here is uploaded in the same pass, and the older copy in Drive is not even downloaded', async () => {
    await haveSynced(makeCase('c1', 7000), [], 5000);
    drive.seedCase(makeCase('c1', 5000));
    make();
    await engine.runPass();
    expect(drive.count('getCase')).toBe(0);
    expect(drive.count('putCase:c1')).toBe(1);
    expect(drive.cases.get('c1')!.updatedAt).toBe(7000);
  });

  it('an empty device is asked first: nothing is restored until the dentist says yes; "Not now" is remembered', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c2'), []);
    drive.seedLibrary({ learned: [{ id: 'f::x', field: 'f', value: 'x', count: 1, lastUsed: 1, custom: true, pinned: false, hidden: false }] });
    make();
    await engine.runPass();
    expect(last().restoreOffer).toBe(2);
    expect(summaries.at(-1)).toMatchObject({ offered: 2, restored: 0 });
    expect(await db.cases.count()).toBe(0);
    // The library of Drive was merged first, so the upload cannot overwrite it with an empty one.
    expect(JSON.parse(drive.library!).learned).toHaveLength(1);

    engine.declineOffer();
    expect(last().restoreOffer).toBeNull();
    await engine.checkRestore();
    expect(await db.cases.count()).toBe(0);
    expect(last().restoreOffer).toBeNull();

    // The button does it anyway, without asking.
    await engine.restoreNow();
    expect(await db.cases.count()).toBe(2);
  });

  it('"yes" to the question restores everything', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    make();
    await engine.runPass();
    expect(last().restoreOffer).toBe(1);
    await engine.restoreNow();
    expect(last().restoreOffer).toBeNull();
    expect(await db.cases.get('c1')).toBeDefined();
  });

  /** Holds the first look at Drive open until `release()`; `atListing` resolves once the pass is standing at it. */
  function holdFirstListing() {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const atListing = new Promise<void>((r) => (reached = r));
    drive.before = async (call) => {
      if (call === 'listCases' && drive.count('listCases') === 1) {
        reached();
        await gate;
      }
    };
    return { release, atListing };
  }

  it('"Restore from Google Drive" pressed while the automatic first look is running is the answer: no question, everything comes in', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    drive.seedCase(makeCase('c2'), []);
    const hold = holdFirstListing();
    make();
    const automatic = engine.runPass();
    await hold.atListing;
    const button = engine.restoreNow();
    hold.release();
    await Promise.all([automatic, button]);
    expect(summaries.filter((s) => s.offered !== null)).toEqual([]);
    expect(summaries.reduce((sum, s) => sum + s.restored, 0)).toBe(2);
    expect(summaries.some((s) => s.manual && s.restored === 2)).toBe(true);
    expect(await db.cases.count()).toBe(2);
    expect(last()).toMatchObject({ phase: 'idle', restoreOffer: null });
  });

  it('a "check Drive again" asked while a check is already looking is not lost: it runs right after', async () => {
    await db.cases.put(makeCase('here', 100));
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    const hold = holdFirstListing();
    make();
    const running = engine.runPass();
    await hold.atListing;
    const asked = engine.checkRestore();
    hold.release();
    await Promise.all([running, asked]);
    expect(drive.count('listCases')).toBe(1);
    // The pass that was queued behind it (the follow-up the engine schedules) looks at Drive again straight away.
    const followUp = timers.find((t) => t.ms === SEND_AFTER_PASS_MS || t.ms === AFTER_ACTIVITY_MS);
    expect(followUp).toBeDefined();
    followUp!.fn();
    await engine.runPass();
    expect(drive.count('listCases')).toBe(2);
  });

  it('the button waits for the lock when another tab is busy; an automatic pass just steps aside', async () => {
    await db.cases.put(makeCase('here', 100));
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    const waited: (boolean | undefined)[] = [];
    // Another tab is in the middle of its own pass: a request that does not wait gets nothing.
    make({
      withLock: async (fn, opts) => {
        waited.push(opts?.wait);
        return opts?.wait ? await fn() : undefined;
      },
    });
    await engine.runPass();
    expect(drive.count('listCases')).toBe(0);
    expect(await db.cases.get('c1')).toBeUndefined();

    await engine.restoreNow();
    expect(waited.at(-1)).toBe(true);
    expect(summaries.at(-1)).toMatchObject({ restored: 1, manual: true });
    expect(await db.cases.get('c1')).toBeDefined();
  });

  it('checks Drive at start and then at most every 30 minutes (each check is one listing)', async () => {
    drive.seedCase(makeCase('c1'));
    await db.cases.put(makeCase('here', 100));
    make();
    await engine.runPass();
    expect(drive.count('listCases')).toBe(1);
    await engine.runPass();
    await engine.runPass();
    expect(drive.count('listCases')).toBe(1);
    clock += RESTORE_EVERY_MS;
    await engine.runPass();
    expect(drive.count('listCases')).toBe(2);
    // Asking explicitly ("the editor was closed") checks right away.
    await engine.checkRestore();
    expect(drive.count('listCases')).toBe(3);
  });

  it('a case held for the open editor is not uploaded over the newer copy in Drive; it comes in when the editor closes', async () => {
    await haveSynced(makeCase('c1', 7000, { patient: { ...makeCase('x').patient, name: 'Local edit' } }), [], 5000);
    drive.seedCase(makeCase('c1', 9000, { patient: { ...makeCase('x').patient, name: 'Remote edit' } }));
    open.add('c1');
    make();
    await engine.runPass();
    expect(engine.heldCases()).toEqual(['c1']);
    expect(last()).toMatchObject({ restoreHeld: 1 });
    expect(drive.count('putCase:c1')).toBe(0);
    expect(drive.cases.get('c1')!.updatedAt).toBe(9000);
    expect(last().pending).toBe(0); // held cases do not count as waiting either

    open.clear();
    await engine.checkRestore();
    expect(engine.heldCases()).toEqual([]);
    expect((await db.cases.get('c1'))!.patient.name).toBe('Remote edit');
    expect((await db.snapshots.toArray())[0]).toMatchObject({ label: LABELS.replacedHere });
    expect(drive.count('putCase:c1')).toBe(0);
  });

  it('a deletion that Drive already holds is not pushed again', async () => {
    await haveSynced(makeCase('c1', 5000));
    drive.seedDeleted('c1', 9000);
    await db.kv.put({ key: KV.lastTombstoneAt, value: 0 });
    make();
    await engine.runPass();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(drive.count('markDeleted')).toBe(0);
    expect(await db.tombstones.get('case:c1')).toMatchObject({ at: 9000 });
  });

  it('a case brought back from a file after a remote deletion goes back to Drive in the same pass', async () => {
    await haveSynced(makeCase('c1', 9500, { revivedAt: 9100 }), [makePhoto('c1', 0)]);
    drive.seedDeleted('c1', 9000);
    make();
    await engine.runPass();
    expect(drive.cases.get('c1')).toMatchObject({ deleted: false, updatedAt: 9500 });
    expect(drive.count('putPhoto:c1/c1-p0/full')).toBe(1);
  });

  it('a case merely saved after a remote deletion is removed, and Drive keeps the deletion (nothing is uploaded)', async () => {
    await haveSynced(makeCase('c1', 9500), [makePhoto('c1', 0)]);
    drive.seedDeleted('c1', 9000);
    make();
    await engine.runPass();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true, updatedAt: 9000 });
    expect(drive.count('putCase')).toBe(0);
  });

  it('pending photos are never uploaded as full images; the case file still lists them', async () => {
    await db.cases.put(makeCase('c1', 7000, { driveSyncedAt: null }));
    await db.photos.bulkPut([makePhoto('c1', 0, { pending: true, thumbPlaceholder: true }), makePhoto('c1', 1)]);
    make();
    await engine.runPass();
    expect(drive.calls.some((c) => c.startsWith('putPhoto:c1/c1-p0'))).toBe(false);
    expect(drive.calls.some((c) => c.startsWith('putPhoto:c1/c1-p1'))).toBe(true);
  });

  it('a stand-in thumbnail is never uploaded, even after the full image arrived', async () => {
    await db.cases.put(makeCase('c1', 7000));
    await db.photos.put(makePhoto('c1', 0, { thumbPlaceholder: true, driveSig: null }));
    make();
    await engine.runPass();
    expect(drive.count('putPhoto:c1/c1-p0/thumb')).toBe(0);
    expect(drive.count('putPhoto:c1/c1-p0/full')).toBe(1);
  });

  it('counts the unreadable cases, and the manual restore does not loop forever when offline', async () => {
    drive.seedRaw('bad', 'nope', 5000);
    await db.cases.put(makeCase('here', 100));
    make();
    await engine.runPass();
    expect(last().restoreUnreadable).toBe(1);
    online = false;
    await engine.restoreNow();
    expect(last()).toMatchObject({ phase: 'paused_offline' });
  });

  it('a failure while restoring is a normal backup problem: the usual state and a retry, no half case', async () => {
    drive.seedCase(makeCase('c1'), [makePhoto('c1', 0)]);
    await db.cases.put(makeCase('here', 100));
    drive.fail('getPhoto:c1/', () => new Offline('down'), 99);
    make();
    await engine.runPass();
    expect(last()).toMatchObject({ phase: 'paused_offline', lastError: 'offline' });
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(last().nextRetryAt).not.toBeNull();
    expect(timers.some((t) => t.ms >= AFTER_ACTIVITY_MS)).toBe(true);
  });

  it('without restore hooks the engine only backs up (no listing, no reads)', async () => {
    drive.seedCase(makeCase('c1'));
    await db.cases.put(makeCase('here', 100));
    make({ restore: undefined });
    await engine.runPass();
    expect(drive.count('listCases')).toBe(0);
    expect(drive.count('getCase')).toBe(0);
  });
});
