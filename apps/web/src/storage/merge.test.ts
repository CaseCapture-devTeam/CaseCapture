import { describe, expect, it } from 'vitest';
import type { CaseCharge, CaseRecord, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import type { CustomTemplate, KV, LearnedItem, PairItem, PhotoCorrection } from './db';
import {
  caseVsTombstone,
  correctionKey,
  decideRemoteCase,
  mergeCase,
  mergeKv,
  mergeLearned,
  mergePair,
  mergePatientPageCharge,
  mergePhoto,
  mergeSnapshot,
  mergeTemplate,
  mergeTombstone,
  mergeTrash,
  newCorrections,
  photoVsTombstone,
  trashDiffers,
} from './merge';

const charge = (cycle: number, chargedAt: number): CaseCharge => ({ cycle, chargedAt, photoHashes: [] });
const caseRec = (over: Partial<CaseRecord> = {}): CaseRecord => ({ id: 'c1', updatedAt: 100, createdAt: 1, syncId: 'sync-a', countedAt: null, charge: null, patient: { name: 'x' }, ...over }) as unknown as CaseRecord;
const photo = (over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id: 'p1', caseId: 'c1', name: 'a.jpg', category: 'extraoral', order: 0, cover: false, w: 1, h: 1, blob: 'FULL' as unknown as Blob, thumb: 'THUMB' as unknown as Blob, mime: 'image/jpeg', createdAt: 10, updatedAt: 10, ...over }) as PhotoRecord;
const tomb = (kind: 'case' | 'photo', refId: string, at: number): Tombstone => ({ id: `${kind}:${refId}`, kind, refId, caseId: 'c1', at });

describe('mergeCase', () => {
  it('the memory that the patient page was paid for is never lost, whichever copy wins', () => {
    const device = caseRec({ updatedAt: 100, patientPageCharge: { chargedAt: 50 } });
    expect(mergeCase(device, caseRec({ updatedAt: 200 }))?.patientPageCharge).toEqual({ chargedAt: 50 });
    expect(mergeCase(caseRec({ updatedAt: 100 }), caseRec({ updatedAt: 200, patientPageCharge: { chargedAt: 60 } }))?.patientPageCharge).toEqual({ chargedAt: 60 });
    expect(mergeCase(device, caseRec({ updatedAt: 200, patientPageCharge: { chargedAt: 70 } }))?.patientPageCharge).toEqual({ chargedAt: 70 });
    expect(mergeCase(device, caseRec({ updatedAt: 200 }))).not.toHaveProperty('team');
    expect(mergePatientPageCharge({ chargedAt: 9 }, { chargedAt: 9 })).toEqual({ chargedAt: 9 });
  });
  it('adds a case that is not on the device', () => {
    const inc = caseRec();
    expect(mergeCase(undefined, inc)).toEqual(inc);
  });
  it('the newer copy wins in both directions, and the device keeps its copy on a tie', () => {
    const device = caseRec({ updatedAt: 100, patient: { name: 'device' } as never });
    const newer = caseRec({ updatedAt: 200, patient: { name: 'file' } as never });
    const older = caseRec({ updatedAt: 50, patient: { name: 'old file' } as never });
    expect(mergeCase(device, newer)?.patient.name).toBe('file');
    expect(mergeCase(newer, device)).toBeNull(); // the device has the newer one
    expect(mergeCase(device, older)).toBeNull();
    expect(mergeCase(device, caseRec({ updatedAt: 100, patient: { name: 'tie' } as never }))).toBeNull();
  });
  it('keeps the sync id and the counted stamp of the device when the file has none (old backup), else creates one', () => {
    const device = caseRec({ updatedAt: 1, syncId: 'device-sync', countedAt: 77 });
    const oldFile = caseRec({ updatedAt: 2 });
    delete (oldFile as Partial<CaseRecord>).syncId;
    delete (oldFile as Partial<CaseRecord>).countedAt;
    const merged = mergeCase(device, oldFile)!;
    expect(merged.syncId).toBe('device-sync');
    expect(merged.countedAt).toBe(77);
    const fresh = mergeCase(undefined, oldFile, () => 'made-up')!;
    expect(fresh.syncId).toBe('made-up');
    expect(fresh.countedAt).toBeNull();
    // a sync id in the file is not replaced
    expect(mergeCase(device, caseRec({ updatedAt: 2, syncId: 'file-sync' }))!.syncId).toBe('file-sync');
  });
  it('keeps the newer paid-export memory whichever copy wins', () => {
    const device = caseRec({ updatedAt: 1, charge: charge(2, 500) });
    expect(mergeCase(device, caseRec({ updatedAt: 9, charge: charge(1, 900) }))!.charge).toEqual(charge(2, 500));
    expect(mergeCase(device, caseRec({ updatedAt: 9, charge: charge(3, 100) }))!.charge).toEqual(charge(3, 100));
    expect(mergeCase(device, caseRec({ updatedAt: 9, charge: null }))!.charge).toEqual(charge(2, 500));
  });
  it('the treatment journey travels with the winning copy (whole record, newest wins), and an older copy without one does not erase it', () => {
    const journey = { v: 1 as const, marks: { 'p:0|a': { s: 'done' as const, at: 5 } }, stages: { 'p:0': { owner: 'Dr Sara' } }, added: [{ id: 'x:1', specialty: 'implant', title: 'Implant', steps: [] }] };
    const device = caseRec({ updatedAt: 100 });
    expect(mergeCase(device, caseRec({ updatedAt: 200, journey }))!.journey).toEqual(journey);
    expect(mergeCase(caseRec({ updatedAt: 100, journey }), caseRec({ updatedAt: 50 }))).toBeNull();
    // the newer copy has none (the dentist cleared everything): that is the newer truth
    expect(mergeCase(caseRec({ updatedAt: 100, journey }), caseRec({ updatedAt: 200 }))!.journey).toBeUndefined();
    // a field this version does not know about survives as well
    const future = { ...caseRec({ updatedAt: 300 }), somethingNew: 1 } as unknown as CaseRecord;
    expect((mergeCase(device, future) as unknown as { somethingNew: number }).somethingNew).toBe(1);
  });
  it('does not change the object it was given', () => {
    const inc = caseRec();
    delete (inc as Partial<CaseRecord>).syncId;
    mergeCase(undefined, inc, () => 'x');
    expect(inc.syncId).toBeUndefined();
  });
});

