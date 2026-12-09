import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import i18n from '@/i18n';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { mergeCaseFields } from '@/storage/mergeFields';
import { deriveJourney } from '../journey';
import { setPointKind } from '../pointKinds';
import { mergeProblemPlans, parseProblemPlans } from '../problemPlans';
import { coverageOf, type CoverageRow } from './coverage';
import { current, openCase, writeTool } from './cycle.testkit';
import { otherSuggestions, suggestForMany } from './otherPlan';
import { changeOtherReasonsNow, changeOtherStageNow, chooseOtherNow, dropLineNow, removeOtherNow, targetOf } from './otherPlanActions';
import { starterFor } from './problemTreatments';

vi.setConfig({ testTimeout: 30000 });
beforeAll(async () => {
  await openUserDb('other-problems-test');
  await useLearning.getState().load();
});
afterAll(() => closeUserDb());

const cover = (lang: 'en' | 'ar' = 'en') => coverageOf(current(), getSpecialty('ortho'), BUILTIN_TREE, lang);
const rowOf = (text: string, lang: 'en' | 'ar' = 'en'): CoverageRow => cover(lang).rows.find((r) => r.text === text)!;
const RME = { row: 'Special procedure', value: 'Rapid Maxillary Expansion' };
const GONIAL = 'Small gonial angle (closed, horizontal form)';
const stepsOf = () => deriveJourney(current(), getSpecialty('ortho')).stages.flatMap((s) => s.steps);

/** An orthodontic case whose records say a small gonial angle, a growth tendency, a Bolton excess, a deep curve of Spee, an overjet and a mouth breather. */
function records() {
  openCase('ortho');
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
  writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
}

describe('the Plan tab lists the points of the Diagnose tab once', () => {
  it('a typed key finding marked as a problem, a tool item without a column chip and the column chips all appear once; a flip to finding moves one out', () => {
    records();
    useEditor.getState().update((d) => {
      d.findings = [...d.findings, { text: 'Asymmetric smile', flag: true }];
      d.problem = { ...d.problem, '2': [...(d.problem['2'] ?? []), { text: 'Spacing', hl: false }] };
      d.pointKinds = setPointKind(d.pointKinds, 'c:asymmetric smile', 'p');
    });
    const texts = cover().rows.filter((r) => r.kind === 'problem').map((r) => r.text);
    // 'Increased OJ' (the tool's key finding) and 'Increased overjet' (its column problem) are the same problem: one row
    expect(texts).not.toContain('Increased OJ');
    for (const t of ['Asymmetric smile', 'Spacing', 'Increased overjet', 'Mouth breather']) expect(texts.filter((x) => x === t), t).toHaveLength(1);
    expect(new Set(texts).size).toBe(texts.length);
    expect(rowOf('Asymmetric smile')).toMatchObject({ isKey: true, kind: 'problem', teeth: [] });
    // flipped to a finding it leaves the problems (and the numbers) and waits in the Findings fold
    const before = cover().toPlan;
    useEditor.getState().update((d) => {
      d.pointKinds = setPointKind(d.pointKinds, 'c:asymmetric smile', 'f');
    });
    expect(rowOf('Asymmetric smile').kind).toBe('finding');
    expect(cover().toPlan).toBe(before - 1);
  });
});

