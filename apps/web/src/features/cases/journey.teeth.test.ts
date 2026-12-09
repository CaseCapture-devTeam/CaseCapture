import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { addStage, carryRename, cycleMark, deriveJourney, hasStepTeeth, isEmptyJourney, journeyForCopy, journeyForNewSpecialty, markKey, parseJourney, pruneMarks, removeStage, setStepTeeth, stepTeethOf, STEP_TEETH_MAX } from './journey';

const sp = BUILT_IN_SPECIALTIES.ortho!;
const tag = (text: string) => ({ text, hl: false });
const steps = { '0': [tag('Extractions'), tag('Bond upper')], '1': [tag('Space closure')], '2': [] as { text: string; hl: boolean }[] };
const caseWith = (journey?: CaseJourney): CaseRecord => ({ specialty: 'ortho', steps, ...(journey ? { journey } : {}) }) as unknown as CaseRecord;
const KEY = markKey('p:0', 'Extractions');

describe('teeth on a step: reading', () => {
  it('keeps valid FDI numbers once each in chart order, drops the rest, caps a step at 32', () => {
    const j = parseJourney({ v: 1, teeth: { [KEY]: ['28', '18', '18', '99', 5, 'x', '55', '46'], empty: [], bad: 'nope', none: ['10', '19'] } })!;
    expect(j.teeth).toEqual({ [KEY]: ['18', '28', '46', '55'] });
    const all = Array.from({ length: 80 }, (_, i) => String([11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 51, 52, 53, 54, 55, 61, 62, 63, 64, 65][i % 42]));
    expect(parseJourney({ v: 1, teeth: { [KEY]: all } })!.teeth![KEY]).toHaveLength(STEP_TEETH_MAX);
  });
  it('ignores a damaged field and a journey that only holds teeth is not empty', () => {
    expect(parseJourney({ v: 1, teeth: 'x' })).toEqual({ v: 1 });
    expect(parseJourney({ v: 1, teeth: [] })).toEqual({ v: 1 });
    expect(isEmptyJourney({ v: 1, teeth: { [KEY]: ['16'] } })).toBe(false);
    expect(isEmptyJourney({ v: 1 })).toBe(true);
  });
});

describe('setStepTeeth / stepTeethOf', () => {
  it('sets, sorts, dedupes, validates and clears', () => {
    const j = setStepTeeth(undefined, 'p:0', 'Extractions', ['26', '16', '16', 'zz', '9']);
    expect(j.teeth).toEqual({ [KEY]: ['16', '26'] });
    expect(stepTeethOf(j, KEY)).toEqual(['16', '26']);
    expect(stepTeethOf(undefined, KEY)).toEqual([]);
    expect(setStepTeeth(j, 'p:0', 'extractions ', ['36']).teeth).toEqual({ [KEY]: ['36'] }); // the same step, whatever the case of its text
    expect(setStepTeeth(j, 'p:0', 'Extractions', []).teeth).toBeUndefined();
  });
  it('several steps may name the same tooth, and a step does not touch the others', () => {
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['16']);
    j = setStepTeeth(j, 'p:0', 'Bond upper', ['16', '26']);
    expect(j.teeth).toEqual({ [KEY]: ['16'], [markKey('p:0', 'Bond upper')]: ['16', '26'] });
  });
  it('shows on the derived view, with the count of steps that name teeth', () => {
    const v = deriveJourney(caseWith(setStepTeeth(undefined, 'p:0', 'Extractions', ['26', '16'])), sp);
    expect(v.stages[0]!.steps[0]!.teeth).toEqual(['16', '26']);
    expect(v.stages[0]!.steps[1]!.teeth).toEqual([]);
    expect(v.stages[0]!.teethSteps).toBe(1);
    expect(hasStepTeeth(v)).toBe(true);
    expect(hasStepTeeth(deriveJourney(caseWith(), sp))).toBe(false);
  });
  it('does not change its input', () => {
    const j: CaseJourney = { v: 1, teeth: { [KEY]: ['16'] } };
    setStepTeeth(j, 'p:0', 'Extractions', ['26']);
    expect(j.teeth).toEqual({ [KEY]: ['16'] });
  });
});

describe('teeth follow the step, like marks and photo links', () => {
  const base = setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 5), 'p:0', 'Extractions', ['16', '26']);
  it('a renamed step takes its teeth along (and merges with teeth the new wording already has)', () => {
    const j = carryRename(base, 'p:0', 'Extractions', 'Extract the molars');
    expect(j.teeth).toEqual({ [markKey('p:0', 'Extract the molars')]: ['16', '26'] });
    const merged = carryRename(setStepTeeth(base, 'p:0', 'Extract the molars', ['36']), 'p:0', 'Extractions', 'Extract the molars');
    expect(merged.teeth).toEqual({ [markKey('p:0', 'Extract the molars')]: ['16', '26', '36'] });
  });
  it('a removed step loses its teeth (pruneMarks); the others keep theirs', () => {
    const both = setStepTeeth(base, 'p:0', 'Bond upper', ['46']);
    const gone = pruneMarks({ steps: { ...steps, '0': [tag('Bond upper')] }, specialty: 'ortho', journey: both }, sp)!;
    expect(gone.teeth).toEqual({ [markKey('p:0', 'Bond upper')]: ['46'] });
    expect(pruneMarks({ steps: { ...steps, '0': [] }, specialty: 'ortho', journey: base }, sp)).toBeUndefined();
  });
  it('a removed added stage loses its teeth', () => {
    const added = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' });
    const j = setStepTeeth(setStepTeeth(added, 'x:a1', 'Place implant', ['46']), 'p:0', 'Extractions', ['16']);
    expect(removeStage(j, 'x:a1').teeth).toEqual({ [KEY]: ['16'] });
  });
  it('a change of specialty drops the teeth of the old phases and keeps those of added stages', () => {
    const added = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' });
    const j = setStepTeeth(setStepTeeth(added, 'x:a1', 'Place implant', ['46']), 'p:0', 'Extractions', ['16']);
    expect(journeyForNewSpecialty(j)!.teeth).toEqual({ [markKey('x:a1', 'Place implant')]: ['46'] });
    expect(journeyForNewSpecialty(base)).toBeUndefined();
  });
  it('a copy and a template keep them: they say which teeth a step is about, and the copied tooth charts are kept too (progress is not)', () => {
    const j = journeyForCopy(base)!;
    expect(j.teeth).toEqual({ [KEY]: ['16', '26'] });
    expect(j.marks).toBeUndefined();
  });
});
