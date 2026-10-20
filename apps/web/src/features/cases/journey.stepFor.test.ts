import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { mergeCaseFields } from '@/storage/mergeFields';
import { blankCase } from './repo';
import {
  addStage,
  addStepFor,
  carryRename,
  deriveJourney,
  forKeysOf,
  isEmptyJourney,
  journeyForCopy,
  journeyForNewSpecialty,
  markKey,
  moveStepMarks,
  parseJourney,
  pruneMarks,
  removeStage,
  replaceForKeys,
  setShowFor,
  setStepFor,
  setStepForWhole,
  showsFor,
  stepForOf,
  STEP_FOR_MAX,
} from './journey';
import { carryRowLinks } from './rowLinks';

const sp = BUILT_IN_SPECIALTIES.ortho!;
const tag = (text: string) => ({ text, hl: false });
const steps = { '0': [tag('IPR'), tag('Class II elastics')], '1': [tag('Space closure')], '2': [] as { text: string; hl: boolean }[] };
const caseWith = (journey?: CaseJourney): CaseRecord => ({ specialty: 'ortho', steps, ...(journey ? { journey } : {}) }) as unknown as CaseRecord;
const IPR = markKey('p:0', 'IPR');
const OVERJET = 'c:increased overjet';
const CROWD = 'c:upper crowding';

describe('which problem a step is for: reading', () => {
  it('keeps point keys once each, `*` alone, and an empty list as "Not now"; drops everything else', () => {
    const j = parseJourney({ v: 1, for: { [IPR]: [CROWD, CROWD, 'i:teeth|caries.deep@16,46', 'r:ceph|overjet', 'x:nope', 5, ''], a: ['*', CROWD], b: [], c: 'nope', d: null } })!;
    expect(j.for).toEqual({ [IPR]: [CROWD, 'i:teeth|caries.deep@16,46', 'r:ceph|overjet'], a: ['*'], b: [] });
  });
  it('caps a step at 12 problems and ignores a damaged field', () => {
    const many = Array.from({ length: 30 }, (_, i) => `c:problem ${i}`);
    expect(parseJourney({ v: 1, for: { [IPR]: many } })!.for![IPR]).toHaveLength(STEP_FOR_MAX);
    expect(parseJourney({ v: 1, for: 'x' })).toEqual({ v: 1 });
    expect(parseJourney({ v: 1, for: ['a'] })).toEqual({ v: 1 });
  });
  it('a journey that only holds links, or only the switch, is not empty', () => {
    expect(isEmptyJourney({ v: 1, for: { [IPR]: [CROWD] } })).toBe(false);
    expect(isEmptyJourney({ v: 1, for: { [IPR]: [] } })).toBe(false);
    expect(isEmptyJourney({ v: 1, showFor: true })).toBe(false);
    expect(isEmptyJourney({ v: 1 })).toBe(true);
  });
  it('the switch is only ever `true`', () => {
    expect(parseJourney({ v: 1, showFor: true })!.showFor).toBe(true);
    expect(parseJourney({ v: 1, showFor: false })).toEqual({ v: 1 });
    expect(parseJourney({ v: 1, showFor: 'yes' })).toEqual({ v: 1 });
  });
  it('the journey view carries what was said on each step, and nothing on a step with no answer', () => {
    const j = setStepFor(undefined, 'p:0', 'IPR', [CROWD]);
    const view = deriveJourney(caseWith(j), sp);
    const [ipr, elastics] = view.stages[0]!.steps;
    expect(ipr!.forKeys).toEqual([CROWD]);
    expect(elastics).not.toHaveProperty('forKeys');
    expect(deriveJourney(caseWith(setStepFor(undefined, 'p:0', 'IPR', [])), sp).stages[0]!.steps[0]!.forKeys).toEqual([]);
  });
});

