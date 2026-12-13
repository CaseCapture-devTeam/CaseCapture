import { describe, expect, it } from 'vitest';
import { caseBackupFile, parseCaseBackup } from '@/features/drive/serialize';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { mergeCaseFields } from './mergeFields';

/** The visits of a case and the place of each photo, on their way between two copies and through a case file. */

describe('the visits of two copies of a case (mergeCaseFields)', () => {
  const visit = (id: string, label = '', date = 1000) => ({ id, label, date });
  it('keeps every visit either copy knows, by id; the winner\'s name for one both have', () => {
    const winner = makeCase('c1', 2000, { visits: [visit('v:1', 'Bonding'), visit('v:2')] });
    const loser = makeCase('c1', 1500, { visits: [visit('v:1', 'Other name'), visit('v:3', 'Debond', 3000)] });
    expect(mergeCaseFields(winner, loser).visits).toEqual([visit('v:1', 'Bonding'), visit('v:2'), visit('v:3', 'Debond', 3000)]);
  });
  it('comes in from the loser when the winner has none, and is absent when neither has any', () => {
    expect(mergeCaseFields(makeCase('c1', 2000), makeCase('c1', 1500, { visits: [visit('v:1')] })).visits).toEqual([visit('v:1')]);
    expect('visits' in mergeCaseFields(makeCase('c1', 2000), makeCase('c1', 1500))).toBe(false);
  });
  it('is the same result whichever copy is the newer', () => {
    const a = makeCase('c1', 2000, { visits: [visit('v:1', 'A')] });
    const b = makeCase('c1', 1500, { visits: [visit('v:2', 'B')] });
    const ids = (c: { visits?: { id: string }[] }) => (c.visits ?? []).map((v) => v.id).sort();
    expect(ids(mergeCaseFields(a, b))).toEqual(ids(mergeCaseFields(b, a)));
  });
});

describe('the case file', () => {
  it('carries the place of each photo and the visits, and reads them back', () => {
    const photos = [makePhoto('c1', 0, { phase: 'd', visit: 'v:1', takenAt: 123 }), makePhoto('c1', 1, { phase: 's', takenAt: 99 }), makePhoto('c1', 2)];
    const file = JSON.parse(JSON.stringify(caseBackupFile(makeCase('c1', 5000, { visits: [{ id: 'v:1', label: 'Bonding', date: 1000 }] }), photos, 1)));
    const parsed = parseCaseBackup(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.photos.map((p) => [p.phase, p.visit, p.takenAt])).toEqual([['d', 'v:1', 123], ['s', undefined, 99], [undefined, undefined, undefined]]);
    expect(parsed.file.case.visits).toEqual([{ id: 'v:1', label: 'Bonding', date: 1000 }]);
  });
  it('drops what is damaged and keeps the rest: the case still opens', () => {
    const file = JSON.parse(JSON.stringify(caseBackupFile(makeCase('c1', 5000, { visits: [{ id: 'v:1', label: 'x', date: 1 }] }), [makePhoto('c1', 0, { phase: 'd', visit: 'v:1', takenAt: 5 }), makePhoto('c1', 1)], 1)));
    file.case.visits = [{ id: 7 }, { id: 'v:2', label: 'ok', date: 5 }, 'x'];
    file.photos[0].phase = 'later';
    file.photos[0].visit = 12;
    file.photos[0].takenAt = 'yesterday';
    file.photos[1].phase = 'f';
    file.photos[1].visit = 'v:9'; // a visit on a photo that is not "during" means nothing
    const parsed = parseCaseBackup(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.case.visits).toEqual([{ id: 'v:2', label: 'ok', date: 5 }]);
    expect('phase' in parsed.file.photos[0]!).toBe(false);
    expect('visit' in parsed.file.photos[0]!).toBe(false);
    expect('takenAt' in parsed.file.photos[0]!).toBe(false);
    expect(parsed.file.photos[1]).toMatchObject({ phase: 'f' });
    expect('visit' in parsed.file.photos[1]!).toBe(false);
  });
  it('an old case file (before the phases) reads as before', () => {
    const old = JSON.parse(JSON.stringify(caseBackupFile(makeCase('c1', 5000), [makePhoto('c1', 0)], 1)));
    expect(parseCaseBackup(old).ok).toBe(true);
    expect('visits' in old.case).toBe(false);
  });
});
