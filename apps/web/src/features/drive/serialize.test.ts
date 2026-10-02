import { describe, expect, it } from 'vitest';
import { makeCase, makePhoto, pic } from './fakeDrive';
import { FORMAT_VERSION, caseBackupFile, libraryBackupFile, parseCaseBackup, parseLibraryBackup, photoSignature } from './serialize';

const roundTrip = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe('what a case file says about its photos', () => {
  it('carries what the pictures in Drive look like (the signature), so another device can tell a replaced image from a moved one', () => {
    const file = caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1);
    expect(file.photos[0]!.sig).toBe(photoSignature(makePhoto('c1', 0)));
  });

  it('a photo restored as a preview passes on the signature it was restored from, never one worked out from the stand-in picture; a stand-in thumbnail is not described either', () => {
    const preview = makePhoto('c1', 0, { pending: true, blob: pic(10), driveSig: '100:10:4x3:image/jpeg' });
    const standIn = makePhoto('c1', 1, { thumbPlaceholder: true, driveSig: null });
    const file = caseBackupFile(makeCase('c1'), [preview, standIn], 1);
    expect(file.photos[0]!.sig).toBe('100:10:4x3:image/jpeg');
    expect('sig' in file.photos[1]!).toBe(false);
    expect('thumbPlaceholder' in file.photos[1]!).toBe(false);
  });
});

describe('parseCaseBackup', () => {
  const good = () => roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as Record<string, unknown>;

  it('accepts what the upload writes', () => {
    const parsed = parseCaseBackup(good());
    expect(parsed.ok).toBe(true);
  });

  it('a deletion note is recognised', () => {
    expect(parseCaseBackup({ formatVersion: 1, kind: 'deleted', caseId: 'c1', deletedAt: 9 })).toEqual({ ok: false, reason: 'deleted', deletedAt: 9 });
    expect(parseCaseBackup({ formatVersion: 1, kind: 'deleted', caseId: 'c1' })).toEqual({ ok: false, reason: 'corrupt' });
  });

  it('a file from a newer version of the app is not read (its meaning is unknown)', () => {
    expect(parseCaseBackup({ ...good(), formatVersion: FORMAT_VERSION + 1 })).toEqual({ ok: false, reason: 'newer' });
  });

  it('damaged or hand-edited files are refused, whatever is wrong with them', () => {
    const bad: unknown[] = [
      null,
      'text',
      [],
      {},
      { ...good(), formatVersion: 0 },
      { ...good(), formatVersion: '1' },
      { ...good(), kind: 'library' },
      { ...good(), case: null },
      { ...good(), case: { ...(good().case as object), id: '' } },
      { ...good(), case: { ...(good().case as object), updatedAt: 'now' } },
      { ...good(), case: { ...(good().case as object), patient: null } },
      { ...good(), case: { ...(good().case as object), findings: 'x' } },
      { ...good(), photos: 'x' },
      { ...good(), photos: [{ id: 'p', order: 0 }] },
      { ...good(), photos: [{ ...(good().photos as object[])[0], id: 'same' }, { ...(good().photos as object[])[0], id: 'same' }] },
    ];
    for (const raw of bad) expect(parseCaseBackup(raw)).toMatchObject({ ok: false, reason: 'corrupt' });
  });
});

describe('parseLibraryBackup', () => {
  it('reads the library file; missing parts become empty; rows that are not objects are dropped', () => {
    const lib = parseLibraryBackup(roundTrip(libraryBackupFile({ learned: [], pairs: [], corrections: [], templates: [], kv: [{ key: 'a', value: 1 }] }, 1)));
    expect(lib).toMatchObject({ kv: [{ key: 'a', value: 1 }], learned: [] });
    expect(parseLibraryBackup({ formatVersion: 1, kind: 'library', learned: [1, null, { id: 'x' }], kv: [{ value: 2 }] })).toMatchObject({ learned: [{ id: 'x' }], kv: [] });
  });
  it('refuses anything else (including a newer version)', () => {
    expect(parseLibraryBackup(null)).toBeNull();
    expect(parseLibraryBackup({ formatVersion: 1, kind: 'case' })).toBeNull();
    expect(parseLibraryBackup({ formatVersion: 2, kind: 'library' })).toBeNull();
  });
});
