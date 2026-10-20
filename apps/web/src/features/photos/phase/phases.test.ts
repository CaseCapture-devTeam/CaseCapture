import { describe, expect, it } from 'vitest';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { addDays, albumBoxes, cleanPlaceFields, dayKey, dayOfVisitId, dayStart, mergeVisits, newVisit, parseVisits, phaseOfKind, placeBatch, placeContextOf, placer, unplacedPhotos, visitIdOf, visitsOf } from './phases';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 6, 20);

const ctx = (over: Partial<ReturnType<typeof placeContextOf>> = {}) => ({ startDay: '2026-03-12', finalFrom: null, finished: false, nextVisit: null, ...over });

const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'c', name: `${id}.jpg`, category: 'intraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

describe('days', () => {
  it('dayKey / dayStart / addDays agree, also across a month end', () => {
    expect(dayKey(at(2026, 3, 12, 23))).toBe('2026-03-12');
    expect(new Date(dayStart('2026-03-12')).getHours()).toBe(0);
    expect(addDays('2026-03-31', 1)).toBe('2026-04-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
  it('a visit id of a day names its day, a visit made by hand names none', () => {
    expect(dayOfVisitId('d:2026-04-02')).toBe('2026-04-02');
    expect(dayOfVisitId('v:abc123')).toBeNull();
    expect(visitIdOf({ takenAt: at(2026, 4, 2), createdAt: 5 })).toBe('d:2026-04-02');
    expect(visitIdOf({ visit: 'v:abc', takenAt: at(2026, 4, 2), createdAt: 5 })).toBe('v:abc');
  });
});

describe('the context of a case', () => {
  const base = { createdAt: at(2026, 3, 12), status: 'active' as const };
  it('has no final day until the treatment is over', () => {
    const c = placeContextOf({ ...base, journey: { v: 1, marks: { 'p:0|a': { s: 'done', at: at(2026, 4, 2) } } } });
    expect(c.startDay).toBe('2026-03-12');
    expect(c.finished).toBe(false);
    expect(c.finalFrom).toBeNull();
  });
  it('a finished case (status or every step ticked) takes the last tick day as the start of the final records', () => {
    const j = { v: 1 as const, marks: { 'p:0|a': { s: 'done' as const, at: at(2026, 4, 2) }, 'p:0|b': { s: 'done' as const, at: at(2026, 12, 14) }, 'p:0|c': { s: 'skipped' as const } } };
    expect(placeContextOf({ ...base, status: 'completed', journey: j }).finalFrom).toBe('2026-12-14');
    expect(placeContextOf({ ...base, journey: j }, { complete: true }).finalFrom).toBe('2026-12-14');
  });
  it('reads the next visit only when it is a date', () => {
    expect(placeContextOf({ ...base, journey: { v: 1, nextVisit: '2026-05-01' } }).nextVisit).toBe('2026-05-01');
    expect(placeContextOf({ ...base, journey: { v: 1, nextVisit: 'soon' } }).nextVisit).toBeNull();
  });
});

describe('placing a batch', () => {
  it('the first photos of a case are the start records, on the day of the case or the day after', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 3, 12) }, { id: 'b', takenAt: at(2026, 3, 13) }], [], ctx(), NOW);
    expect(p.get('a')).toEqual({ phase: 's' });
    expect(p.get('b')).toEqual({ phase: 's' });
  });
  it('photos older than the case are the start records too (the case was made later)', () => {
    expect(placeBatch([{ id: 'a', takenAt: at(2026, 2, 1) }], [at(2026, 2, 1)], ctx(), NOW).get('a')).toEqual({ phase: 's' });
  });
  it('the first photos ever added are the start, whenever the case was made', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 6, 1) }, { id: 'b', takenAt: at(2026, 9, 1) }], [], ctx(), NOW);
    expect(p.get('a')).toEqual({ phase: 's' });
    expect(p.get('b')).toEqual({ phase: 'd', visit: 'd:2026-09-01' });
  });
  it('a later photo is a visit, and photos of one day are one visit', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 4, 2, 9) }, { id: 'b', takenAt: at(2026, 4, 2, 16) }, { id: 'c', takenAt: at(2026, 6, 30) }], [at(2026, 3, 12)], ctx(), NOW);
    expect(p.get('a')).toEqual({ phase: 'd', visit: 'd:2026-04-02' });
    expect(p.get('b')).toEqual({ phase: 'd', visit: 'd:2026-04-02' });
    expect(p.get('c')).toEqual({ phase: 'd', visit: 'd:2026-06-30' });
  });
  it('photos on or after the day the treatment was finished are the final records', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 12, 14) }, { id: 'b', takenAt: at(2026, 12, 20) }, { id: 'c', takenAt: at(2026, 11, 1) }], [at(2026, 3, 12)], ctx({ finished: true, finalFrom: '2026-12-14' }), NOW);
    expect(p.get('a')).toEqual({ phase: 'f' });
    expect(p.get('b')).toEqual({ phase: 'f' });
    expect(p.get('c')).toEqual({ phase: 'd', visit: 'd:2026-11-01' });
  });
  it('a finished case without tick days: the last day of the photos is the final records', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 12, 14) }, { id: 'b', takenAt: at(2026, 11, 1) }], [at(2026, 3, 12)], ctx({ finished: true }), NOW);
    expect(p.get('a')).toEqual({ phase: 'f' });
    expect(p.get('b')?.phase).toBe('d');
  });
  it('a finished case whose photos are all from the first days has no final records to find', () => {
    expect(placeBatch([{ id: 'a', takenAt: at(2026, 3, 12) }], [], ctx({ finished: true }), NOW).get('a')).toEqual({ phase: 's' });
  });
  it('a photo of the next visit day is a visit, never the start records', () => {
    expect(placeBatch([{ id: 'a', takenAt: at(2026, 3, 12) }], [at(2026, 3, 12)], ctx({ nextVisit: '2026-03-12' }), NOW).get('a')).toEqual({ phase: 'd', visit: 'd:2026-03-12' });
  });
  it('a photo with no camera date is NOT guessed', () => {
    expect(placeBatch([{ id: 'a', takenAt: null }], [at(2026, 3, 12)], ctx(), NOW).has('a')).toBe(false);
  });
  it('a category that says so decides without a date: during treatment is a visit of today, final is final, diagnosis is the start', () => {
    const p = placeBatch([{ id: 'a', takenAt: null, kind: 'during' }, { id: 'b', takenAt: null, kind: 'final' }, { id: 'c', takenAt: null, kind: 'steps' }, { id: 'd', takenAt: null, kind: 'diagnosis' }, { id: 'e', takenAt: null, kind: 'face' }], [], ctx(), NOW);
    expect(p.get('a')).toEqual({ phase: 'd', visit: 'd:2026-06-20' });
    expect(p.get('b')).toEqual({ phase: 'f' });
    expect(p.get('c')).toEqual({ phase: 'd', visit: 'd:2026-06-20' });
    expect(p.get('d')).toEqual({ phase: 's' });
    expect(p.has('e')).toBe(false);
  });
  it('a "final result" category wins over an early date, a "during" category over a start date (with its own day)', () => {
    const p = placeBatch([{ id: 'a', takenAt: at(2026, 3, 12), kind: 'final' }, { id: 'b', takenAt: at(2026, 3, 12), kind: 'during' }], [], ctx(), NOW);
    expect(p.get('a')).toEqual({ phase: 'f' });
    expect(p.get('b')).toEqual({ phase: 'd', visit: 'd:2026-03-12' });
  });
  it('the placer gives the same answer as placing the whole batch', () => {
    const batch = [{ id: 'a', takenAt: at(2026, 3, 12) }, { id: 'b', takenAt: at(2026, 5, 2) }];
    const one = placer(batch.map((b) => b.takenAt), [], ctx(), NOW);
    const all = placeBatch(batch, [], ctx(), NOW);
    expect(batch.map((b) => one(b))).toEqual(batch.map((b) => all.get(b.id)));
  });
  it('phaseOfKind', () => {
    expect(['during', 'steps', 'final', 'diagnosis', 'face', undefined].map((k) => phaseOfKind(k))).toEqual(['d', 'd', 'f', 's', null, null]);
  });
});

