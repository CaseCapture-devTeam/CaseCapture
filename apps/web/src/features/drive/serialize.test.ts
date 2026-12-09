import { describe, expect, it } from 'vitest';
import { makeCase, makePhoto, pic } from './fakeDrive';
import { FORMAT_VERSION, caseBackupFile, libraryBackupFile, parseCaseBackup, parseLibraryBackup, photoSignature } from './serialize';
import { saysOf } from '@/features/patientPage/model';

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

describe('parseCaseBackup and the treatment journey', () => {
  const good = () => roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as { case: Record<string, unknown> };
  const withJourney = (journey: unknown) => {
    const f = good();
    f.case.journey = journey;
    return f;
  };

  it('a case without a journey is read as before, and one with a good journey keeps it', () => {
    const none = parseCaseBackup(good());
    expect(none.ok && 'journey' in none.file.case).toBe(false);
    const j = { v: 1, marks: { 'p:0|a': { s: 'done', at: 5 } }, nextVisit: '2026-12-01' };
    const parsed = parseCaseBackup(withJourney(j));
    expect(parsed.ok && parsed.file.case.journey).toEqual(j);
  });

  it('a malformed journey is dropped, the case still opens', () => {
    for (const bad of ['x', 5, [], null, { v: 2, marks: {} }, { marks: {} }]) {
      const parsed = parseCaseBackup(withJourney(bad));
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && 'journey' in parsed.file.case).toBe(false);
    }
  });

  it('a journey with some damaged parts keeps the good parts', () => {
    const parsed = parseCaseBackup(withJourney({ v: 1, marks: { 'p:0|a': { s: 'maybe' }, 'p:0|b': { s: 'skipped' } }, added: 'nope', nextVisit: 'soon' }));
    expect(parsed.ok && parsed.file.case.journey).toEqual({ v: 1, marks: { 'p:0|b': { s: 'skipped' } } });
  });

  it('a case file writes the journey out and reads it back the same', () => {
    const c = { ...makeCase('c1'), journey: { v: 1 as const, stages: { 'p:0': { owner: 'Dr Sara' } } } };
    const back = parseCaseBackup(roundTrip(caseBackupFile(c, [], 1)));
    expect(back.ok && back.file.case.journey).toEqual({ v: 1, stages: { 'p:0': { owner: 'Dr Sara' } } });
  });
});

describe('parseCaseBackup and the patient page', () => {
  const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
  const good = () => roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as { case: Record<string, unknown> };
  const page = { id: 'AAAAAAAAAAAAAAAA', key: KEY, lang: 'ar', photoIds: ['p'], showName: false, say: { 'f:x': 'Mine' }, createdAt: 1, updatedAt: 2, hash: 'h' };
  const withPage = (value: unknown) => {
    const f = good();
    f.case.patientPage = value;
    return f;
  };

  it('a case without a page is read as before, and one with a good page keeps it', () => {
    const none = parseCaseBackup(good());
    expect(none.ok && 'patientPage' in none.file.case).toBe(false);
    const parsed = parseCaseBackup(withPage(page));
    expect(parsed.ok && parsed.file.case.patientPage).toEqual(page);
  });

  it('a damaged page is dropped (never half read), the case still opens', () => {
    for (const bad of ['x', 5, [], null, { ...page, id: 'nope' }, { ...page, key: 'short' }]) {
      const parsed = parseCaseBackup(withPage(bad));
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && 'patientPage' in parsed.file.case).toBe(false);
    }
  });

  it('keeps the wording of each language through a backup, and reads an older page whose one wording belongs to its language', () => {
    const both = { ...page, lang: 'en', say: { 'f:x': 'Mine' }, sayBy: { en: { 'f:x': 'Mine' }, ar: { 'f:x': 'لي' } } };
    const parsed = parseCaseBackup(withPage(both));
    expect(parsed.ok && parsed.file.case.patientPage).toEqual(both);
    // a backup made before the language switch has no sayBy: the page comes back as it was, and its wording is still read as its language's
    const old = parseCaseBackup(withPage(page));
    expect(old.ok && old.file.case.patientPage).toEqual(page);
    expect(old.ok && old.file.case.patientPage && 'sayBy' in old.file.case.patientPage).toBe(false);
    expect(old.ok && saysOf(old.file.case.patientPage!)).toEqual({ en: {}, ar: { 'f:x': 'Mine' } });
    // a damaged sayBy is dropped, the page stays
    const damaged = parseCaseBackup(withPage({ ...page, sayBy: 'no' }));
    expect(damaged.ok && damaged.file.case.patientPage).toEqual(page);
  });

  it('repairs the small things around a good id and key', () => {
    const parsed = parseCaseBackup(withPage({ ...page, lang: 'xx', say: { 'f:a': 5, 'f:b': ' ok ' }, photoIds: 'no' }));
    expect(parsed.ok && parsed.file.case.patientPage).toMatchObject({ lang: 'ar', say: { 'f:b': 'ok' }, photoIds: [] });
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

describe('parseCaseBackup and the finding-or-problem choices', () => {
  const good = () => roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as { case: Record<string, unknown> };

  it('a case file writes them out and reads them back the same; a case without any writes none', () => {
    const k = { v: 1 as const, k: { 'c:straight profile': 'p' as const, 'i:teeth|missing': 'f' as const } };
    const back = parseCaseBackup(roundTrip(caseBackupFile({ ...makeCase('c1'), pointKinds: k }, [], 1)));
    expect(back.ok && back.file.case.pointKinds).toEqual(k);
    const none = parseCaseBackup(good());
    expect(none.ok && 'pointKinds' in none.file.case).toBe(false);
  });

  it('a damaged value is dropped, a usable part is kept, the case still opens', () => {
    for (const bad of ['x', 5, [], null, { v: 2, k: {} }, { v: 1, k: {} }, { v: 1, k: { nokey: 'f', 'c:a': 'maybe' } }]) {
      const f = good();
      f.case.pointKinds = bad;
      const parsed = parseCaseBackup(f);
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && 'pointKinds' in parsed.file.case).toBe(false);
    }
    const f = good();
    f.case.pointKinds = { v: 1, k: { nokey: 'f', 'c:a': 'f', 'c:b': 'x' } };
    const parsed = parseCaseBackup(f);
    expect(parsed.ok && parsed.file.case.pointKinds).toEqual({ v: 1, k: { 'c:a': 'f' } });
  });
});
