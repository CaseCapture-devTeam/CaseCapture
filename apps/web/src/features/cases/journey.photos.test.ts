// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import {
  addStage, addStepPhoto, carryRename, cycleMark, deriveJourney, hasStepPhotos, isEmptyJourney, journeyForCopy, journeyForNewSpecialty, markKey, parseJourney,
  pruneMarks, remapStepPhotos, removeStage, removeStepPhoto, setAddedSteps, setStepPhotoRole, setStepPhotos, stepOfPhoto, stepPhotosOf, unlinkedBucketPhotos, unlinkPhoto, writeJourney,
} from './journey';

const sp = BUILT_IN_SPECIALTIES.ortho!;
const tag = (text: string, hl = false) => ({ text, hl });
const caseWith = (steps: CaseRecord['steps'], journey?: CaseJourney): CaseRecord => ({ specialty: 'ortho', steps, ...(journey ? { journey } : {}) }) as CaseRecord;
const base = caseWith({ '0': [tag('Extractions'), tag('Bond upper')], '1': [tag('Space closure')], '2': [tag('Debond'), tag('Deliver retainers', true)] });

describe('step photos: reading', () => {
  it('a case without links has no photos on any step', () => {
    const v = deriveJourney(base, sp);
    expect(v.stages.every((s) => s.photoCount === 0 && s.steps.every((x) => x.photos.length === 0))).toBe(true);
    expect(hasStepPhotos(v)).toBe(false);
  });

  it('reads the links of a step, with their role, and counts them per stage', () => {
    const j = setStepPhotos(setStepPhotos(undefined, 'p:0', 'Bond upper', [{ id: 'a1', role: 'before' }, { id: 'a2', role: 'after' }]), 'p:2', 'Debond', [{ id: 'a3', role: 'during' }]);
    const v = deriveJourney(caseWith(base.steps, j), sp);
    expect(v.stages[0]!.steps[1]!.photos).toEqual([{ id: 'a1', role: 'before' }, { id: 'a2', role: 'after' }]);
    expect(v.stages.map((s) => s.photoCount)).toEqual([2, 0, 1]);
    expect(hasStepPhotos(v)).toBe(true);
  });

  it('finds the links of a step by its wording, ignoring case', () => {
    const j = addStepPhoto(undefined, 'p:0', 'bond UPPER', 'a1');
    expect(deriveJourney(caseWith(base.steps, j), sp).stages[0]!.steps[1]!.photos).toEqual([{ id: 'a1', role: 'during' }]);
  });

  it('skips a link to a photo that is gone when it is told which photos exist', () => {
    const j = setStepPhotos(undefined, 'p:0', 'Bond upper', [{ id: 'a1', role: 'during' }, { id: 'gone', role: 'during' }]);
    const v = deriveJourney(caseWith(base.steps, j), sp, { photoIds: new Set(['a1']) });
    expect(v.stages[0]!.steps[1]!.photos.map((x) => x.id)).toEqual(['a1']);
    expect(v.stages[0]!.photoCount).toBe(1);
    // the link itself stays in the case: it comes back with the photo (an undone deletion)
    expect(j.photos!['p:0|bond upper']).toHaveLength(2);
  });

  it('reads a damaged photos field tolerantly: unknown roles are "during"; long ids, duplicates and junk go; at most 40 per step', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, r: 'a' }));
    const j = parseJourney({
      v: 1,
      photos: {
        'p:0|a': [{ id: 'x1', r: 'zzz' }, { id: 'x1', r: 'b' }, { id: 'a-very-long-photo-id', r: 'b' }, null, 7, { r: 'b' }, { id: 'x2', r: 'b' }],
        'p:0|b': [{ id: 'x2', r: 'a' }, { id: 'x3' }],
        'p:0|c': many,
        'p:0|d': 'nope',
        'p:0|e': [],
      },
    })!;
    expect(j.photos!['p:0|a']).toEqual([{ id: 'x1', r: 'd' }, { id: 'x2', r: 'b' }]);
    expect(j.photos!['p:0|b']).toEqual([{ id: 'x3', r: 'd' }]); // x2 already belongs to the first step
    expect(j.photos!['p:0|c']).toHaveLength(40);
    expect(Object.keys(j.photos!)).toEqual(['p:0|a', 'p:0|b', 'p:0|c']);
    expect(parseJourney({ v: 1, photos: [1, 2] })!.photos).toBeUndefined();
    expect(() => deriveJourney(caseWith(base.steps, { v: 1, photos: 5 } as never), sp)).not.toThrow();
  });

  it('a journey holding only photo links is not empty and is kept by writeJourney', () => {
    const j = addStepPhoto(undefined, 'p:0', 'Bond upper', 'a1');
    expect(isEmptyJourney(j)).toBe(false);
    const d: Pick<CaseRecord, 'journey'> = {};
    writeJourney(d, j);
    expect(d.journey).toEqual(j);
  });

  it('photo links alone do not make the journey "started" (no journey slide, no progress on the library card)', () => {
    const j = addStepPhoto(undefined, 'p:0', 'Bond upper', 'a1');
    expect(deriveJourney(caseWith(base.steps, j), sp).started).toBe(false);
  });
});