describe('writing what a step is for', () => {
  it('sets, adds, says "the whole treatment", says "Not now" and takes it all away again', () => {
    let j = setStepFor(undefined, 'p:0', 'IPR', [CROWD]);
    expect(stepForOf(j, IPR)).toEqual([CROWD]);
    j = addStepFor(j, 'p:0', 'ipr', OVERJET); // the same step, whatever the case of its text
    expect(j.for).toEqual({ [IPR]: [CROWD, OVERJET] });
    expect(addStepFor(j, 'p:0', 'IPR', OVERJET).for).toEqual({ [IPR]: [CROWD, OVERJET] });
    j = setStepForWhole(j, 'p:0', 'IPR');
    expect(j.for).toEqual({ [IPR]: ['*'] });
    j = addStepFor(j, 'p:0', 'IPR', CROWD); // a problem takes the place of "the whole treatment"
    expect(j.for).toEqual({ [IPR]: [CROWD] });
    j = setStepFor(j, 'p:0', 'IPR', []);
    expect(stepForOf(j, IPR)).toEqual([]);
    j = setStepFor(j, 'p:0', 'IPR', null);
    expect(j.for).toBeUndefined();
    expect(stepForOf(undefined, IPR)).toBeUndefined();
  });
  it('the switch goes on and off', () => {
    const on = setShowFor(undefined, true);
    expect(showsFor(on)).toBe(true);
    expect(setShowFor(on, false).showFor).toBeUndefined();
    expect(showsFor(undefined)).toBe(false);
  });
  it('lists the problems steps name (not the whole treatment)', () => {
    const j = setStepForWhole(setStepFor(undefined, 'p:0', 'IPR', [CROWD, OVERJET]), 'p:0', 'Class II elastics');
    expect(forKeysOf(j).sort()).toEqual([OVERJET, CROWD].sort());
  });
});

describe('what a step is for follows the step', () => {
  const base = setStepFor(undefined, 'p:0', 'IPR', [CROWD]);
  it('a renamed step takes it along; a new wording that already says something keeps its own', () => {
    expect(carryRename(base, 'p:0', 'IPR', 'IPR upper').for).toEqual({ [markKey('p:0', 'IPR upper')]: [CROWD] });
    const both = setStepFor(base, 'p:0', 'IPR upper', [OVERJET]);
    expect(carryRename(both, 'p:0', 'IPR', 'IPR upper').for).toEqual({ [markKey('p:0', 'IPR upper')]: [OVERJET] });
  });
  it('a step moved to another stage takes it along, with or without its tick', () => {
    expect(moveStepMarks(base, 'p:0', 'IPR', 'p:1', 'IPR').for).toEqual({ [markKey('p:1', 'IPR')]: [CROWD] });
  });
  it('pruning drops what belongs to a step that is gone, and keeps the rest', () => {
    const j = setStepFor(base, 'p:1', 'Space closure', ['*']);
    const kept = pruneMarks({ steps, specialty: 'ortho', journey: j } as unknown as CaseRecord, sp)!;
    expect(Object.keys(kept.for!).sort()).toEqual([IPR, markKey('p:1', 'Space closure')].sort());
    const gone = pruneMarks({ steps: { '0': [tag('Class II elastics')], '1': [] }, specialty: 'ortho', journey: j } as unknown as CaseRecord, sp);
    expect(gone).toBeUndefined();
  });
  it('removing a stage takes its links with it', () => {
    const j = setStepFor(setStepFor(undefined, 'p:0', 'IPR', [CROWD]), 'p:1', 'Space closure', [OVERJET]);
    expect(removeStage(j, 'p:0').for).toEqual({ [markKey('p:1', 'Space closure')]: [OVERJET] });
  });
  it('"Change specialty" keeps the links of the stages that were added (they stay), not of the phases that go', () => {
    const added = addStage(undefined, { id: 'perio', name: 'Periodontics' }, { newId: () => 'abc' });
    const j = setStepFor(setStepFor(added, 'p:0', 'IPR', [CROWD]), 'x:abc', 'Scaling', [OVERJET]);
    expect(journeyForNewSpecialty(j)!.for).toEqual({ [markKey('x:abc', 'Scaling')]: [OVERJET] });
  });
  it('a copy of the case keeps the links (the problems are copied with it)', () => {
    expect(journeyForCopy(base)!.for).toEqual(base.for);
  });
  it('a problem key that was replaced (a row split) is replaced in every step that named it', () => {
    const j = setStepFor(setStepFor(undefined, 'p:0', 'IPR', ['i:teeth|caries.deep', CROWD]), 'p:1', 'Space closure', ['*']);
    const out = replaceForKeys(j, new Map([['i:teeth|caries.deep', ['i:teeth|caries.deep@16', 'i:teeth|caries.deep@46']]]))!;
    expect(out.for![IPR]).toEqual(['i:teeth|caries.deep@16', 'i:teeth|caries.deep@46', CROWD]);
    expect(out.for![markKey('p:1', 'Space closure')]).toEqual(['*']);
    expect(replaceForKeys(j, new Map([['i:teeth|other', ['i:teeth|other@1']]]))).toBe(j);
  });
});

