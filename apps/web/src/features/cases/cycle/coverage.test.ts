import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { foundCount, chainNumbers } from './chain';
import { coverageOf } from './coverage';
import { linkAnswer } from './answers';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { chartOf, planOf } from './cycle.testkit';

const caseOf = (specialty: string, widgets: Record<string, unknown>, patch: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty(specialty)), widgets, ...patch });
const cover = (c: CaseRecord, lang: 'en' | 'ar' = 'en') => coverageOf(c, getSpecialty(c.specialty), BUILTIN_TREE, lang);
const rowOf = (c: CaseRecord, text: string) => cover(c).rows.find((r) => r.text === text)!;

describe('does the plan answer the problems?', () => {
  const teeth = chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] });

  it('a problem is planned when every one of its teeth has a plan item; the treatments and their count come with it', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '16': ['rct'], '26': ['rct', 'crown'] }, { _for: { 'caries.deep': ['crown'] } }) }); // crown is no usual choice for a deep caries: the dentist linked it
    const row = rowOf(c, 'Caries · deep: 16, 26');
    expect(row).toMatchObject({ status: 'planned', plannedTeeth: ['16', '26'], unplannedTeeth: [], teeth: ['16', '26'], column: 'Findings' });
    expect(row.treatments).toEqual(['Root canal', 'Crown']);
    expect(row.answering).toEqual(['rct', 'crown']);
    expect(row.offers).toEqual([]);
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
    expect(rowOf(c, 'Caries · deep: 16, 26').steps).toBe(2); // 'Impression' names no treatment of this problem: it is not counted for it
    expect(rowOf(c, 'Missing: 36').steps).toBe(0);
  });

  it('lists a problem that is not tied to teeth without a status (a chip of the problem list), once', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '36': ['missing'] }) });
    c.problem = { '0': [{ text: 'Missing: 36', hl: false }], '1': [{ text: 'Bruxism', hl: false }], '2': [{ text: 'bruxism', hl: false }, { text: 'Open contact', hl: false }] };
    const rows = cover(c).rows;
    expect(rows.map((r) => r.text)).toEqual(['Missing: 36', 'Bruxism', 'Open contact']);
    expect(rows[1]).toMatchObject({ teeth: [], column: 'Occlusion & function' });
    expect(rows[1].status).toBeUndefined();
    expect(cover(c).toPlan).toBe(3); // the tooth-linked one and the two problems that are not tied to a tooth all wait for a treatment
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

describe('each problem waits for its own treatment', () => {
  const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
  const chart = () => {
    const teeth: Record<string, string[]> = Object.fromEntries(MOUTH.map((f) => [f, ['periodontal.calculus']]));
    teeth['11'] = ['periodontal.calculus', 'discoloured.stain'];
    teeth['21'] = ['periodontal.calculus', 'discoloured.stain'];
    return chartOf(teeth);
  };
  const scalingEverywhere = () => planOf(Object.fromEntries(MOUTH.map((f) => [f, ['scaling']])), { _for: { 'periodontal.calculus': ['scaling'] } });
  const owner = () => caseOf('perio', { teeth: chart(), teethPlan: scalingEverywhere() });
  const stainRow = (c: CaseRecord) => cover(c).rows.find((r) => r.id === 'teeth|discoloured.stain')!;
  const calculusRow = (c: CaseRecord) => cover(c).rows.find((r) => r.id === 'teeth|periodontal.calculus')!;
  const withPlan = (c: CaseRecord, plan: unknown): CaseRecord => ({ ...c, widgets: { ...c.widgets, teethPlan: plan } });

  it('the owner case: scaling chosen for the calculus of the whole mouth does not plan the stain on 11 and 21, it is only offered', () => {
    const c = owner();
    const stain = stainRow(c);
    expect(stain).toMatchObject({ status: 'none', plannedTeeth: [], unplannedTeeth: ['11', '21'], treatments: [], answering: [], steps: 0 });
    expect(stain.offers).toEqual([{ id: 'scaling', label: 'Scaling' }]);
    expect(calculusRow(c)).toMatchObject({ status: 'planned', treatments: ['Scaling'], answering: ['scaling'], offers: [] });
    const cov = cover(c);
    expect([cov.planned, cov.toPlan]).toEqual([1, 1]);
  });

  it('one tap on "also treats this" (the link) plans the stain with Scaling, and the calculus row does not change', () => {
    const c = owner();
    const linked = withPlan(c, linkAnswer(parseToothPlan(c.widgets.teethPlan), 'discoloured.stain', 'scaling'));
    expect(stainRow(linked)).toMatchObject({ status: 'planned', treatments: ['Scaling'], answering: ['scaling'], offers: [] });
    expect(calculusRow(linked)).toEqual(calculusRow(c));
  });

  it('choosing Whitening for the stain plans it with Whitening only; Scaling stays an offer nobody counts', () => {
    const c = owner();
    const plan = parseToothPlan(c.widgets.teethPlan);
    const teeth = { ...plan.teeth, '11': { plan: ['scaling', 'whitening'] }, '21': { plan: ['scaling', 'whitening'] } };
    const chosen = withPlan(c, linkAnswer({ ...plan, teeth }, 'discoloured.stain', 'whitening'));
    expect(stainRow(chosen)).toMatchObject({ status: 'planned', treatments: ['Whitening'], answering: ['whitening'] });
    expect(stainRow(chosen).offers).toEqual([{ id: 'scaling', label: 'Scaling' }]);
    expect(calculusRow(chosen)).toMatchObject({ status: 'planned', treatments: ['Scaling'], offers: [{ id: 'whitening', label: 'Whitening' }] });
    expect(cover(chosen).toPlan).toBe(0);
  });

  it('the steps of a row are the steps of the treatments that answer it', () => {
    const c = owner();
    c.steps = { '0': [{ text: 'Scaling: full mouth', hl: false }] };
    c.journey = { v: 1, teeth: { 'p:0|scaling: full mouth': MOUTH } } as never;
    expect(calculusRow(c).steps).toBe(1);
    expect(stainRow(c).steps).toBe(0); // the same step is about 11 and 21, but it belongs to the calculus
  });

  it('a plan from before links existed reads as it did where the treatment is a usual choice', () => {
    const c = caseOf('perio', { teeth: chart(), teethPlan: planOf(Object.fromEntries(MOUTH.map((f) => [f, ['scaling']]))) });
    expect(calculusRow(c)).toMatchObject({ status: 'planned', treatments: ['Scaling'] });
    expect(stainRow(c)).toMatchObject({ status: 'none' }); // scaling is not a usual choice for a stain: it is offered
    expect(stainRow(c).offers.map((o) => o.id)).toEqual(['scaling']);
  });
});