describe('step photos: changing', () => {
  it('adds, changes the role of, and removes a photo, without touching the journey it was given', () => {
    const start = addStepPhoto(undefined, 'p:0', 'Bond upper', 'a1', 'before');
    const frozen = JSON.stringify(start);
    const two = addStepPhoto(start, 'p:0', 'Bond upper', 'a2');
    expect(JSON.stringify(start)).toBe(frozen);
    expect(stepPhotosOf(two, markKey('p:0', 'Bond upper'))).toEqual([{ id: 'a1', role: 'before' }, { id: 'a2', role: 'during' }]);
    const after = setStepPhotoRole(two, 'p:0', 'Bond upper', 'a2', 'after');
    expect(stepPhotosOf(after, markKey('p:0', 'Bond upper'))[1]).toEqual({ id: 'a2', role: 'after' });
    const one = removeStepPhoto(after, 'p:0', 'Bond upper', 'a1');
    expect(stepPhotosOf(one, markKey('p:0', 'Bond upper')).map((x) => x.id)).toEqual(['a2']);
    expect(isEmptyJourney(removeStepPhoto(one, 'p:0', 'Bond upper', 'a2'))).toBe(true);
  });

  it('adding the same photo again only changes its role; a role change of a photo that is not there does nothing', () => {
    let j = addStepPhoto(undefined, 'p:0', 'A', 'a1', 'before');
    j = addStepPhoto(j, 'p:0', 'A', 'a1', 'after');
    expect(stepPhotosOf(j, markKey('p:0', 'A'))).toEqual([{ id: 'a1', role: 'after' }]);
    expect(setStepPhotoRole(j, 'p:0', 'A', 'nope', 'before')).toEqual(j);
  });

  it('a photo belongs to one step: linking it to another step moves it', () => {
    let j = addStepPhoto(undefined, 'p:0', 'A', 'a1');
    j = addStepPhoto(j, 'p:1', 'B', 'a1', 'after');
    expect(stepPhotosOf(j, markKey('p:0', 'A'))).toEqual([]);
    expect(stepPhotosOf(j, markKey('p:1', 'B'))).toEqual([{ id: 'a1', role: 'after' }]);
    expect(stepOfPhoto(j, 'a1')).toEqual({ key: 'p:1|b', role: 'after' });
    expect(stepOfPhoto(j, 'zzz')).toBeNull();
  });

  it('unlinkPhoto takes a photo off whatever step it is on, and leaves the other photos', () => {
    const j = addStepPhoto(addStepPhoto(addStepPhoto(undefined, 'p:0', 'A', 'a1'), 'p:0', 'A', 'a2'), 'p:1', 'B', 'a3');
    expect(unlinkPhoto(j, 'a2').photos).toEqual({ 'p:0|a': [{ id: 'a1', r: 'd' }], 'p:1|b': [{ id: 'a3', r: 'd' }] });
    expect(isEmptyJourney(unlinkPhoto(addStepPhoto(undefined, 'p:0', 'A', 'a1'), 'a1'))).toBe(true);
    expect(unlinkPhoto(j, 'nope')).toEqual(j);
  });

  it('holds at most 40 photos in a step', () => {
    const list = Array.from({ length: 45 }, (_, i) => ({ id: `p${i}`, role: 'during' as const }));
    expect(stepPhotosOf(setStepPhotos(undefined, 'p:0', 'A', list), markKey('p:0', 'A'))).toHaveLength(40);
  });

  it('a rename carries the photos with the status; they are added after the photos the new wording already has', () => {
    let j = cycleMark(addStepPhoto(undefined, 'p:0', 'Bond upper', 'a1', 'before'), 'p:0', 'Bond upper', 7);
    j = carryRename(j, 'p:0', 'Bond upper', 'Bond arches');
    expect(j.photos).toEqual({ 'p:0|bond arches': [{ id: 'a1', r: 'b' }] });
    expect(j.marks).toEqual({ 'p:0|bond arches': { s: 'done', at: 7 } });
    // a step with photos but no status is carried too
    const only = carryRename(addStepPhoto(undefined, 'p:0', 'Old', 'a1'), 'p:0', 'Old', 'New');
    expect(Object.keys(only.photos!)).toEqual(['p:0|new']);
    const merged = carryRename(addStepPhoto(addStepPhoto(undefined, 'p:0', 'Old', 'a1'), 'p:0', 'New', 'a2'), 'p:0', 'Old', 'New');
    expect(merged.photos!['p:0|new']!.map((x) => x.id)).toEqual(['a2', 'a1']);
  });

  it('pruneMarks drops the links of a chip that is gone; the others stay', () => {
    const j = addStepPhoto(addStepPhoto(addStepPhoto(undefined, 'p:0', 'Extractions', 'a1'), 'p:0', 'Removed chip', 'a2'), 'p:9', 'Lost', 'a3');
    const pruned = pruneMarks({ steps: base.steps, specialty: 'ortho', journey: j }, sp)!;
    expect(Object.keys(pruned.photos!)).toEqual(['p:0|extractions']);
    const onlyGone = addStepPhoto(undefined, 'p:0', 'Removed chip', 'a2');
    expect(pruneMarks({ steps: base.steps, specialty: 'ortho', journey: onlyGone }, sp)).toBeUndefined();
  });

  it('removeStage takes the photo links of the stage with it', () => {
    const implant = BUILT_IN_SPECIALTIES.implant!;
    let j = addStage(undefined, implant, { newId: () => 'a1' });
    j = setAddedSteps(j, 'x:a1', [tag('Place implant')]);
    j = addStepPhoto(addStepPhoto(j, 'x:a1', 'Place implant', 'a1'), 'p:0', 'Extractions', 'a2');
    expect(Object.keys(removeStage(j, 'x:a1').photos!)).toEqual(['p:0|extractions']);
  });
});

