import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { mergeCaseFields } from '@/storage/mergeFields';
import { chipKey } from '@/lib/chipAlias';
import { deriveJourney, markKey } from '../journey';
import { itemsOf, liveProblemPlans, mergeProblemPlans, parseProblemPlans, setProblemSkip } from '../problemPlans';
import { coverageOf, type CoverageRow } from './coverage';
import { chartOf, current, openCase, writeTool } from './cycle.testkit';
import { chooseOtherNow, removeOtherNow, targetOf } from './otherPlanActions';
import { firstOpenProblem, needsTreatment } from './nextProblem';
import { stepProblems } from './stepLinks';
import { linkStepsNow, removeFromListNow, skipProblemNow, unlinkStepNow } from './unplannedActions';

vi.setConfig({ testTimeout: 30000 });
beforeAll(async () => {
  await openUserDb('unplanned-test');
  await useLearning.getState().load();
});
afterAll(() => closeUserDb());

const sp = () => getSpecialty(current().specialty);
const cover = () => coverageOf(current(), sp(), BUILTIN_TREE, 'en');
const rowOf = (text: RegExp | string): CoverageRow => cover().rows.find((r) => (typeof text === 'string' ? r.text === text : text.test(r.text)))!;
const RME = { row: 'Special procedure', value: 'Rapid Maxillary Expansion' };
const GONIAL = /gonial/i;
const SIZE = /tooth-size/i;
const OVERJET = /overjet/i;
const allSteps = () => deriveJourney(current(), sp()).stages.flatMap((s) => s.steps.map((step) => ({ stage: s, step })));
const counts = () => [cover().planned, cover().toPlan];

function records() {
  openCase('ortho');
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
  writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
}

const addChip = (text: string) => useEditor.getState().update((d) => void (d.problem = { ...d.problem, '0': [...(d.problem['0'] ?? []), { text, hl: false }] }));