describe('the numbers of the chain', () => {
  const sp = getSpecialty('prostho');
  const nums = (c: CaseRecord) => chainNumbers(c, sp, BUILTIN_TREE);

  it('is all zero for an empty case', () => {
    expect(nums(caseOf('prostho', {}))).toEqual({ found: 0, problems: 0, planned: 0, toPlan: 0, stepsDone: 0, stepsTotal: 0 });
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

describe('only problems wait for a treatment (the dentist\'s flip, the app\'s guess)', () => {
  const teeth = chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] });

  it('every row says which point it is and whether it is a problem; with no flip all tooth rows are problems', () => {
    const c = caseOf('prostho', { teeth });
    expect(cover(c).rows.map((r) => [r.key, r.kind])).toEqual([
      ['i:teeth|missing', 'problem'],
      ['i:teeth|caries.deep', 'problem'],
    ]);
  });

  it('a tooth item flipped to a finding has no status, no plan question and is in no count; the others are untouched', () => {
    const c = caseOf('prostho', { teeth, teethPlan: planOf({ '36': ['implant'] }) }, { pointKinds: { v: 1, k: { 'i:teeth|caries.deep': 'f' } } });
    const got = cover(c);
    const row = got.rows.find((r) => r.key === 'i:teeth|caries.deep')!;
    expect(row).toMatchObject({ kind: 'finding', teeth: ['16', '26'], treatments: [], steps: 0 });
    expect(row.status).toBeUndefined();
    expect(row.suggested).toBeUndefined();
    expect([got.planned, got.toPlan]).toEqual([1, 0]);
    expect(got.rows.find((r) => r.key === 'i:teeth|missing')).toMatchObject({ kind: 'problem', status: 'planned' });
  });

  it('flipping it back to a problem makes it wait for a treatment again', () => {
    const c = caseOf('prostho', { teeth }, { pointKinds: { v: 1, k: { 'i:teeth|caries.deep': 'p' } } });
    expect(cover(c).toPlan).toBe(2);
  });

  it('a typed chip in the column\'s neutral list is a finding row; one the dentist flipped is a problem row (and the other way round)', () => {
    const c = caseOf('ortho', {});
    c.problem = { '3': [{ text: 'Straight profile', hl: false }, { text: 'Convex profile', hl: false }] };
    expect(cover(c).rows.map((r) => [r.text, r.kind])).toEqual([['Straight profile', 'finding'], ['Convex profile', 'problem']]);
    c.pointKinds = { v: 1, k: { 'c:straight profile': 'p', 'c:convex profile': 'f' } };
    expect(cover(c).rows.map((r) => [r.text, r.kind])).toEqual([['Straight profile', 'problem'], ['Convex profile', 'finding']]);
  });

  it('a chip a clinical tool wrote is the point of that tool\'s item: a normal reading is a finding row with the tool\'s key', () => {
    const c = caseOf('ortho', { ceph: { formatVersion: 1, sna: 82, snb: 80 } });
    c.problem = { '1': [{ text: 'Class I skeletal', hl: false }] };
    expect(cover(c).rows.map((r) => [r.key, r.kind])).toEqual([['i:ceph|problem|skeletal|class i skeletal', 'finding']]);
  });
});

describe('chain numbers: found stays every point, problems are the ones that wait', () => {
  it('problems = points that are problems; found - problems = findings', () => {
    const c = caseOf('ortho', {});
    c.problem = { '2': [{ text: 'Spacing', hl: false }], '3': [{ text: 'Straight profile', hl: false }, { text: 'Convex profile', hl: false }] };
    c.findings = [{ text: 'Cracked cusp', flag: true }];
    const n = (x: CaseRecord) => chainNumbers(x, getSpecialty(x.specialty), BUILTIN_TREE);
    expect(n(c)).toMatchObject({ found: 4, problems: 3 });
    expect(n({ ...c, pointKinds: { v: 1, k: { 'c:spacing': 'f', 'c:cracked cusp': 'f' } } })).toMatchObject({ found: 4, problems: 1 });
  });

  it('found is the same count the Diagnose list shows (listed points)', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '16': ['caries.deep'], '36': ['missing'] }) });
    c.problem = { '0': [{ text: 'Missing: 36', hl: false }] };
    c.findings = [{ text: 'Cracked cusp', flag: true }];
    expect(chainNumbers(c, getSpecialty('prostho'), BUILTIN_TREE).found).toBe(foundCount(c, getSpecialty('prostho')));
  });
});