describe('visits and the album', () => {
  const c = { visits: undefined } as Pick<CaseRecord, 'visits'>;
  const photos = [
    photo('p1', { phase: 's', takenAt: at(2026, 3, 12), order: 1 }),
    photo('p2', { phase: 's', takenAt: at(2026, 3, 12), order: 2 }),
    photo('p3', { phase: 'd', visit: 'd:2026-06-30', takenAt: at(2026, 6, 30), order: 3 }),
    photo('p4', { phase: 'd', visit: 'd:2026-04-02', takenAt: at(2026, 4, 2), order: 4 }),
    photo('p5', { phase: 'f', takenAt: at(2026, 12, 14), order: 5 }),
    photo('p6', { order: 6 }),
    photo('p7', { phase: 's', category: 'unused', order: 7 }),
    photo('p8', { phase: 's', composite: { leftId: 'p1', rightId: 'p5' } as PhotoRecord['composite'], order: 8 }),
  ];

  it('numbers the visits in time order, the start records being the first visit', () => {
    const v = visitsOf(c, photos);
    expect(v.map((x) => [x.id, x.n, x.count])).toEqual([['d:2026-04-02', 2, 1], ['d:2026-06-30', 3, 1]]);
  });
  it('names a visit after the step ticked that day, unless the dentist named it', () => {
    const names = new Map([['2026-04-02', 'Bonding']]);
    expect(visitsOf(c, photos, names)[0]!.label).toBe('Bonding');
    expect(visitsOf({ visits: [{ id: 'd:2026-04-02', label: 'Brackets', date: dayStart('2026-04-02') }] }, photos, names)[0]!.label).toBe('Brackets');
  });
  it('a visit made by hand sits by its date', () => {
    const mine = [...photos, photo('p9', { phase: 'd', visit: 'v:x', takenAt: at(2026, 5, 5), order: 9 })];
    const v = visitsOf({ visits: [{ id: 'v:x', label: '', date: dayStart('2026-05-05') }] }, mine);
    expect(v.map((x) => x.id)).toEqual(['d:2026-04-02', 'v:x', 'd:2026-06-30']);
  });
  it('a during photo with no visit belongs to the visit of its day', () => {
    const v = visitsOf(c, [photo('a', { phase: 'd', takenAt: at(2026, 4, 2) })]);
    expect(v[0]!.id).toBe('d:2026-04-02');
  });
  it('the boxes: start, each visit, final, then the photos not placed; set-aside photos and made pictures are left out', () => {
    const boxes = albumBoxes(c, photos);
    expect(boxes.map((b) => [b.kind, b.photos.map((p) => p.id)])).toEqual([['s', ['p1', 'p2']], ['d', ['p4']], ['d', ['p3']], ['f', ['p5']], ['u', ['p6']]]);
    expect(boxes[0]!.date).toBe(dayStart('2026-03-12'));
    expect(boxes[3]!.date).toBe(dayStart('2026-12-14'));
  });
  it('unplaced photos wait for the question unless it was put off', () => {
    expect(unplacedPhotos(photos).map((p) => p.id)).toEqual(['p6']);
    expect(unplacedPhotos(photos, new Set(['p6']))).toEqual([]);
  });
});