describe('"Not treating this"', () => {
  it('the problem stops waiting: it is in no count, shows as not treated, and one Undo brings it back', () => {
    records();
    addChip('Gummy smile');
    const target = targetOf(rowOf('Gummy smile'));
    const [planned, toPlan] = counts();
    expect(skipProblemNow(target, true)).toBe(true);
    expect(rowOf('Gummy smile').skipped).toBe(true);
    expect(counts()).toEqual([planned, toPlan - 1]);
    // saying it twice changes nothing
    expect(skipProblemNow(target, true)).toBe(false);
    useEditor.getState().undo();
    expect(rowOf('Gummy smile').skipped).toBeUndefined();
    expect(counts()).toEqual([planned, toPlan]);
  });

  it('can be taken back (the problem waits again)', () => {
    records();
    addChip('Gummy smile');
    const target = targetOf(rowOf('Gummy smile'));
    const [, toPlan] = counts();
    skipProblemNow(target, true);
    expect(skipProblemNow(target, false)).toBe(true);
    expect(rowOf('Gummy smile').skipped).toBeUndefined();
    expect(counts()[1]).toBe(toPlan);
    expect(skipProblemNow(target, false)).toBe(false);
  });

  it('a reading offered from the records can be marked too (it is in no count either way)', () => {
    records();
    const [planned, toPlan] = counts();
    skipProblemNow(targetOf(rowOf(SIZE)), true);
    expect(rowOf(SIZE).skipped).toBe(true);
    expect(counts()).toEqual([planned, toPlan]);
  });

  it('a treatment chosen for the problem ends it', () => {
    records();
    const target = targetOf(rowOf(GONIAL));
    skipProblemNow(target, true);
    expect(rowOf(GONIAL).skipped).toBe(true);
    chooseOtherNow([target], RME);
    expect(rowOf(GONIAL).skipped).toBeUndefined();
    expect(rowOf(GONIAL).otherPlans).toBeDefined();
    expect(parseProblemPlans(current().problemPlans)![target.key]!.skip).toBeUndefined();
  });

  it('a problem on teeth: not counted, not the next one to plan, and a plan on its teeth ends it', () => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '36': ['missing'] }));
    expect(counts()).toEqual([0, 2]);
    const missing = rowOf('Missing: 36');
    expect(needsTreatment(missing)).toBe(true);
    skipProblemNow(targetOf(missing), true);
    expect(rowOf('Missing: 36')).toMatchObject({ skipped: true, status: 'none' });
    expect(needsTreatment(rowOf('Missing: 36'))).toBe(false);
    expect(counts()).toEqual([0, 1]);
    expect(firstOpenProblem(cover().rows)?.text).toBe('Caries · deep: 16');
    // planned later: it is simply planned
    useEditor.getState().update((d) => void (d.widgets = { ...d.widgets, teethPlan: { formatVersion: 1, teeth: { '36': { plan: ['implant'] } } } }));
    expect(rowOf('Missing: 36').skipped).toBeUndefined();
    expect(counts()).toEqual([1, 1]);
  });

  it('travels between devices: the later word wins, and taking it back is heard too', () => {
    const a = setProblemSkip(undefined, 'c:gummy smile', true, 100);
    const back = setProblemSkip(a, 'c:gummy smile', false, 200);
    expect(back['c:gummy smile']).toMatchObject({ items: [], at: 200 });
    expect(back['c:gummy smile']!.skip).toBeUndefined();
    expect(mergeProblemPlans(a, back)!['c:gummy smile']!.skip).toBeUndefined();
    expect(mergeProblemPlans(back, a)!['c:gummy smile']!.skip).toBeUndefined();
    const again = setProblemSkip(back, 'c:gummy smile', true, 300);
    expect(mergeProblemPlans(back, again)!['c:gummy smile']!.skip).toBe(true);
    const merged = mergeCaseFields({ problemPlans: again } as never, { problemPlans: back } as never) as { problemPlans?: Record<string, { skip?: true }> };
    expect(merged.problemPlans?.['c:gummy smile']?.skip).toBe(true);
  });

  it('is kept in the shared copy (the team page counts it like the editor), but is no treatment for the files', () => {
    const pp = setProblemSkip(undefined, 'c:gummy smile', true, 100);
    expect(liveProblemPlans(pp)).toBeUndefined();
    expect(liveProblemPlans(pp, true)?.['c:gummy smile']?.skip).toBe(true);
    // a damaged marker is not read as one
    expect(parseProblemPlans({ 'c:x': { items: [], at: 1, skip: 'yes' } })!['c:x']!.skip).toBeUndefined();
  });
});

describe('"Remove from the list"', () => {
  it('a typed problem leaves the list like its own menu does, and Undo brings it back', () => {
    records();
    useEditor.getState().update((d) => void (d.problem = { ...d.problem, '0': [...(d.problem['0'] ?? []), { text: 'Gummy smile', hl: false }] }));
    expect(rowOf('Gummy smile')).toBeDefined();
    const [, toPlan] = counts();
    removeFromListNow(rowOf('Gummy smile'));
    expect(cover().rows.find((r) => r.text === 'Gummy smile')).toBeUndefined();
    expect(counts()[1]).toBe(toPlan - 1);
    useEditor.getState().undo();
    expect(rowOf('Gummy smile')).toBeDefined();
  });

  it('a reading stays in the records but is no longer a problem here (undoable)', () => {
    records();
    const row = rowOf(SIZE);
    expect(row.reading).toBeDefined();
    removeFromListNow(row);
    expect(cover().rows.find((r) => SIZE.test(r.text))).toBeUndefined();
    expect(parseProblemPlans(current().problemPlans)![row.key]!.hide).toBe(true);
    // the record itself is untouched
    expect((current().widgets.orthoAnalysis as { boltonAnterior: number }).boltonAnterior).toBe(84);
    useEditor.getState().undo();
    expect(rowOf(SIZE)).toBeDefined();
  });
});

