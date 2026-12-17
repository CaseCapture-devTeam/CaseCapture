import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { mergeCaseFields } from '@/storage/mergeFields';
import { blankCase } from './repo';
import { buildFacts } from '@/features/patientPage/retention/facts';
import { PATIENT_REMINDERS_DEFAULT } from '@casecapture/shared';
import {
  carryRename,
  cycleMark,
  deriveJourney,
  isEmptyJourney,
  journeyForCopy,
  journeyForNewSpecialty,
  markKey,
  moveStepMarks,
  parseJourney,
  pruneMarks,
  removeStage,
  setStepCare,
  stepCareOf,
} from './journey';

const sp = BUILT_IN_SPECIALTIES.ortho!;
const tag = (text: string) => ({ text, hl: false });
const steps = { '0': [tag('Non-extraction'), tag('Levelling & alignment')], '1': [tag('Space closure')], '2': [] as { text: string; hl: boolean }[] };
const caseWith = (journey?: CaseJourney): CaseRecord => ({ specialty: 'ortho', steps, ...(journey ? { journey } : {}) }) as unknown as CaseRecord;
const KEY = markKey('p:0', 'Non-extraction');

describe('care after a step: what the dentist said', () => {
  it('is read tolerantly: only the four choices, on any key; anything else is dropped', () => {
    const j = parseJourney({ v: 1, careKind: { [KEY]: 'none', a: 'extraction', b: 'implant', c: 'rct', d: 'crown', e: 5, f: null } })!;
    expect(j.careKind).toEqual({ [KEY]: 'none', a: 'extraction', b: 'implant', c: 'rct' });
    expect(parseJourney({ v: 1, careKind: 'x' })).toEqual({ v: 1 });
    expect(parseJourney({ v: 1, careKind: ['none'] })).toEqual({ v: 1 });
  });
  it('is written per step, case-insensitive on the step text, and "automatic" takes it away', () => {
    let j = setStepCare(undefined, 'p:0', 'Non-extraction', 'extraction');
    expect(stepCareOf(j, KEY)).toBe('extraction');
    j = setStepCare(j, 'p:0', 'NON-extraction', 'none');
    expect(j.careKind).toEqual({ [KEY]: 'none' });
    j = setStepCare(j, 'p:0', 'Non-extraction', null);
    expect(j.careKind).toBeUndefined();
    expect(stepCareOf(undefined, KEY)).toBeUndefined();
  });
  it('makes a journey that is not empty, and shows on the step of the view only when said', () => {
    expect(isEmptyJourney({ v: 1, careKind: { [KEY]: 'none' } })).toBe(false);
    const view = deriveJourney(caseWith(setStepCare(undefined, 'p:0', 'Non-extraction', 'extraction')), sp);
    expect(view.stages[0]!.steps[0]!.care).toBe('extraction');
    expect(view.stages[0]!.steps[1]).not.toHaveProperty('care');
  });
});

describe('care after a step follows the step', () => {
  const base = setStepCare(undefined, 'p:0', 'Non-extraction', 'none');
  it('a renamed step takes it along; a new wording that already says something keeps its own', () => {
    expect(carryRename(base, 'p:0', 'Non-extraction', 'No extraction').careKind).toEqual({ [markKey('p:0', 'No extraction')]: 'none' });
    const both = setStepCare(base, 'p:0', 'No extraction', 'extraction');
    expect(carryRename(both, 'p:0', 'Non-extraction', 'No extraction').careKind).toEqual({ [markKey('p:0', 'No extraction')]: 'extraction' });
  });
  it('a step moved to another stage takes it along', () => {
    expect(moveStepMarks(base, 'p:0', 'Non-extraction', 'p:1', 'Non-extraction').careKind).toEqual({ [markKey('p:1', 'Non-extraction')]: 'none' });
  });
  it('pruning drops what belongs to a step that is gone', () => {
    const j = setStepCare(base, 'p:1', 'Space closure', 'extraction');
    const kept = pruneMarks({ steps, specialty: 'ortho', journey: j } as unknown as CaseRecord, sp)!;
    expect(Object.keys(kept.careKind!).sort()).toEqual([KEY, markKey('p:1', 'Space closure')].sort());
    expect(pruneMarks({ steps: { '0': [tag('Levelling & alignment')], '1': [] }, specialty: 'ortho', journey: j } as unknown as CaseRecord, sp)).toBeUndefined();
  });
  it('removing a stage takes it with it; a copy keeps it; "Change specialty" drops the phases\' ones', () => {
    const j = setStepCare(setStepCare(undefined, 'p:0', 'Non-extraction', 'none'), 'p:1', 'Space closure', 'rct');
    expect(removeStage(j, 'p:0').careKind).toEqual({ [markKey('p:1', 'Space closure')]: 'rct' });
    expect(journeyForCopy(base)!.careKind).toEqual(base.careKind);
    expect(journeyForNewSpecialty(j)).toBeUndefined();
  });
});