describe('mergePhoto', () => {
  it('"not sorted yet" follows the newer copy: a choice made on another device clears it here, and a newer unsure copy sets it', () => {
    const waiting = photo({ category: 'extraoral', unsure: true, updatedAt: 10 });
    const chosen = mergePhoto(waiting, photo({ category: 'intraoral', updatedAt: 20 }))!;
    expect(chosen.category).toBe('intraoral');
    expect('unsure' in chosen).toBe(false);
    expect(mergePhoto(photo({ updatedAt: 10 }), photo({ category: 'x', unsure: true, updatedAt: 20 }))!.unsure).toBe(true);
    // an older copy changes nothing
    expect(mergePhoto(waiting, photo({ category: 'intraoral', updatedAt: 5 }))).toBeNull();
  });
  it('keeps the photo fingerprint, and takes the newer copy fingerprint when the device has none', () => {
    const fp = 'A'.repeat(86) + '==';
    expect(mergePhoto(photo({ updatedAt: 10 }), photo({ updatedAt: 20, embed: fp }))!.embed).toBe(fp);
    expect(mergePhoto(photo({ updatedAt: 10, embed: 'B'.repeat(86) + '==' }), photo({ updatedAt: 20, embed: fp }))!.embed).toBe('B'.repeat(86) + '==');
  });
  it('adds a photo that is not on the device and leaves an identical one alone', () => {
    expect(mergePhoto(undefined, photo())).toEqual(photo());
    expect(mergePhoto(photo(), photo())).toBeNull();
  });
  it('an incoming photo with a newer stamp replaces the details but keeps the device image', () => {
    const device = photo({ category: 'extraoral', order: 0, cover: false, updatedAt: 10 });
    const inc = photo({ name: 'renamed.jpg', category: 'intraoral', order: 3, cover: true, updatedAt: 20, blob: 'OTHER' as unknown as Blob });
    const merged = mergePhoto(device, inc)!;
    expect(merged).toMatchObject({ name: 'renamed.jpg', category: 'intraoral', order: 3, cover: true, updatedAt: 20, blob: 'FULL', thumb: 'THUMB' });
  });
  it('an older or equal stamp changes nothing', () => {
    const device = photo({ category: 'intraoral', updatedAt: 20 });
    expect(mergePhoto(device, photo({ category: 'extraoral', updatedAt: 10 }))).toBeNull();
    expect(mergePhoto(device, photo({ category: 'extraoral', updatedAt: 20 }))).toBeNull();
  });
  it('a photo from before v5 (no stamp) counts as changed when it was added', () => {
    const device = photo({ updatedAt: undefined, createdAt: 10, category: 'intraoral' });
    expect(mergePhoto(device, photo({ updatedAt: undefined, createdAt: 10, category: 'x' }))).toBeNull();
    expect(mergePhoto(device, photo({ updatedAt: 11, category: 'x' }))?.category).toBe('x');
  });
  it('where the photo sits in the treatment (phase, visit, camera date) comes with a newer copy, and a move out of a visit drops the visit', () => {
    const device = photo({ updatedAt: 10, phase: 'd', visit: 'v:a', takenAt: 5 });
    expect(mergePhoto(device, photo({ updatedAt: 20, phase: 'f' }))).toMatchObject({ phase: 'f', takenAt: 5 });
    expect(mergePhoto(device, photo({ updatedAt: 20, phase: 'f' }))!.visit).toBeUndefined();
    expect(mergePhoto(device, photo({ updatedAt: 20, phase: 'd', visit: 'v:b', takenAt: 6 }))).toMatchObject({ phase: 'd', visit: 'v:b', takenAt: 6 });
    // an older copy changes nothing
    expect(mergePhoto(device, photo({ updatedAt: 5, phase: 'f' }))).toBeNull();
  });
  it('a newer copy that says nothing about the place (an older app version) leaves the place as it is', () => {
    const device = photo({ updatedAt: 10, phase: 'd', visit: 'v:a', takenAt: 5 });
    const merged = mergePhoto(device, photo({ updatedAt: 20, category: 'intraoral' }))!;
    expect([merged.category, merged.phase, merged.visit, merged.takenAt]).toEqual(['intraoral', 'd', 'v:a', 5]);
  });
  it('a photo not on the device yet comes in with its place', () => {
    expect(mergePhoto(undefined, photo({ phase: 's', takenAt: 9 }))).toMatchObject({ phase: 's', takenAt: 9 });
  });
  it('a pending copy never replaces a full image, even when it is newer', () => {
    const device = photo({ updatedAt: 10 });
    const inc = photo({ updatedAt: 99, category: 'intraoral', pending: true, blob: 'EMPTY' as unknown as Blob, thumb: 'T2' as unknown as Blob });
    const merged = mergePhoto(device, inc)!;
    expect(merged.category).toBe('intraoral');
    expect(merged.blob).toBe('FULL');
    expect(merged.thumb).toBe('THUMB');
    expect(merged.pending).toBeFalsy();
  });
  it('a full image does replace a pending one, and a pending photo can be added when there is nothing yet', () => {
    const device = photo({ pending: true, blob: 'EMPTY' as unknown as Blob });
    const merged = mergePhoto(device, photo({ blob: 'REAL' as unknown as Blob }))!;
    expect(merged.blob).toBe('REAL');
    expect(merged.pending).toBe(false);
    expect(mergePhoto(undefined, photo({ pending: true }))?.pending).toBe(true);
  });
  it('fills in a missing fingerprint but never replaces one', () => {
    expect(mergePhoto(photo(), photo({ hash: 'aaaaaaaaaaaaaaaa' }))?.hash).toBe('aaaaaaaaaaaaaaaa');
    expect(mergePhoto(photo({ hash: 'bbbbbbbbbbbbbbbb' }), photo({ hash: 'aaaaaaaaaaaaaaaa', updatedAt: 99 }))?.hash).toBe('bbbbbbbbbbbbbbbb');
  });
});

