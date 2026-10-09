import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { foundCount, chainNumbers } from './chain';
import { coverageOf } from './coverage';
import { chartOf, planOf } from './cycle.testkit';

const caseOf = (specialty: string, widgets: Record<string, unknown>, patch: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty(specialty)), widgets, ...patch });
const cover = (c: CaseRecord, lang: 'en' | 'ar' = 'en') => coverageOf(c, getSpecialty(c.specialty), BUILTIN_TREE, lang);
const rowOf = (c: CaseRecord, text: string) => cover(c).rows.find((r) => r.text === text)!;

describe('does the plan answer the problems?', () => {
  const teeth = chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] });

  it('a problem is planned when every one of its teeth has a plan item; the treatments and their count come with it', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '26': ['rct', 'crown'] }) });
    const row = rowOf(c, 'Caries · deep: 16, 26');
    expect(row).toMatchObject({ status: 'planned', plannedTeeth: ['16', '26'], unplannedTeeth: [], teeth: ['16', '26'], column: 'Findings' });
    expect(row.treatments).toEqual(['Root canal', 'Crown']);
    expect(row.suggested).toBeUndefined();
  });

  it('a problem with some teeth planned is "partly" and names the teeth still to plan', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'] }) });
    const row = rowOf(c, 'Caries · deep: 16, 26');
    expect(row).toMatchObject({ status: 'partly', plannedTeeth: ['16'], unplannedTeeth: ['26'] });
    expect(row.treatments).toEqual(['Root canal']);
    expect(row.suggested).toMatchObject({ id: 'rct', label: 'Root canal' });
  });

  it('a problem with no plan on its teeth is "none", with the first suggestion of the plan chart\'s rules', () => {
    const c = caseOf('prostho', { teeth });
    const missing = rowOf(c, 'Missing: 36');
    expect(missing).toMatchObject({ status: 'none', plannedTeeth: [], unplannedTeeth: ['36'], treatments: [], steps: 0 });
    expect(missing.suggested).toMatchObject({ id: 'implant', label: 'Implant', newBridge: false });
    expect(rowOf(c, 'Caries · deep: 16, 26').suggested?.id).toBe('rct');
  });

  it('an item with no suggestion rule has none to offer', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '16': ['appliance.bracket'] }) });
    expect(cover(c).rows[0]).toMatchObject({ status: 'none' });
    expect(cover(c).rows[0].suggested).toBeUndefined();
  });

  it('counts the planned and the problems still to plan (partly counts as still to plan)', () => {
    expect(cover(caseOf('prostho', { teeth })).toPlan).toBe(2);
    const partly = cover(caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '36': ['implant'] }) }));
    expect([partly.planned, partly.toPlan]).toEqual([1, 1]);
    const all = cover(caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '26': ['rct'], '36': ['implant'] }) }));
    expect([all.planned, all.toPlan]).toEqual([2, 0]);
  });

  it('counts the steps of the journey that are about the problem\'s teeth, once each', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '26': ['rct'] }) });
    c.steps = { '0': [{ text: 'Root canal 16', hl: false }, { text: 'Root canal 26', hl: false }, { text: 'Impression', hl: false }] };
    c.journey = { v: 1, teeth: { 'p:0|root canal 16': ['16'], 'p:0|root canal 26': ['26'], 'p:0|impression': ['16', '26'] } } as never;
    expect(rowOf(c, 'Caries · deep: 16, 26').steps).toBe(3);
    expect(rowOf(c, 'Missing: 36').steps).toBe(0);
  });

  it('lists a problem that is not tied to teeth without a status (a chip of the problem list), once', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '36': ['missing'] }) });
    c.problem = { '0': [{ text: 'Missing: 36', hl: false }], '1': [{ text: 'Bruxism', hl: false }], '2': [{ text: 'bruxism', hl: false }, { text: 'Open contact', hl: false }] };
    const rows = cover(c).rows;
    expect(rows.map((r) => r.text)).toEqual(['Missing: 36', 'Bruxism', 'Open contact']);
    expect(rows[1]).toMatchObject({ teeth: [], column: 'Occlusion & function' });
    expect(rows[1].status).toBeUndefined();
    expect(cover(c).toPlan).toBe(1); // only the tooth-linked one needs a plan
  });

  it('leaves out a record whose chip the dentist deleted (he does not want it in the diagnosis, so it is not asked to be planned either)', () => {
    const c = caseOf('prostho', { teeth: { ...chartOf({ '36': ['missing'], '16': ['caries.deep'] }), _auto: { missing: { off: true } } } });
    expect(cover(c).rows.map((r) => r.text)).toEqual(['Caries · deep: 16']);
  });

  it('an older chip with the old wording is the same problem as its record, not another one under "other problems"', () => {
    const permanent = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
    const written = { wear: { problem: { slot: '1', text: 'Wear: 32 teeth' } } };
    const c = caseOf('prostho', { teeth: { ...chartOf(Object.fromEntries(permanent.map((f) => [f, ['wear']]))), _auto: written } });
    c.problem = { '1': [{ text: 'Wear: 32 teeth', hl: false }] };
    const rows = cover(c).rows;
    expect(rows.map((r) => r.text)).toEqual(['Wear: full mouth']);
    expect(rows[0].teeth).toHaveLength(32);
    expect(rows[0].status).toBe('none');
  });

  it('has no rows for a case without records', () => {
    expect(cover(caseOf('prostho', {}))).toEqual({ rows: [], planned: 0, toPlan: 0 });
  });

  it('names the treatments in the language asked for', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '26': ['rct'] }) });
    expect(cover(c, 'ar').rows.find((r) => r.teeth.includes('16'))!.treatments).toEqual(['علاج جذور']);
  });
});

describe('the numbers of the chain', () => {
  const sp = getSpecialty('prostho');
  const nums = (c: CaseRecord) => chainNumbers(c, sp, BUILTIN_TREE);

  it('is all zero for an empty case', () => {
    expect(nums(caseOf('prostho', {}))).toEqual({ found: 0, planned: 0, toPlan: 0, stepsDone: 0, stepsTotal: 0 });
  });

  it('found = the distinct problem chips plus the key findings that are not in the problem list', () => {
    const c = caseOf('prostho', {});
    c.problem = { '0': [{ text: 'Missing: 36', hl: false }], '2': [{ text: 'Caries: 16', hl: false }, { text: 'missing: 36', hl: false }] };
    c.findings = [{ text: 'MISSING: 36', flag: false }, { text: 'Cracked cusp', flag: true }];
    expect(foundCount(c, sp)).toBe(3);
    expect(nums(c).found).toBe(3);
  });

  it('does not count a chip in a column the specialty does not show', () => {
    const c = caseOf('prostho', {});
    c.problem = { '9': [{ text: 'Old column', hl: false }] };
    expect(nums(c).found).toBe(0);
  });

  it('planned and to-plan come from the coverage, the steps from the journey', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '16': ['caries.deep'], '36': ['missing'] }), teethPlan: planOf({ '16': ['rct'] }) });
    c.steps = { '0': [{ text: 'Root canal', hl: false }, { text: 'Crown', hl: false }] };
    c.journey = { v: 1, marks: { 'p:0|root canal': { s: 'done' } } } as never;
    expect(nums(c)).toMatchObject({ planned: 1, toPlan: 1, stepsDone: 1, stepsTotal: 2 });
  });
});