describe('care after a step on two devices', () => {
  const make = (over: Partial<CaseRecord>): CaseRecord => ({ ...blankCase(BUILT_IN_SPECIALTIES.ortho!), id: 'c1', createdAt: 1, updatedAt: 1000, syncId: 's', steps: { '0': [tag('Non-extraction'), tag('Levelling & alignment')] }, ...over });
  it('a step only the other device answered keeps its answer; both answered: the winner\'s', () => {
    const winner = make({ updatedAt: 2000, journey: setStepCare(undefined, 'p:0', 'Non-extraction', 'none') });
    const loser = make({ updatedAt: 1500, journey: setStepCare(setStepCare(undefined, 'p:0', 'Non-extraction', 'extraction'), 'p:0', 'Levelling & alignment', 'implant') });
    expect(mergeCaseFields(winner, loser).journey!.careKind).toEqual({ [KEY]: 'none', [markKey('p:0', 'Levelling & alignment')]: 'implant' });
  });
  it('an answer for a step that no longer exists is dropped', () => {
    const winner = make({ updatedAt: 2000, steps: { '0': [tag('Levelling & alignment')] } });
    const gone = make({ updatedAt: 1500, steps: { '0': [] }, journey: setStepCare(undefined, 'p:0', 'Nothing', 'none') });
    expect(mergeCaseFields(winner, gone).journey?.careKind).toBeUndefined();
  });
});

describe('the patient page honours what the dentist said before reading the name', () => {
  const NOW = new Date(2026, 9, 20, 12).getTime();
  const factsOf = (journey: CaseJourney | undefined, stepsOf = steps) => {
    const c = { specialty: 'ortho', steps: stepsOf, createdAt: NOW - 1000, beforeIds: [], afterIds: [], ...(journey ? { journey } : {}) } as unknown as CaseRecord;
    const view = deriveJourney(c, sp);
    return buildFacts({ c, view, prefs: { ...PATIENT_REMINDERS_DEFAULT, on: true }, clinic: '', today: '2026-10-20' });
  };
  const done = (j: CaseJourney | undefined, text: string) => cycleMark(j, 'p:0', text, NOW);

  it('a non-extraction step ticked done gives no extraction aftercare', () => {
    expect(factsOf(done(undefined, 'Non-extraction'))!.aftercare).toBeNull();
  });
  it('"Extraction" chosen by hand on a step with another name gives that aftercare; "None" turns an automatic one off; automatic again reads the name', () => {
    expect(factsOf(done(setStepCare(undefined, 'p:0', 'Levelling & alignment', 'extraction'), 'Levelling & alignment'))!.aftercare?.kind).toBe('extraction');
    const named = { '0': [tag('Extractions')], '1': [], '2': [] };
    expect(factsOf(done(undefined, 'Extractions'), named)!.aftercare?.kind).toBe('extraction');
    expect(factsOf(done(setStepCare(undefined, 'p:0', 'Extractions', 'none'), 'Extractions'), named)!.aftercare).toBeNull();
    expect(factsOf(done(setStepCare(setStepCare(undefined, 'p:0', 'Extractions', 'none'), 'p:0', 'Extractions', null), 'Extractions'), named)!.aftercare?.kind).toBe('extraction');
  });
});