describe('the add-if-missing and newer-wins rules of the other tables', () => {
  it('snapshots, learned values and settings are never overwritten', () => {
    const snap = { id: 's', caseId: 'c1', at: 1, label: 'x', data: {} } as Snapshot;
    expect(mergeSnapshot(undefined, snap)).toBe(snap);
    expect(mergeSnapshot(snap, { ...snap, label: 'y' })).toBeNull();
    const learned = { id: 'f::x', field: 'f', value: 'x', count: 1, lastUsed: 1, custom: false, pinned: false, hidden: false } as LearnedItem;
    expect(mergeLearned(undefined, learned)).toBe(learned);
    expect(mergeLearned(learned, { ...learned, count: 50 })).toBeNull();
    const kv: KV = { key: 'settings', value: 1 };
    expect(mergeKv(undefined, kv)).toBe(kv);
    expect(mergeKv(kv, { key: 'settings', value: 2 })).toBeNull();
  });
  it('templates: the newer wins, a tie keeps the device', () => {
    const tpl = (updatedAt: number, name = 't') => ({ id: 't1', baseId: 'b', updatedAt, name }) as unknown as CustomTemplate;
    expect(mergeTemplate(undefined, tpl(1))).toEqual(tpl(1));
    expect(mergeTemplate(tpl(1), tpl(2, 'new'))).toEqual(tpl(2, 'new'));
    expect(mergeTemplate(tpl(2), tpl(1))).toBeNull();
    expect(mergeTemplate(tpl(2), tpl(2, 'same'))).toBeNull();
  });
  it('pairs: the higher count wins', () => {
    const pair = (count: number): PairItem => ({ id: 'a||b', a: 'a', b: 'b', count });
    expect(mergePair(undefined, pair(2))).toEqual(pair(2));
    expect(mergePair(pair(2), pair(5))).toEqual(pair(5));
    expect(mergePair(pair(5), pair(2))).toBeNull();
    expect(mergePair(pair(5), pair(5))).toBeNull();
  });
});

