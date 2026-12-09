import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { ChipLog } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { caseBackupFile, parseCaseBackup } from '@/features/drive/serialize';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { blankCase, duplicateCase } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));

const roundTrip = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;
const log: ChipLog = { v: 1, born: { 'f|caries 16': 5, 'r:row1': 5 }, gone: { 's:0|polish': 6, 'g:x:ab12': 6 } };

describe('the chip memory travels in the case file (Drive, backup) and nowhere else', () => {
  const file = (value?: unknown) => {
    const f = roundTrip(caseBackupFile(makeCase('c1'), [makePhoto('c1', 0)], 1)) as { case: Record<string, unknown> };
    if (value !== undefined) f.case.chipLog = value;
    return f;
  };

  it('a case file writes it out and reads it back the same', () => {
    const back = parseCaseBackup(roundTrip(caseBackupFile({ ...makeCase('c1'), chipLog: log }, [makePhoto('c1', 0)], 1)));
    expect(back.ok && back.file.case.chipLog).toEqual(log);
  });

  it('an older app\'s file without it is fine, and a case without it writes none', () => {
    const parsed = parseCaseBackup(file());
    expect(parsed.ok && 'chipLog' in parsed.file.case).toBe(false);
    expect('chipLog' in caseBackupFile(makeCase('c1'), [], 1).case).toBe(false);
  });

  it('a damaged value is dropped (the case still opens) and a half-damaged one keeps its good part', () => {
    for (const bad of ['x', 5, null, [], { v: 2, born: { a: 1 } }, { v: 1, born: 'x' }, { v: 1, born: { a: 'x' } }]) {
      const parsed = parseCaseBackup(file(bad));
      expect(parsed.ok, JSON.stringify(bad)).toBe(true);
      expect(parsed.ok && 'chipLog' in parsed.file.case).toBe(false);
    }
    const half = parseCaseBackup(file({ v: 1, born: { 'f|a': 3, bad: 'x' }, gone: 7, extra: 1 }));
    expect(half.ok && half.file.case.chipLog).toEqual({ v: 1, born: { 'f|a': 3 } });
    // the keys of a whole stage and a whole plan row are read like any other (a file from a newer app); damaged times of them are dropped the same way
    const kinds = parseCaseBackup(file({ v: 1, born: { 'r:row1': 3, 'r:bad': -1 }, gone: { 'g:x:ab12': 4, 'g:x:nan': 'x' } }));
    expect(kinds.ok && kinds.file.case.chipLog).toEqual({ v: 1, born: { 'r:row1': 3 }, gone: { 'g:x:ab12': 4 } });
  });
});

describe('duplicating a case drops the chip memory', () => {
  let userId = '';
  let n = 0;
  beforeEach(async () => {
    userId = `chiplog-repo-${++n}`;
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('a plain duplicate and "use as template" start without it; the original keeps its own', async () => {
    const c = blankCase(getSpecialty('ortho'));
    c.chipLog = log;
    await db.cases.add(c);
    const copy = (await db.cases.get((await duplicateCase(c.id, false))!))!;
    const tpl = (await db.cases.get((await duplicateCase(c.id, true))!))!;
    expect('chipLog' in copy).toBe(false);
    expect('chipLog' in tpl).toBe(false);
    expect((await db.cases.get(c.id))!.chipLog).toEqual(log);
  });
});

describe('the finding-or-problem choices do not travel to a copy of the case', () => {
  const userId = 'point-kinds-travel';
  beforeEach(async () => {
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('a plain duplicate keeps them (same patient), "use as template" starts without them; the original keeps its own', async () => {
    const c = blankCase(getSpecialty('ortho'));
    c.pointKinds = { v: 1, k: { 'c:straight profile': 'p' } };
    await db.cases.add(c);
    const copy = (await db.cases.get((await duplicateCase(c.id, false))!))!;
    const tpl = (await db.cases.get((await duplicateCase(c.id, true))!))!;
    expect(copy.pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'p' } });
    expect('pointKinds' in tpl).toBe(false);
    expect((await db.cases.get(c.id))!.pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'p' } });
  });
});