describe('step photos: the other doors', () => {
  it('change specialty drops the links of the old phases and keeps those of the added stages', () => {
    const j = addStepPhoto(addStepPhoto(undefined, 'p:0', 'A', 'a1'), 'x:q1', 'Place implant', 'a2');
    expect(Object.keys(journeyForNewSpecialty(j)!.photos!)).toEqual(['x:q1|place implant']);
    expect(journeyForNewSpecialty(addStepPhoto(undefined, 'p:0', 'A', 'a1'))).toBeUndefined();
  });

  it('a copy keeps no photo links (the ids belong to the original case) unless the photos are copied and the links remapped', () => {
    const j = addStepPhoto(addStepPhoto(undefined, 'p:0', 'A', 'a1', 'before'), 'p:1', 'B', 'a2');
    expect(journeyForCopy(j)).toBeUndefined();
    const copy = remapStepPhotos(journeyForCopy(j), j, new Map([['a1', 'n1']]))!;
    expect(copy.photos).toEqual({ 'p:0|a': [{ id: 'n1', r: 'b' }] });
    expect(remapStepPhotos(undefined, undefined, new Map())).toBeUndefined();
  });
});

describe('the photos of the step bucket nobody claimed', () => {
  const photos = [
    { id: 'a1', category: 'steps' },
    { id: 'a2', category: 'steps' },
    { id: 'a3', category: 'intraoral' },
    { id: 'a4', category: 'steps' },
  ];
  it('lists the "steps" photos no step has linked, in the order given', () => {
    const j = addStepPhoto(undefined, 'p:0', 'A', 'a2');
    expect(unlinkedBucketPhotos({ journey: j }, photos).map((p) => p.id)).toEqual(['a1', 'a4']);
    expect(unlinkedBucketPhotos({}, photos).map((p) => p.id)).toEqual(['a1', 'a2', 'a4']);
  });
});
