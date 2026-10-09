import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { mergeCase } from '@/storage/merge';
import { caseBackupFile, parseCaseBackup } from '@/features/drive/serialize';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { fingerprintOf } from '@/features/export/kept';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { toSharedBody } from '@/features/team/body';
import { blankCase, duplicateCase } from './repo';
import { restoreRoles, rolesOf } from './editor/usePhotoActions';
import { addPointPhoto } from './pointPhotos';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));

const pp: PointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: 'ph1', t: '47' }], 'c:bruxism': [{ id: 'ph1' }, { id: 'ghost' }] } };
const roundTrip = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe('the photos of the diagnosis points travel with the case', () => {
  const rec = (over: Partial<CaseRecord> = {}) => ({ id: 'c1', updatedAt: 100, createdAt: 1, syncId: 's', countedAt: null, charge: null, patient: { name: 'x' }, ...over }) as unknown as CaseRecord;

  it('"newest wins" keeps them with the winning copy, and an older copy without them does not erase them', () => {
    expect(mergeCase(rec({ updatedAt: 100 }), rec({ updatedAt: 200, pointPhotos: pp }))!.pointPhotos).toEqual(pp);
    expect(mergeCase(rec({ updatedAt: 100, pointPhotos: pp }), rec({ updatedAt: 50 }))).toBeNull();
    // the newer copy has none: the points were cleared on purpose
    expect(mergeCase(rec({ updatedAt: 100, pointPhotos: pp }), rec({ updatedAt: 200 }))!.pointPhotos).toBeUndefined();
  });

  it('a Drive case file writes them out and reads them back the same', () => {
    const c = { ...makeCase('c1'), pointPhotos: pp };
    const back = parseCaseBackup(roundTrip(caseBackupFile(c, [makePhoto('c1', 0)], 1)));
    expect(back.ok && back.file.case.pointPhotos).toEqual(pp);
  });

  it('a damaged value is dropped (the case still opens) and a half-damaged one keeps its good part', () => {
    const file = (value: unknown) => {
      const f = roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as { case: Record<string, unknown> };
      f.case.pointPhotos = value;
      return f;
    };
    for (const bad of ['x', 5, [], null, { v: 2, points: {} }, { points: {} }, { v: 1, points: {} }, { v: 1, points: { nokey: [{ id: 'a' }] } }]) {
      const parsed = parseCaseBackup(file(bad));
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && 'pointPhotos' in parsed.file.case).toBe(false);
    }
    const some = parseCaseBackup(file({ v: 1, points: { 'c:a': [{ id: 'p1', t: 'bad' }, { id: 5 }], 'c:b': 'x' } }));
    expect(some.ok && some.file.case.pointPhotos).toEqual({ v: 1, points: { 'c:a': [{ id: 'p1' }] } });
  });

  it('a case without them reads as before', () => {
    const none = parseCaseBackup(roundTrip(caseBackupFile(makeCase('c1'), [], 1)));
    expect(none.ok && 'pointPhotos' in none.file.case).toBe(false);
  });
});

describe('the export fingerprint', () => {
  it('is exactly what it was for a case without links (also an emptied one), and changes when a photo is put on a point or taken off', () => {
    const { c, photos } = fixtureCase('endo');
    const before = fingerprintOf(c, photos);
    expect(fingerprintOf({ ...c, pointPhotos: undefined }, photos)).toBe(before);
    expect(fingerprintOf({ ...c, pointPhotos: { v: 1, points: {} } }, photos)).toBe(before);
    const linked = { ...c, pointPhotos: addPointPhoto(undefined, 'c:bruxism', photos[0]!.id) };
    expect(fingerprintOf(linked, photos)).not.toBe(before);
    expect(fingerprintOf({ ...linked, pointPhotos: addPointPhoto(undefined, 'c:bruxism', photos[1]!.id) }, photos)).not.toBe(fingerprintOf(linked, photos));
  });
});

describe('what the team gets', () => {
  it('the shared copy does not carry the photos of the points (the team builder adds them on purpose)', () => {
    const { c, sp } = fixtureCase('endo');
    const withLinks = { ...c, pointPhotos: pp };
    const body = toSharedBody(withLinks, sp, [], { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: 'salt' } as never);
    expect(JSON.stringify(body)).not.toContain('pointPhotos');
    expect(JSON.stringify(body)).not.toContain('bruxism');
  });
});

describe('a photo that is deleted comes back on its points with the same undo', () => {
  it('remembers the points and the tooth, and links them again', () => {
    const c = { ...blankCase(getSpecialty('ortho')), pointPhotos: pp };
    const roles = rolesOf(c, 'ph1');
    expect(roles.points).toEqual([{ key: 'i:teeth|caries.deep', t: '47' }, { key: 'c:bruxism' }]);
    const d = { ...c, pointPhotos: undefined } as CaseRecord;
    restoreRoles(d, 'ph1', roles);
    expect(d.pointPhotos).toEqual({ v: 1, points: { 'i:teeth|caries.deep': [{ id: 'ph1', t: '47' }], 'c:bruxism': [{ id: 'ph1' }] } });
    expect(rolesOf(c, 'zz').points).toEqual([]);
  });
});

describe('duplicating a case with photos on its points', () => {
  let userId = '';
  let n = 0;
  beforeEach(async () => {
    userId = `point-photos-repo-${++n}`;
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });
  const seed = async () => {
    const c = blankCase(getSpecialty('ortho'));
    c.pointPhotos = pp;
    await db.cases.add(c);
    await db.photos.add({ id: 'ph1', caseId: c.id, name: 'a.jpg', category: 'diagnosis', order: 0, cover: false, w: 1, h: 1, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1 });
    return c;
  };

  it('a plain duplicate links the COPIES of the photos (a link to a photo that was not copied is dropped); the original keeps its own', async () => {
    const c = await seed();
    const copy = (await db.cases.get((await duplicateCase(c.id, false))!))!;
    const [copied] = await db.photos.where('caseId').equals(copy.id).toArray();
    expect(copied!.id).not.toBe('ph1');
    expect(copy.pointPhotos).toEqual({ v: 1, points: { 'i:teeth|caries.deep': [{ id: copied!.id, t: '47' }], 'c:bruxism': [{ id: copied!.id }] } });
    expect((await db.cases.get(c.id))!.pointPhotos).toEqual(pp);
  });

  it('"use as template" copies no photos, so it keeps no links', async () => {
    const c = await seed();
    const tpl = (await db.cases.get((await duplicateCase(c.id, true))!))!;
    expect('pointPhotos' in tpl).toBe(false);
  });

  it('a case without links duplicates exactly as before', async () => {
    const c = blankCase(getSpecialty('ortho'));
    await db.cases.add(c);
    expect('pointPhotos' in (await db.cases.get((await duplicateCase(c.id, false))!))!).toBe(false);
  });
});