describe('what a step is for, when a diagnosis row splits', () => {
  it('goes to every row that holds the old row\'s teeth', () => {
    const j = setStepFor(undefined, 'p:0', 'IPR', ['i:teeth|caries.deep', CROWD]);
    const rows = [
      { id: 'caries.deep@16', option: 'caries.deep', teeth: ['16'] },
      { id: 'caries.deep@46', option: 'caries.deep', teeth: ['46'] },
    ];
    const moved = carryRowLinks({ journey: j }, rows, { at: 5 })!;
    expect(moved.journey!.for![IPR]).toEqual(['i:teeth|caries.deep@16', 'i:teeth|caries.deep@46', CROWD]);
  });
  it('a key that is still a row stays, and nothing moves when nothing named an old row', () => {
    const rows = [{ id: 'caries.deep@16', option: 'caries.deep', teeth: ['16'] }];
    expect(carryRowLinks({ journey: setStepFor(undefined, 'p:0', 'IPR', ['i:teeth|caries.deep@16']) }, rows, { at: 5 })).toBeNull();
    expect(carryRowLinks({ journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) }, rows, { at: 5 })).toBeNull();
  });
});

describe('two devices', () => {
  const make = (over: Partial<CaseRecord>): CaseRecord => ({ ...blankCase(BUILT_IN_SPECIALTIES.ortho!), id: 'c1', createdAt: 1, updatedAt: 1000, syncId: 's', steps: { '0': [tag('IPR'), tag('Class II elastics')] }, ...over });

  it('a step only the other device linked keeps its link; both devices linked a step: the winner\'s answer', () => {
    const winner = make({ updatedAt: 2000, journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) });
    const loser = make({ updatedAt: 1500, journey: setStepFor(setStepFor(undefined, 'p:0', 'IPR', [OVERJET]), 'p:0', 'Class II elastics', [OVERJET]) });
    const merged = mergeCaseFields(winner, loser);
    expect(merged.journey!.for).toEqual({ [IPR]: [CROWD], [markKey('p:0', 'Class II elastics')]: [OVERJET] });
    // the same result whichever copy is the newer one for the step the winner did not link
    expect(mergeCaseFields(loser, winner).journey!.for![markKey('p:0', 'Class II elastics')]).toEqual([OVERJET]);
  });
  it('"Not now" on one device travels (an empty list is an answer)', () => {
    const winner = make({ updatedAt: 2000, journey: setStepFor(undefined, 'p:0', 'IPR', []) });
    const loser = make({ updatedAt: 1500, journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) });
    expect(mergeCaseFields(winner, loser).journey!.for![IPR]).toEqual([]);
  });
  it('a link to a step that no longer exists in the merged case is dropped', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': [tag('Class II elastics')] } });
    const loser = make({ updatedAt: 1500, journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) });
    // IPR is only in the loser's steps, so it comes in with its link
    expect(mergeCaseFields(winner, loser).journey?.for?.[IPR]).toEqual([CROWD]);
    const gone = make({ updatedAt: 1500, steps: { '0': [] }, journey: setStepFor(undefined, 'p:0', 'Nothing', [CROWD]) });
    expect(mergeCaseFields(winner, gone).journey?.for).toBeUndefined();
  });
  it('the switch is on when either device switched it on', () => {
    const a = make({ updatedAt: 2000, journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) });
    const b = make({ updatedAt: 1500, journey: setShowFor(undefined, true) });
    expect(mergeCaseFields(a, b).journey!.showFor).toBe(true);
    expect(mergeCaseFields(b, a).journey!.showFor).toBe(true);
  });
  it('a journey that only the other copy has comes in with its links', () => {
    const winner = make({ updatedAt: 2000 });
    const loser = make({ updatedAt: 1500, journey: setStepFor(undefined, 'p:0', 'IPR', [CROWD]) });
    expect(mergeCaseFields(winner, loser).journey!.for).toEqual({ [IPR]: [CROWD] });
  });
});
