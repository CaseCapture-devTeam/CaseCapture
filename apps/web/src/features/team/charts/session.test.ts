import { describe, expect, it } from 'vitest';
import type { StageView } from '@/features/cases/journey';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyStatus, parseToothChart, setNote } from '@/features/specialties/widgets/teeth/model';
import { applyPlanItem, parseToothPlan, setPlanNote } from '@/features/specialties/widgets/teeth/planModel';
import { describeBatch } from './describe';
import { diffNotes, diffOps, ownLabels, sessionDrafts, stageForSteps, stepsFor } from './session';
import { CHART_LIMITS } from './types';

/** One pop-up session becomes one batch: the difference between the chart when the pop-up opened and when it closed. */

const tree = BUILTIN_TREE;
const empty = () => parseToothChart(undefined, tree);
const emptyPlan = () => parseToothPlan(undefined, tree);
const stage = (id: string, title: string, over: Partial<StageView> = {}): StageView => ({ id, title, kind: 'phase', state: 'upcoming', steps: [], specialty: 'endo', ...over }) as unknown as StageView;

describe('the operations of a session', () => {
  it('a set for every option the teeth hold now and did not hold before, a clear for every one they no longer hold; clears first, teeth in chart order', () => {
    let base = empty();
    base = applyStatus(base, ['36'], 'caries', true, tree);
    base = applyStatus(base, ['16'], 'missing', true, tree);
    let now = applyStatus(base, ['36'], 'caries', false, tree);
    now = applyStatus(now, ['26', '16'], 'caries.deep', true, tree);
    expect(diffOps('findings', base, now)).toEqual([
      { fdi: '36', id: 'caries', on: false },
      { fdi: '16', id: 'caries.deep', on: true },
      { fdi: '26', id: 'caries.deep', on: true },
    ]);
  });

  it('a tap that undoes an earlier tap in the same session cancels out', () => {
    const base = applyStatus(empty(), ['36'], 'missing', true, tree);
    let now = applyStatus(base, ['16'], 'caries', true, tree);
    now = applyStatus(now, ['16'], 'caries', false, tree);
    now = applyStatus(now, ['36'], 'missing', false, tree);
    now = applyStatus(now, ['36'], 'missing', true, tree);
    expect(diffOps('findings', base, now)).toEqual([]);
    expect(sessionDrafts({ side: 'findings', tree, base, final: now, lang: 'en' })).toEqual([]);
  });

  it('works the same on the plan chart (taking the colleague\'s own waiting item back is a clear)', () => {
    const base = applyPlanItem(emptyPlan(), ['16'], 'crown', true, tree);
    const now = applyPlanItem(applyPlanItem(base, ['16'], 'crown', false, tree), ['26'], 'rct', true, tree);
    expect(diffOps('plan', base, now)).toEqual([
      { fdi: '16', id: 'crown', on: false },
      { fdi: '26', id: 'rct', on: true },
    ]);
  });
});

describe('notes', () => {
  it('a note typed on a tooth that holds "other" travels with the batch; an unchanged note does not', () => {
    const base = applyStatus(empty(), ['46'], 'other', true, tree);
    const now = setNote(base, '46', 'Odd shadow');
    expect(diffNotes('findings', base, now)).toEqual([{ fdi: '46', text: 'Odd shadow' }]);
    expect(diffNotes('findings', now, now)).toEqual([]);
    const [draft] = sessionDrafts({ side: 'findings', tree, base: empty(), final: now, lang: 'en' });
    expect(draft).toMatchObject({ side: 'findings', ops: [{ fdi: '46', id: 'other', on: true }], note: [{ fdi: '46', text: 'Odd shadow' }] });
  });

  it('a note edited on a tooth the session did not otherwise touch still gets an operation to ride on (setting "other" again)', () => {
    const base = setNote(applyStatus(empty(), ['46'], 'other', true, tree), '46', 'one');
    const now = setNote(base, '46', 'two');
    const [draft] = sessionDrafts({ side: 'findings', tree, base, final: now, lang: 'en' });
    expect(draft).toMatchObject({ ops: [{ fdi: '46', id: 'other', on: true }], note: [{ fdi: '46', text: 'two' }] });
  });

  it('the plan chart\'s note works the same way', () => {
    const base = applyPlanItem(emptyPlan(), ['11'], 'other', true, tree);
    const now = setPlanNote(base, '11', 'Whitening later');
    expect(diffNotes('plan', base, now)).toEqual([{ fdi: '11', text: 'Whitening later' }]);
  });
});

describe('the names of a colleague\'s own items', () => {
  const own = {
    ...tree,
    findings: [...tree.findings, { id: 'zz9own', label: { en: 'My finding', ar: 'نتيجتي' }, short: { en: 'My finding', ar: 'نتيجتي' } }],
  } as typeof tree;

  it('a built-in option carries no names; an item outside the built-in tree carries the names every device will draw it with', () => {
    expect(ownLabels('findings', own, [{ fdi: '16', id: 'caries', on: true }])).toBeUndefined();
    const labels = ownLabels('findings', own, [{ fdi: '16', id: 'zz9own', on: true }]);
    expect(labels).toMatchObject({ zz9own: { en: 'My finding', ar: 'نتيجتي' } });
    // clearing an item needs no name
    expect(ownLabels('findings', own, [{ fdi: '16', id: 'zz9own', on: false }])).toBeUndefined();
  });

  it('is in the batch next to the operation', () => {
    const base = empty();
    const final = { ...base, teeth: { '16': { status: ['zz9own'] } } };
    const [draft] = sessionDrafts({ side: 'findings', tree: own, base, final, lang: 'en' });
    expect(draft!.labels).toMatchObject({ zz9own: { en: 'My finding' } });
  });
});