describe('visits across devices and files', () => {
  it('mergeVisits keeps every visit by id, the first copy\'s name for one both have', () => {
    const a = [{ id: 'v:1', label: 'A', date: 1 }];
    const b = [{ id: 'v:1', label: 'B', date: 1 }, { id: 'v:2', label: '', date: 2 }];
    expect(mergeVisits(a, b)).toEqual([{ id: 'v:1', label: 'A', date: 1 }, { id: 'v:2', label: '', date: 2 }]);
    expect(mergeVisits(undefined, undefined)).toBeUndefined();
    expect(mergeVisits(undefined, b)).toEqual(b);
  });
  it('parseVisits drops what is damaged and keeps the rest', () => {
    expect(parseVisits([{ id: 'v:1', label: 'x', date: 5 }, { id: 3 }, null, { id: 'v:1', label: '', date: 6 }, { id: 'v:2', date: 'no' }, { id: 'v:3', date: 7 }])).toEqual([{ id: 'v:1', label: 'x', date: 5 }, { id: 'v:3', label: '', date: 7 }]);
    expect(parseVisits('x')).toBeUndefined();
    expect(parseVisits([])).toBeUndefined();
  });
  it('cleanPlaceFields repairs a photo read from a file', () => {
    const ok: Record<string, unknown> = { phase: 'd', visit: 'v:1', takenAt: 5 };
    cleanPlaceFields(ok);
    expect(ok).toEqual({ phase: 'd', visit: 'v:1', takenAt: 5 });
    const bad: Record<string, unknown> = { phase: 'x', visit: 4, takenAt: 'yesterday' };
    cleanPlaceFields(bad);
    expect(bad).toEqual({});
    const stray: Record<string, unknown> = { phase: 's', visit: 'v:1' };
    cleanPlaceFields(stray);
    expect(stray).toEqual({ phase: 's' });
  });
  it('a new visit is dated the day of its photo, else today', () => {
    expect(newVisit('abc', at(2026, 4, 2, 15), NOW)).toEqual({ id: 'v:abc', label: '', date: dayStart('2026-04-02') });
    expect(newVisit('abc', null, NOW).date).toBe(dayStart('2026-06-20'));
  });
});
