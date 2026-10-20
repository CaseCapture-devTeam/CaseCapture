import { describe, expect, it } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES, photoCategoriesFor } from '@/features/specialties/catalog';
import { checklistOf, phasesOfShot } from './checklist';
import { confirmPairs, isConfirmed, pairsOf, phasePair, suggestedPairs, viewLabel } from './pairs';
import { visitsOf } from './phases';

const photo = (id: string, category: string, phase: PhotoRecord['phase'], over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'c', name: `${id}.jpg`, category, order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...(phase ? { phase } : {}), ...over }) as PhotoRecord;

const ortho = BUILT_IN_SPECIALTIES.ortho!;
const orthoCats = photoCategoriesFor(ortho);
const endo = BUILT_IN_SPECIALTIES.endo!;
const endoCats = photoCategoriesFor(endo);

describe('which phases a shot belongs to', () => {
  it('most shots are taken at the start and again at the end', () => {
    expect(phasesOfShot(ortho.shots[0]!, orthoCats)).toEqual(['s', 'f']);
  });
  it('the endodontic films are one per phase', () => {
    const byLabel = (l: string) => endo.shots.find((s) => s.label === l)!;
    expect(phasesOfShot(byLabel('Pre-op PA'), endoCats)).toEqual(['s']);
    expect(phasesOfShot(byLabel('Working length'), endoCats)).toEqual(['d']);
    expect(phasesOfShot(byLabel('Post-op PA'), endoCats)).toEqual(['f']);
    expect(phasesOfShot(byLabel('Clinical view'), endoCats)).toEqual(['s', 'f']);
  });
  it('a shot of a "during" or "final" category belongs to that phase only', () => {
    expect(phasesOfShot({ cat: 'during' }, orthoCats)).toEqual(['d']);
    expect(phasesOfShot({ cat: 'final' }, orthoCats)).toEqual(['f']);
  });
});

describe('the checklist per phase (orthodontics)', () => {
  const start = ortho.shots.map((s, i) => photo(`a${i + 1}`, s.cat, 's'));
  const some = ortho.shots.slice(0, 7).map((s, i) => photo(`f${i + 1}`, s.cat, 'f'));
  const during = [photo('d1', 'intraoral', 'd', { visit: 'd:2026-04-02', takenAt: new Date(2026, 3, 2).getTime() }), photo('d2', 'intraoral', 'd', { visit: 'd:2026-06-30', takenAt: new Date(2026, 5, 30).getTime() })];

  it('is the old single list while no photo has a place', () => {
    const l = checklistOf(ortho.shots, orthoCats, [photo('a1', 'extraoral', undefined), photo('a2', 'extraoral', undefined)], []);
    expect(l.mode).toBe('plain');
    expect(l.all.total).toBe(ortho.shots.length);
    expect(l.all.done).toBeGreaterThan(0);
  });

  it('counts the start and the final records on their own, missing shots first', () => {
    const photos = [...start, ...some, ...during];
    const l = checklistOf(ortho.shots, orthoCats, photos, visitsOf({}, photos));
    expect(l.mode).toBe('phased');
    expect(l.start.done).toBe(l.start.total);
    expect(l.start.total).toBe(11);
    expect(l.final.total).toBe(11);
    expect(l.final.done).toBeLessThan(11);
    expect(l.final.missing.length + l.final.taken.length).toBe(11);
    expect(l.final.missing.every((r) => !r.done)).toBe(true);
    // a start photo never counts for the final records
    expect(checklistOf(ortho.shots, orthoCats, start.concat(during), visitsOf({}, [...start, ...during])).final.done).toBe(0);
  });

  it('the during phase has no fixed list: only the count of photos and visits', () => {
    const photos = [...start, ...during];
    const l = checklistOf(ortho.shots, orthoCats, photos, visitsOf({}, photos));
    expect(l.duringShots).toEqual([]);
    expect(l.duringPhotos).toBe(2);
    expect(l.visits).toHaveLength(2);
  });

  it('photos set aside and made pictures do not count', () => {
    const l = checklistOf(ortho.shots, orthoCats, [photo('a1', 'unused', 's'), photo('a2', 'extraoral', 's', { composite: { leftId: 'x', rightId: 'y' } as PhotoRecord['composite'] })], []);
    expect(l.mode).toBe('plain');
    expect(l.all.done).toBe(0);
  });
});

