import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { runRestore } from './restore';
import { GoogleDriveProvider, MemoryIdCache } from './google';
import { HttpDrive, seedOldDrive } from './driveHttpFake';
import { makeCase, makePhoto } from './fakeDrive';
import { caseBackupFile } from './serialize';
import { createDriveEngine } from './engine';
import { caseDisplayOf } from './caseNames';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * A brand-new device restoring from a Drive laid out the NEW way (made by the new app) and from one laid out the OLD way (made by an
 * older app version, not tidied yet): the real restore code and the real Google provider against the request-level fake Drive. Restore
 * finds everything by tags, so the answer must be the same, and the tidy-up must not change it.
 */

let userId: string;
let n = 0;
let drive: HttpDrive;
let clock = 10_000_000;

beforeEach(async () => {
  userId = `drive-restore-layout-${++n}`;
  await openUserDb(userId);
  drive = new HttpDrive();
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const provider = () => new GoogleDriveProvider({ getToken: async () => 'tok', cache: new MemoryIdCache(), fetch: drive.fetch as typeof fetch, sleep: async () => undefined });

const c1 = () => makeCase('c1', 5000, { specialty: 'ortho', patient: { ...makeCase('x').patient, name: 'Ahmed Mohamed Ali' } });
const c2 = () => makeCase('c2', 6000, { specialty: 'endo', patient: { ...makeCase('x').patient, name: 'Sara Hassan' } });
const photos = (caseId: string, k: number) => Array.from({ length: k }, (_, i) => makePhoto(caseId, i + 1, { category: i % 2 ? 'intraoral' : 'extraoral' }));

async function restoreOnNewDevice(p: GoogleDriveProvider) {
  await db.transaction('rw', db.cases, db.photos, db.kv, async () => {
    await db.cases.clear();
    await db.photos.clear();
  });
  const out = await runRestore(
    {
      db,
      provider: p,
      now: () => ++clock,
      check: () => undefined,
      isOpen: () => false,
      labels: () => ({ fromOtherDevice: 'other', replacedHere: 'here' }),
      placeholder: () => new Blob(['x']),
      onProgress: () => undefined,
    },
    { confirmed: true, declined: false },
  );
  const cases = (await db.cases.toArray()).map((c) => ({ id: c.id, name: c.patient.name, specialty: c.specialty })).sort((a, b) => a.id.localeCompare(b.id));
  const ph = (await db.photos.toArray()).map((p) => ({ id: p.id, caseId: p.caseId, category: p.category, pending: p.pending })).sort((a, b) => a.id.localeCompare(b.id));
  return { out, cases, ph };
}

describe('restoring a new device', () => {
  it('from a Drive the NEW app made: the engine backs up two cases, a fresh device gets them back (cases, pictures)', async () => {
    // Device A: the real engine backs up into the real provider.
    for (const [c, k] of [[c1(), 3], [c2(), 2]] as const) {
      await db.cases.put(c);
      await db.photos.bulkPut(photos(c.id, k));
    }
    const engine = createDriveEngine({ db, provider: provider(), refreshAuth: async () => undefined, now: () => ++clock, isOnline: () => true, onStatus: () => undefined, setTimer: () => 0, clearTimer: () => undefined, listen: false });
    engine.start();
    await engine.runPass();
    engine.stop();
    expect(drive.live('casedir').map((f) => drive.pathOf(f.id)).sort()).toEqual(['CaseCapture/Endodontics/Sara Hassan', 'CaseCapture/Orthodontics/Ahmed Mohamed Ali']);
    expect(drive.live('photo').map((f) => drive.pathOf(f.id).replace('CaseCapture/', '')).sort()).toEqual([
      'Endodontics/Sara Hassan/Photos/01 Extraoral.jpg',
      'Endodontics/Sara Hassan/Photos/02 Clinical intraoral photo.jpg',
      'Orthodontics/Ahmed Mohamed Ali/Photos/01 Extraoral (face).jpg',
      'Orthodontics/Ahmed Mohamed Ali/Photos/02 Intraoral.jpg',
      'Orthodontics/Ahmed Mohamed Ali/Photos/03 Extraoral (face) 2.jpg',
    ]);

    // Device B: nothing on it, nothing remembered.
    const { out, cases, ph } = await restoreOnNewDevice(provider());
    expect(out).toMatchObject({ restored: 2, added: 2, unreadable: 0 });
    expect(cases.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(cases.map((c) => c.name)).toEqual(['Ahmed Mohamed Ali', 'Sara Hassan']);
    expect(ph.map((p) => p.id)).toEqual(['c1-p1', 'c1-p2', 'c1-p3', 'c2-p1', 'c2-p2']);
    expect(ph.every((p) => p.pending)).toBe(true); // thumbnails first, the full images come later
  });

  it('from a Drive an OLDER app made (cases/<id>/…, not tidied): the same answer; and after the tidy-up the same again', async () => {
    const cases = [c1(), c2()];
    seedOldDrive(
      drive,
      cases.map((c, i) => ({ id: c.id, patient: c.patient.name, specialty: c.specialty, photos: i === 0 ? 3 : 2, updatedAt: c.updatedAt, json: JSON.stringify(caseBackupFile(c, photos(c.id, i === 0 ? 3 : 2), 1)) })),
    );
    const fromOld = await restoreOnNewDevice(provider());
    expect(fromOld.out).toMatchObject({ restored: 2, unreadable: 0 });
    expect(fromOld.cases.map((c) => c.name)).toEqual(['Ahmed Mohamed Ali', 'Sara Hassan']);
    expect(fromOld.ph.map((p) => p.id)).toEqual(['c1-p1', 'c1-p2', 'c1-p3', 'c2-p1', 'c2-p2']);

    // The tidy-up (named from the case files: this device is empty), then another new device restores again.
    const p = provider();
    for (let i = 0; i < 5; i++) {
      const r = await p.tidy!({
        limit: 10,
        check: () => undefined,
        onProgress: () => undefined,
        local: async () => null,
        fromBackup: (raw) => {
          const f = raw as { case: Parameters<typeof caseDisplayOf>[0]; photos: Parameters<typeof caseDisplayOf>[1] };
          return caseDisplayOf(f.case, f.photos, 'en');
        },
      });
      if (r.finished) break;
    }
    expect(drive.live('casedir').map((f) => drive.pathOf(f.id)).sort()).toEqual(['CaseCapture/Endodontics/Sara Hassan', 'CaseCapture/Orthodontics/Ahmed Mohamed Ali']);
    const fromTidied = await restoreOnNewDevice(provider());
    expect({ cases: fromTidied.cases, ph: fromTidied.ph }).toEqual({ cases: fromOld.cases, ph: fromOld.ph });
  });
});