describe('corrections', () => {
  const corr = (over: Partial<PhotoCorrection> = {}): PhotoCorrection => ({ id: 9, specialty: 'ortho', features: [1, 2, 3], nameHint: 'h', from: 'a', to: 'b', at: 5, ...over });
  it('the key is specialty + features + from + to + at (not the row number or the name hint)', () => {
    expect(correctionKey(corr())).toBe(correctionKey(corr({ id: 1, nameHint: 'other' })));
    for (const over of [{ specialty: 'x' }, { features: [1, 2] }, { from: 'z' }, { to: 'z' }, { at: 6 }] as Partial<PhotoCorrection>[]) {
      expect(correctionKey(corr(over))).not.toBe(correctionKey(corr()));
    }
  });
  it('only the ones that are new come through, without row numbers, and a repeat inside the file counts once', () => {
    const fresh = newCorrections([corr({ id: 1 })], [corr({ id: 7 }), corr({ at: 6, id: 8 }), corr({ at: 6, id: 9 })]);
    expect(fresh).toEqual([{ specialty: 'ortho', features: [1, 2, 3], nameHint: 'h', from: 'a', to: 'b', at: 6 }]);
  });
});

describe('deletions (tombstones)', () => {
  it('a case: a tombstone beats the case whatever its updatedAt (saved later, clock ahead); only a case brought back from a file AFTER the note wins; no note: the case', () => {
    expect(caseVsTombstone(caseRec({ updatedAt: 100 }), tomb('case', 'c1', 101))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 100 }), tomb('case', 'c1', 99))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 100 }), tomb('case', 'c1', 100))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 9_999_999_999 }), tomb('case', 'c1', 100))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 100, revivedAt: 150 }), tomb('case', 'c1', 149))).toBe('case');
    expect(caseVsTombstone(caseRec({ updatedAt: 100, revivedAt: 150 }), tomb('case', 'c1', 150))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 100, revivedAt: 150 }), tomb('case', 'c1', 151))).toBe('tombstone');
    expect(caseVsTombstone(caseRec({ updatedAt: 100 }), undefined)).toBe('case');
  });
  it('a photo uses its stamp, or the time it was added when it has none', () => {
    expect(photoVsTombstone(photo({ updatedAt: 10 }), tomb('photo', 'p1', 11))).toBe('tombstone');
    expect(photoVsTombstone(photo({ updatedAt: 20 }), tomb('photo', 'p1', 11))).toBe('photo');
    expect(photoVsTombstone(photo({ updatedAt: undefined, createdAt: 30 }), tomb('photo', 'p1', 11))).toBe('photo');
    expect(photoVsTombstone(photo({ updatedAt: undefined, createdAt: 5 }), tomb('photo', 'p1', 11))).toBe('tombstone');
  });
  it('two notes about the same deletion: the later one is kept, a tie keeps the device', () => {
    expect(mergeTombstone(undefined, tomb('case', 'c1', 5))?.at).toBe(5);
    expect(mergeTombstone(tomb('case', 'c1', 5), tomb('case', 'c1', 9))?.at).toBe(9);
    expect(mergeTombstone(tomb('case', 'c1', 9), tomb('case', 'c1', 5))).toBeNull();
    expect(mergeTombstone(tomb('case', 'c1', 9), tomb('case', 'c1', 9))).toBeNull();
  });
});