describe('the checklist per visit (root canal)', () => {
  it('has a list for the start, one for each visit and one for the final records', () => {
    const photos = [
      photo('a1', 'intraoral', 's'),
      photo('a2', 'preop', 's'),
      photo('d1', 'worklen', 'd', { visit: 'd:2026-02-19', takenAt: new Date(2026, 1, 19).getTime() }),
      photo('f1', 'postop', 'f'),
    ];
    const l = checklistOf(endo.shots, endoCats, photos, visitsOf({}, photos));
    expect([l.start.done, l.start.total]).toEqual([2, 2]);
    expect(l.duringShots.map((s) => s.label)).toEqual(['Working length']);
    expect(l.visits.map((v) => [v.visit.n, v.done, v.total])).toEqual([[2, 1, 1]]);
    expect([l.final.done, l.final.total]).toEqual([1, 2]);
    expect(l.final.missing.map((r) => r.shot.label)).toEqual(['Clinical view']);
  });
});

describe('suggested pairs', () => {
  const photos = [
    photo('a1', 'extraoral', 's'),
    photo('a2', 'extraoral', 's'),
    photo('a3', 'intraoral', 's'),
    photo('d1', 'intraoral', 'd', { visit: 'd:2026-04-02', takenAt: 2 }),
    photo('f1', 'extraoral', 'f'),
    photo('f2', 'extraoral', 'f'),
    photo('f3', 'intraoral', 'f', { takenAt: 3 }),
    photo('u1', 'opg', 's'),
  ];
  const pairs = pairsOf(photos, orthoCats, ortho.shots);

  it('matches the n-th start photo of a view with the n-th final photo of it, in the order of the categories', () => {
    expect(pairs.map((p) => [p.cat, p.start.id, p.final.id])).toEqual([['extraoral', 'a1', 'f1'], ['extraoral', 'a2', 'f2'], ['intraoral', 'a3', 'f3']]);
  });
  it('names a view by the specialty\'s shot, else by its category', () => {
    expect(pairs[0]!.label).toBe(ortho.shots.filter((s) => s.cat === 'extraoral')[0]!.label);
    const cat = orthoCats.find((c) => c.id === 'opg')!;
    expect(viewLabel([], cat, 0)).toBe(cat.label);
    expect(viewLabel([], cat, 2)).toBe(`${cat.label} 3`);
  });
  it('offers the other photos of the same view as the final photo, in time order, never the start photo', () => {
    const p = pairs.find((x) => x.start.id === 'a3')!;
    expect(p.candidates.map((x) => x.id)).toEqual(['d1', 'f3']);
  });
  it('no pair without both ends, and never for a set-aside or step photo', () => {
    expect(pairsOf([photo('a', 'extraoral', 's')], orthoCats, ortho.shots)).toEqual([]);
    expect(pairsOf([photo('a', 'steps', 's'), photo('b', 'steps', 'f'), photo('c', 'unused', 's'), photo('d', 'unused', 'f')], orthoCats, ortho.shots)).toEqual([]);
  });
  it('confirming writes the before and after photos, once; a confirmed pair is no longer suggested', () => {
    const c = { beforeIds: ['zz'], afterIds: [] as string[] };
    expect(suggestedPairs(c, pairs)).toHaveLength(3);
    expect(confirmPairs(c, [pairs[0]!, pairs[1]!])).toBe(2);
    expect(c.beforeIds).toEqual(['zz', 'a1', 'a2']);
    expect(c.afterIds).toEqual(['f1', 'f2']);
    confirmPairs(c, [pairs[0]!]);
    expect(c.beforeIds).toEqual(['zz', 'a1', 'a2']);
    expect(isConfirmed(c, 'a1', 'f1')).toBe(true);
    expect(suggestedPairs(c, pairs).map((p) => p.start.id)).toEqual(['a3']);
  });
});

describe('the files\' own before and after (no pair chosen)', () => {
  it('is the start photo of the lead view and the final photo of the same view', () => {
    const photos = [photo('a1', 'opg', 's', { order: 1 }), photo('a2', 'extraoral', 's', { order: 2 }), photo('f1', 'opg', 'f', { order: 3 }), photo('f2', 'extraoral', 'f', { order: 4 })];
    const p = phasePair(photos, orthoCats);
    expect([p.before?.id, p.after?.id]).toEqual(['a2', 'f2']); // a face photo leads
  });
  it('follows the category of a chosen before photo for the after photo', () => {
    const photos = [photo('f1', 'opg', 'f', { order: 3 }), photo('f2', 'extraoral', 'f', { order: 4 })];
    expect(phasePair(photos, orthoCats, 'opg').after?.id).toBe('f1');
  });
  it('is nothing for photos that have no place (the old way takes over)', () => {
    expect(phasePair([photo('a', 'extraoral', undefined)], orthoCats)).toEqual({ before: null, after: null });
  });
});