describe('the readings of the clinical tools outside their norm ("From your records")', () => {
  it('lists every abnormal reading of every tool, grouped by tool, once: a reading a point already says is not listed again', () => {
    records();
    const readings = cover().rows.filter((r) => r.reading);
    expect(readings.map((r) => [r.reading!.tool, r.column, r.text])).toEqual([
      ['ceph', 'Cephalometric analysis', GONIAL],
      ['ceph', 'Cephalometric analysis', 'Counter-clockwise (horizontal) growth tendency'],
      ['orthoAnalysis', 'Orthodontic analysis', 'Lower tooth-size excess (anterior)'],
    ]);
    expect(readings[0]!.key).toBe('r:ceph|gonial');
    // the overjet, the curve of Spee, the habit and the molar are points already: their readings are not offered a second time
    expect(cover().rows.filter((r) => r.reading).length).toBe(3);
  });

  it('are offered, not forced: not in "to plan" until a treatment is chosen, then they count as planned', () => {
    records();
    const before = cover();
    expect(before.toPlan).toBe(before.rows.filter((r) => r.kind === 'problem' && !r.reading).length);
    expect(chooseOtherNow([targetOf(rowOf(GONIAL))], { row: 'Special procedure', value: 'Miniscrew' })).toBe(true);
    const after = cover();
    expect([after.planned, after.toPlan]).toEqual([1, before.toPlan]);
    expect(rowOf(GONIAL).otherPlans).toEqual([{ row: 'Special procedure', value: 'Miniscrew', stage: expect.any(String) }]);
  });

  it('a reading back in its norm keeps its treatments and says so', () => {
    records();
    chooseOtherNow([targetOf(rowOf(GONIAL))], { row: 'Special procedure', value: 'Miniscrew' });
    writeTool('ceph', { formatVersion: 1, gonial: 130, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
    expect(rowOf(GONIAL)).toMatchObject({ reading: { gone: true }, otherPlans: [{ value: 'Miniscrew' }] });
    expect(cover().planned).toBe(1);
  });

  it('are worded in the case language', () => {
    records();
    expect(cover('ar').rows.filter((r) => r.reading).map((r) => r.text)).toContain('زاوية فكية صغيرة');
  });
});

describe('choosing treatments for problems that are not tied to a tooth', () => {
  it('one problem takes several treatments; each writes its plan line, its step and its link once, and never twice', () => {
    records();
    const t = [targetOf(rowOf('Mouth breather'))];
    expect(current().problemPlans).toBeUndefined();
    expect(rowOf('Mouth breather').otherPlans).toBeUndefined();
    expect(chooseOtherNow(t, RME)).toBe(true);
    expect(chooseOtherNow(t, { row: 'Appliance', value: 'MBT' })).toBe(true);
    expect(chooseOtherNow(t, RME)).toBe(false);
    const c = current();
    expect(c.plan.find((r) => r.label === 'Special procedure')!.values.filter((v) => v === RME.value)).toHaveLength(1);
    expect(c.plan.find((r) => r.label === 'Appliance')!.values).toEqual(['MBT']);
    expect(stepsOf().filter((s) => s.text === RME.value)).toHaveLength(1);
    expect(rowOf('Mouth breather').otherPlans!.map((p) => p.value)).toEqual([RME.value, 'MBT']);
    expect(rowOf('Mouth breather').otherPlans![0]!.stage).toBeTruthy();
    expect(cover().planned).toBe(1);
  });

  it('a reason joins the plan line reasons and the stage of the step can be changed', () => {
    records();
    const t = [targetOf(rowOf('Mouth breather'))];
    chooseOtherNow(t, RME);
    changeOtherReasonsNow(RME, (cur) => [...cur, 'Correct the transverse discrepancy'], 'Correct the transverse discrepancy');
    changeOtherReasonsNow(RME, (cur) => [...cur, 'Expand the constricted arch']);
    expect(current().justify['why_special procedure__rapid maxillary expansion']).toBe('Correct the transverse discrepancy; Expand the constricted arch');
    const stages = deriveJourney(current(), getSpecialty('ortho')).stages;
    const other = stages.find((s) => !s.steps.some((x) => x.text === RME.value))!;
    changeOtherStageNow(t, RME, other.id);
    expect(deriveJourney(current(), getSpecialty('ortho')).stages.find((s) => s.id === other.id)!.steps.map((s) => s.text)).toContain(RME.value);
    expect(stepsOf().filter((s) => s.text === RME.value)).toHaveLength(1);
  });

  it('several problems ticked together: the treatment is linked to each, and its line and step are written once', () => {
    records();
    const targets = [targetOf(rowOf('Mouth breather')), targetOf(rowOf(GONIAL)), targetOf(rowOf('Increased overjet'))];
    expect(chooseOtherNow(targets, RME)).toBe(true);
    const c = current();
    expect(c.plan.find((r) => r.label === 'Special procedure')!.values).toEqual([RME.value]);
    expect(stepsOf().filter((s) => s.text === RME.value)).toHaveLength(1);
    expect(Object.keys(c.problemPlans!).sort()).toEqual(targets.map((x) => x.key).sort());
    expect(cover().planned).toBe(3);
  });

  it('taking it off one problem keeps the line for the other; off the last one offers to take the line and its step out, and Undo brings it back', () => {
    records();
    const a = targetOf(rowOf('Mouth breather'));
    const b = targetOf(rowOf('Increased overjet'));
    chooseOtherNow([a, b], RME);
    expect(removeOtherNow([a], RME)).toBeNull();
    expect(current().plan.find((r) => r.label === 'Special procedure')!.values).toContain(RME.value);
    const orphan = removeOtherNow([b], RME);
    expect(orphan).toMatchObject({ value: RME.value });
    expect(cover().planned).toBe(0);
    // the line and its step stay until he says so
    expect(current().plan.find((r) => r.label === 'Special procedure')!.values).toContain(RME.value);
    dropLineNow(orphan!);
    expect(current().plan.find((r) => r.label === 'Special procedure')!.values).not.toContain(RME.value);
    expect(stepsOf().some((s) => s.text === RME.value)).toBe(false);
    useEditor.getState().undo();
    expect(current().plan.find((r) => r.label === 'Special procedure')!.values).toContain(RME.value);
  });
});

describe('what is suggested for a problem', () => {
  const sp = () => getSpecialty('ortho');
  const none = { items: new Map(), pairs: new Map() };

  it('the starter rules give catalogue items for the common problems; until growing or adult is said, both take turns', () => {
    for (const p of ['Posterior crossbite', 'Upper crowding', 'Increased overjet', 'Gummy smile', 'Impacted canine']) expect(starterFor('ortho', p).length, p).toBeGreaterThanOrEqual(2);
    expect(starterFor('ortho', 'Posterior crossbite', 'growing').slice(0, 2)).toEqual([['Special procedure', 'Rapid Maxillary Expansion'], ['Special procedure', 'Quad Helix']]);
    expect(otherSuggestions(sp(), 'Posterior crossbite', none, 'growing').map((s) => s.value).slice(0, 2)).toEqual(['Rapid Maxillary Expansion', 'Quad Helix']);
    expect(otherSuggestions(sp(), 'Posterior crossbite', none).map((s) => s.value).slice(0, 4)).toEqual(['Rapid Maxillary Expansion', 'Miniscrew-assisted expansion (MARPE)', 'Quad Helix', 'Surgically assisted expansion (SARPE)']);
  });

  it('his own most used treatments come first, then the starter ones, each once', () => {
    const learn = useLearning.getState().learnProblemPick;
    for (let i = 0; i < 3; i++) learn('ortho', '2', 'Posterior crossbite', 'Appliance', 'Roth');
    for (let i = 0; i < 2; i++) learn('ortho', '2', 'Posterior crossbite', 'Special procedure', 'Own expander');
    learn('ortho', '2', 'Posterior crossbite', 'Special procedure', 'Quad Helix');
    const got = otherSuggestions(sp(), 'posterior crossbite', useLearning.getState());
    expect(got.map((s) => `${s.value}${s.learned ? '*' : ''}`)).toEqual(['Roth*', 'Own expander*', 'Quad Helix*', 'Rapid Maxillary Expansion', 'Miniscrew-assisted expansion (MARPE)', 'Surgically assisted expansion (SARPE)', 'Expansion plate', 'Cross elastics']);
    // another problem is not touched by them
    expect(otherSuggestions(sp(), 'Gummy smile', useLearning.getState()).every((s) => !s.learned)).toBe(true);
  });

  it('for several problems the treatment that answers the most comes first, with its count', () => {
    const got = suggestForMany(sp(), ['Posterior crossbite', 'Maxillary deficiency', 'Gummy smile'], none);
    expect(got[0]).toMatchObject({ value: 'Rapid Maxillary Expansion', answers: 2 });
    expect(got.map((s) => s.answers)).toEqual([...got.map((s) => s.answers)].sort((a, b) => b - a));
  });
});

describe('the field travels', () => {
  it('two devices merge per problem and the later list wins; an emptied list is a note that travels', () => {
    const a = { 'c:x': { items: [{ row: 'Appliance', value: 'MBT' }], at: 5 }, 'c:y': { items: [{ row: 'Appliance', value: 'Roth' }], at: 9 } };
    const b = { 'c:x': { items: [], at: 7 }, 'c:z': { items: [{ row: 'Retention', value: 'Hawley retainer' }], at: 1 } };
    const got = mergeProblemPlans(a, b)!;
    expect(got['c:x']).toMatchObject({ items: [], at: 7 });
    expect(Object.keys(got).sort()).toEqual(['c:x', 'c:y', 'c:z']);
    expect(mergeProblemPlans(undefined, undefined)).toBeUndefined();
    const base = current();
    const whole = mergeCaseFields({ ...base, problemPlans: a } as never, { ...base, problemPlans: b } as never);
    expect(whole.problemPlans).toEqual(got);
  });

  it('a damaged value loses only what is damaged', () => {
    expect(parseProblemPlans({ 'c:x': { items: [{ row: 'A', value: 'B' }, { row: 3 }], at: 1 }, bad: { items: [], at: 1 }, 'c:y': 'no' })).toEqual({ 'c:x': { items: [{ row: 'A', value: 'B' }], at: 1 } });
  });
});

describe('the words', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });
  it('say "Planned: …" in English and in Arabic, and the old hint is gone', async () => {
    expect(i18n.t('cycle.other.planned', { list: 'RME · Initial' })).toBe('Planned: RME · Initial');
    expect(i18n.exists('cycle.otherProblemsHint')).toBe(false);
    await i18n.changeLanguage('ar');
    expect(i18n.t('cycle.other.planned', { list: 'RME' })).toContain('RME');
    expect(i18n.t('cycle.other.barText', { count: 3 })).toContain('3');
    await i18n.changeLanguage('en');
  });
});

describe('a tooth treatment linked to a problem that has no teeth (the problem pop-up asked "Which teeth?")', () => {
  it('keeps the chart option and its teeth through reading, merging and an older writer; a damaged link loses only those two fields', () => {
    const raw = { 'c:calculus': { at: 5, items: [{ row: 'Plan', value: 'Scaling: full mouth', step: 'Scaling: full mouth', item: 'scaling', teeth: ['11', '11', '21', 'zz', 7] }, { row: 'Plan', value: 'Crown', item: 'not a valid id!!', teeth: ['16'] }, { row: 'Plan', value: 'Splint', item: 'splint' }] } };
    const items = parseProblemPlans(raw)!['c:calculus']!.items;
    expect(items[0]).toMatchObject({ item: 'scaling', teeth: ['11', '21'] });
    expect(items[1]).toEqual({ row: 'Plan', value: 'Crown' });
    expect(items[2]).toEqual({ row: 'Plan', value: 'Splint' });
    expect(mergeProblemPlans(raw, undefined)!['c:calculus']!.items[0]).toMatchObject({ item: 'scaling' });
  });
});