describe('decideRemoteCase (what to do about a case Drive lists)', () => {
  const here = (updatedAt: number, driveSyncedAt: number | null) => ({ updatedAt, driveSyncedAt });
  const there = (updatedAt: number, deleted = false) => ({ updatedAt, deleted });

  it('a case that is not here is restored; with a deletion note here only the case file can say whether it was brought back from a file after the note (the listing alone cannot)', () => {
    expect(decideRemoteCase(undefined, undefined, there(100))).toBe('restore');
    // listing only: read the file
    expect(decideRemoteCase(undefined, { at: 200 }, there(100))).toBe('check_revival');
    expect(decideRemoteCase(undefined, { at: 50 }, there(100))).toBe('check_revival');
    // the file was read: not brought back after the note (however new the copy is) = stays deleted; brought back later than the note = comes in
    expect(decideRemoteCase(undefined, { at: 200 }, { ...there(100), revivedAt: null })).toBe('skip');
    expect(decideRemoteCase(undefined, { at: 50 }, { ...there(999_999), revivedAt: null })).toBe('skip');
    expect(decideRemoteCase(undefined, { at: 200 }, { ...there(100), revivedAt: 150 })).toBe('skip');
    expect(decideRemoteCase(undefined, { at: 200 }, { ...there(100), revivedAt: 201 })).toBe('restore');
  });

  it('the same time on both sides: nothing to do', () => {
    expect(decideRemoteCase(here(100, 100), undefined, there(100))).toBe('skip');
    expect(decideRemoteCase(here(100, null), undefined, there(100))).toBe('skip');
  });

  it('newer in Drive and nothing changed here since they matched: restore; changed here too (or never matched): the newer wins, the older is saved', () => {
    expect(decideRemoteCase(here(100, 100), undefined, there(150))).toBe('restore');
    expect(decideRemoteCase(here(120, 100), undefined, there(150))).toBe('restore_conflict');
    expect(decideRemoteCase(here(120, null), undefined, there(150))).toBe('restore_conflict');
  });

  it('newer here: nothing to restore, unless Drive changed too since they matched (then the other copy is saved as a version)', () => {
    expect(decideRemoteCase(here(200, 100), undefined, there(100))).toBe('skip');
    expect(decideRemoteCase(here(200, 200), undefined, there(150))).toBe('skip');
    expect(decideRemoteCase(here(200, 100), undefined, there(150))).toBe('keep_local_conflict');
    expect(decideRemoteCase(here(200, null), undefined, there(150))).toBe('keep_local_conflict');
  });

  it('a deletion note in Drive removes the case here whatever its updatedAt; only a case brought back from a file after the note stays and goes back; not here: just remembered', () => {
    expect(decideRemoteCase(here(100, 100), undefined, there(150, true))).toBe('delete_local');
    expect(decideRemoteCase(here(150, 100), undefined, there(150, true))).toBe('delete_local');
    expect(decideRemoteCase(here(200, 100), undefined, there(150, true))).toBe('delete_local');
    expect(decideRemoteCase({ ...here(200, 100), revivedAt: 151 }, undefined, there(150, true))).toBe('keep_local_reupload');
    expect(decideRemoteCase({ ...here(200, 100), revivedAt: 150 }, undefined, there(150, true))).toBe('delete_local');
    expect(decideRemoteCase(undefined, undefined, there(150, true))).toBe('record_deletion');
    expect(decideRemoteCase(undefined, { at: 150 }, there(150, true))).toBe('skip');
    expect(decideRemoteCase(undefined, { at: 100 }, there(150, true))).toBe('record_deletion');
  });
});