describe('the stage and the steps of a planned treatment', () => {
  const one = { stages: [stage('p:1', 'Preparation')], presetsOf: () => [] as string[] };
  const none = { stages: [] as StageView[], presetsOf: () => [] as string[] };
  const several = {
    stages: [stage('p:0', 'Assessment', { specialty: 'perio' }), stage('p:1', 'Root canal treatment'), stage('p:2', 'Restoration', { specialty: 'prostho' })],
    presetsOf: (s: StageView) => (s.id === 'p:1' ? ['Root canal', 'Pulp removal'] : s.id === 'p:2' ? ['Crown preparation', 'Crown'] : ['Scaling']),
  };

  const plan = () => applyPlanItem(applyPlanItem(emptyPlan(), ['16', '26'], 'rct', true, tree), ['36'], 'crown', true, tree);

  it('owning one stage: the batch carries that stage and one step per newly planned option, with the teeth of that option in this batch', () => {
    const [draft] = sessionDrafts({ side: 'plan', tree, base: emptyPlan(), final: plan(), lang: 'en', own: one });
    expect(draft!.stageId).toBe('p:1');
    expect(draft!.steps).toEqual([
      { optionId: 'rct', text: 'Root canal', teeth: ['16', '26'] },
      { optionId: 'crown', text: 'Crown', teeth: ['36'] },
    ]);
  });

  it('owning none: no stage and no steps (the lead places them)', () => {
    const [draft] = sessionDrafts({ side: 'plan', tree, base: emptyPlan(), final: plan(), lang: 'en', own: none });
    expect(draft).not.toHaveProperty('stageId');
    expect(draft).not.toHaveProperty('steps');
    expect(draft!.ops).toHaveLength(3);
  });

  it('owning several: matchStage among HIS stages only; the stage that wins most options', () => {
    expect(stageForSteps(several, ['rct'], tree, undefined)!.id).toBe('p:1');
    expect(stageForSteps(several, ['crown'], tree, undefined)!.id).toBe('p:2');
    expect(stageForSteps(several, ['rct', 'rct.retreat'], tree, undefined)!.id).toBe('p:1');
    const [draft] = sessionDrafts({ side: 'plan', tree, base: emptyPlan(), final: plan(), lang: 'en', own: several });
    // two root canal teeth options and one crown: the root canal stage wins nothing by count (1 vs 1), the earliest of the best is kept
    expect(['p:1', 'p:2']).toContain(draft!.stageId);
    expect(draft!.steps).toHaveLength(2);
  });

  it('a stage the colleague does not own is never picked, whatever the words say', () => {
    const only = { stages: [stage('p:0', 'Assessment', { specialty: 'perio' }), stage('p:3', 'Follow-up', { specialty: 'ortho' })], presetsOf: () => [] as string[] };
    expect(['p:0', 'p:3']).toContain(stageForSteps(only, ['rct'], tree, undefined)!.id);
  });

  it('clearing a treatment makes no step, "other" makes no step, and the findings chart never has a stage', () => {
    const base = applyPlanItem(emptyPlan(), ['16'], 'crown', true, tree);
    const cleared = applyPlanItem(base, ['16'], 'crown', false, tree);
    const [draft] = sessionDrafts({ side: 'plan', tree, base, final: cleared, lang: 'en', own: one });
    expect(draft).not.toHaveProperty('steps');
    expect(stepsFor([{ fdi: '16', id: 'other', on: true }], tree, undefined, 'en')).toEqual([]);
    const f = sessionDrafts({ side: 'findings', tree, base: empty(), final: applyStatus(empty(), ['16'], 'caries', true, tree), lang: 'en', own: one });
    expect(f[0]).not.toHaveProperty('stageId');
  });

  it('the step wording follows the case language', () => {
    const steps = stepsFor([{ fdi: '16', id: 'crown', on: true }], tree, undefined, 'ar');
    expect(steps[0]!.text).toMatch(/[؀-ۿ]/);
  });
});

describe('a session too big for one batch', () => {
  it('is cut in order into batches of at most 64 operations, each with its own notes and steps', () => {
    const teeth = Object.keys(parseToothChart(undefined, tree).teeth).length === 0 ? ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28', '31', '32', '33', '34', '35', '36', '37', '38', '41', '42', '43', '44', '45', '46', '47', '48'] : [];
    let now = emptyPlan();
    for (const id of ['crown', 'rct', 'extraction']) now = applyPlanItem(now, teeth, id, true, tree);
    const drafts = sessionDrafts({ side: 'plan', tree, base: emptyPlan(), final: now, lang: 'en', own: { stages: [stage('p:1', 'Preparation')], presetsOf: () => [] } });
    expect(drafts).toHaveLength(2);
    expect(drafts[0]!.ops).toHaveLength(CHART_LIMITS.ops);
    expect(drafts.flatMap((d) => d.ops)).toHaveLength(96);
    for (const d of drafts) expect(d.stageId).toBe('p:1');
  });
});

describe('describing a batch', () => {
  it('lists what it sets and what it clears with their teeth, and the notes', () => {
    const text = describeBatch(
      'plan',
      { ops: [{ fdi: '16', id: 'crown', on: true }, { fdi: '26', id: 'crown', on: true }, { fdi: '36', id: 'rct', on: false }], note: [{ fdi: '46', text: 'Later' }] },
      tree,
      'en',
      'FDI',
    );
    expect(text.added).toEqual([{ name: 'Crown', teeth: ['16', '26'], chips: ['16', '26'] }]);
    expect(text.removed.map((l) => l.name)).toEqual(['Root canal']);
    expect(text.notes).toEqual([{ fdi: '46', chip: '46', text: 'Later' }]);
  });
});