describe('"Treated by steps already planned"', () => {
  it('an existing step answers the problem: it counts as planned, shares the plan line, and no step or line is made', () => {
    records();
    const a = rowOf(GONIAL);
    const b = rowOf(OVERJET);
    chooseOtherNow([targetOf(a)], RME);
    const step = allSteps().find((x) => x.step.key === chipKey(RME.value))!;
    const stepsBefore = allSteps().length;
    const lines = JSON.stringify(current().plan);
    const [planned, toPlan] = counts();

    expect(linkStepsNow(targetOf(b), [{ stageId: step.stage.id, text: step.step.text }])).toBe(1);
    expect(counts()).toEqual([planned + 1, toPlan - 1]);
    expect(allSteps()).toHaveLength(stepsBefore);
    expect(JSON.stringify(current().plan)).toBe(lines);
    // the problem keeps a link that names the same plan line; the step is for both problems
    expect(itemsOf(current().problemPlans, b.key)[0]).toMatchObject({ row: RME.row, value: RME.value, step: step.step.text, link: true });
    expect(current().journey!.for![markKey(step.stage.id, step.step.text)]!.sort()).toEqual([a.key, b.key].sort());
    expect(rowOf(OVERJET).otherPlans?.[0]).toMatchObject({ value: RME.value, stage: step.stage.title });
    const links = stepProblems(current(), deriveJourney(current(), sp()), cover().rows);
    expect(links.get(markKey(step.stage.id, step.step.text))?.keys.sort()).toEqual([a.key, b.key].sort());
    // one undo takes it all back
    useEditor.getState().undo();
    expect(counts()).toEqual([planned, toPlan]);
    expect(current().journey!.for![markKey(step.stage.id, step.step.text)]).toEqual([a.key]);
  });

  it('a step the dentist typed by hand is linked under its own words', () => {
    records();
    useEditor.getState().update((d) => void (d.steps = { ...d.steps, '0': [{ text: 'Bolton correction', hl: false }] }));
    const step = allSteps().find((x) => x.step.text === 'Bolton correction')!;
    const a = rowOf(SIZE);
    linkStepsNow(targetOf(a), [{ stageId: step.stage.id, text: step.step.text }]);
    expect(itemsOf(current().problemPlans, a.key)[0]).toMatchObject({ value: 'Bolton correction', step: 'Bolton correction', link: true });
    expect(rowOf(SIZE).otherPlans?.[0]).toMatchObject({ value: 'Bolton correction' });
    expect(current().journey!.for![markKey(step.stage.id, 'Bolton correction')]).toEqual([a.key]);
  });

  it('the link comes off again (the step stays), and a problem that chose its own treatment cannot lose it this way', () => {
    records();
    const a = rowOf(GONIAL);
    const b = rowOf(OVERJET);
    chooseOtherNow([targetOf(a)], RME);
    const step = allSteps().find((x) => x.step.key === chipKey(RME.value))!;
    const ref = { stageId: step.stage.id, text: step.step.text };
    linkStepsNow(targetOf(b), [ref]);
    expect(unlinkStepNow(targetOf(a), ref)).toBe(false); // a's own treatment
    expect(unlinkStepNow(targetOf(b), ref)).toBe(true);
    expect(itemsOf(current().problemPlans, b.key)).toEqual([]);
    expect(current().journey!.for![markKey(step.stage.id, step.step.text)]).toEqual([a.key]);
    expect(allSteps().some((x) => x.step.key === step.step.key)).toBe(true);
    expect(unlinkStepNow(targetOf(b), ref)).toBe(false);
  });

  it('removing a link as a treatment never offers to take the plan line or the step out', () => {
    records();
    const a = rowOf(GONIAL);
    const b = rowOf(OVERJET);
    chooseOtherNow([targetOf(a)], RME);
    const step = allSteps().find((x) => x.step.key === chipKey(RME.value))!;
    linkStepsNow(targetOf(b), [{ stageId: step.stage.id, text: step.step.text }]);
    // the problem which made the treatment lets it go: the link of the other problem keeps the plan line and the step
    const orphan = removeOtherNow([targetOf(a)], RME);
    expect(orphan).toBeNull();
    // the link goes through the same door and leaves everything else alone
    const stepsBefore = allSteps().length;
    expect(removeOtherNow([targetOf(rowOf(OVERJET))], RME)).toBeNull();
    expect(itemsOf(current().problemPlans, b.key)).toEqual([]);
    expect(allSteps()).toHaveLength(stepsBefore);
    expect(current().journey?.for?.[markKey(step.stage.id, step.step.text)] ?? []).not.toContain(b.key);
  });
});