describe('mergePhoto and pending photos (the guard behind every restore)', () => {
  it('a pending copy never replaces a full image on the device; a full image replaces a pending one', () => {
    const full = photo({ blob: 'FULL' as unknown as Blob, pending: false });
    const pendingIn = photo({ blob: 'THUMBSTANDIN' as unknown as Blob, pending: true, updatedAt: 99 });
    const merged = mergePhoto(full, pendingIn)!;
    expect(merged.blob).toBe('FULL');
    expect(merged.pending).toBeFalsy();
    const upgraded = mergePhoto(photo({ blob: 'STANDIN' as unknown as Blob, pending: true }), photo({ blob: 'REAL' as unknown as Blob, pending: false }))!;
    expect(upgraded.blob).toBe('REAL');
    expect(upgraded.pending).toBe(false);
  });
});

describe('the trash as its own fact', () => {
  const copy = (deletedAt: number | null, trashAct?: { at: number; on: boolean }) => ({ deletedAt, ...(trashAct ? { trashAct } : {}) });

  it('the later stamp decides, whichever copy is newer in content; on a tie the own copy of the device stays', () => {
    expect(mergeTrash(copy(null, { at: 5, on: false }), copy(9, { at: 9, on: true }))).toEqual({ deletedAt: 9, trashAct: { at: 9, on: true } });
    expect(mergeTrash(copy(9, { at: 9, on: true }), copy(null, { at: 12, on: false }))).toEqual({ deletedAt: null, trashAct: { at: 12, on: false } });
    expect(mergeTrash(copy(9, { at: 9, on: true }), copy(null, { at: 9, on: false }))).toEqual({ deletedAt: 9, trashAct: { at: 9, on: true } });
  });

  it('a copy without the stamp counts as never: the stamped side wins, even a restore against a trashed copy from an older version', () => {
    expect(mergeTrash(copy(null), copy(9, { at: 9, on: true }))).toEqual({ deletedAt: 9, trashAct: { at: 9, on: true } });
    expect(mergeTrash(copy(null, { at: 3, on: false }), copy(50))).toEqual({ deletedAt: null, trashAct: { at: 3, on: false } });
  });

  it('neither has a stamp (both written by older versions): a trashed copy wins, the own copy of the device if both are trashed', () => {
    expect(mergeTrash(copy(null), copy(7))).toEqual({ deletedAt: 7 });
    expect(mergeTrash(copy(7), copy(null))).toEqual({ deletedAt: 7 });
    expect(mergeTrash(copy(7), copy(8))).toEqual({ deletedAt: 7 });
    expect(mergeTrash(copy(null), copy(null))).toEqual({ deletedAt: null });
  });

  it('trashDiffers: in or out, or another action', () => {
    expect(trashDiffers(copy(null), copy(null))).toBe(false);
    expect(trashDiffers(copy(5, { at: 5, on: true }), copy(5, { at: 5, on: true }))).toBe(false);
    expect(trashDiffers(copy(5, { at: 5, on: true }), copy(null))).toBe(true);
    expect(trashDiffers(copy(null, { at: 6, on: false }), copy(null))).toBe(true);
  });

  it('mergeCase keeps the later "brought back from a file" time whichever copy wins', () => {
    expect(mergeCase(caseRec({ updatedAt: 100, revivedAt: 300 }), caseRec({ updatedAt: 200, revivedAt: 250 }))?.revivedAt).toBe(300);
    expect(mergeCase(caseRec({ updatedAt: 100 }), caseRec({ updatedAt: 200, revivedAt: 250 }))?.revivedAt).toBe(250);
    expect(mergeCase(caseRec({ updatedAt: 100 }), caseRec({ updatedAt: 200 }))?.revivedAt).toBeUndefined();
  });
});

describe('mergeKv: the weekly streak and the "seen / dismissed" memories', () => {
  it('the weeks of both copies are united (either order), nothing changes when the device already has them all', () => {
    const mine: KV = { key: 'engage.weeks', value: ['2026-09-26', '2026-10-03'] };
    expect(mergeKv(undefined, { key: 'engage.weeks', value: ['2026-10-10'] })).toEqual({ key: 'engage.weeks', value: ['2026-10-10'] });
    expect(mergeKv(mine, { key: 'engage.weeks', value: ['2026-10-10', '2026-10-03'] })).toEqual({ key: 'engage.weeks', value: ['2026-09-26', '2026-10-03', '2026-10-10'] });
    expect(mergeKv({ key: 'engage.weeks', value: ['2026-10-10'] }, mine)).toEqual({ key: 'engage.weeks', value: ['2026-09-26', '2026-10-03', '2026-10-10'] });
    expect(mergeKv(mine, { key: 'engage.weeks', value: ['2026-10-03'] })).toBeNull();
    expect(mergeKv(mine, { key: 'engage.weeks', value: 'garbage' })).toBeNull();
    // at most 120 weeks, the newest
    const many = Array.from({ length: 130 }, (_, i) => new Date(Date.UTC(2024, 0, 6 + 7 * i)).toISOString().slice(0, 10));
    const merged = mergeKv(undefined, { key: 'engage.weeks', value: many })!.value as string[];
    expect(merged).toHaveLength(120);
    expect(merged.at(-1)).toBe(many.at(-1));
  });

  it('a memory that travels in a backup merges instead of being skipped: it never goes down', () => {
    expect(mergeKv({ key: 'howItWorks.seenStoryVersion', value: 4 }, { key: 'howItWorks.seenStoryVersion', value: 6 })).toEqual({ key: 'howItWorks.seenStoryVersion', value: 6 });
    expect(mergeKv({ key: 'howItWorks.seenStoryVersion', value: 6 }, { key: 'howItWorks.seenStoryVersion', value: 4 })).toBeNull();
    expect(mergeKv({ key: 'engage.checklist.dismissed', value: false }, { key: 'engage.checklist.dismissed', value: true })).toEqual({ key: 'engage.checklist.dismissed', value: true });
    expect(mergeKv({ key: 'engage.checklist.dismissed', value: true }, { key: 'engage.checklist.dismissed', value: false })).toBeNull();
    expect(mergeKv({ key: 'howItWorks.watchedParts', value: [1] }, { key: 'howItWorks.watchedParts', value: [2] })).toEqual({ key: 'howItWorks.watchedParts', value: [1, 2] });
    expect(mergeKv({ key: 'engage.summary.seen', value: ['2026-09'] }, { key: 'engage.summary.seen', value: ['2026-08'] })).toEqual({ key: 'engage.summary.seen', value: ['2026-08', '2026-09'] });
    // any other setting stays add-if-missing
    expect(mergeKv({ key: 'push.enabled', value: true }, { key: 'push.enabled', value: false })).toBeNull();
    expect(mergeKv({ key: 'cc.rail', value: 'open' }, { key: 'cc.rail', value: 'shut' })).toBeNull();
  });
});
