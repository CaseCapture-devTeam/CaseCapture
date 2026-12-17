import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import type { CaseRecord } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';
import { deriveJourney, markKey } from '../journey';
import { itemsOf } from '../problemPlans';
import { setStageChips, stageChips } from '../editor/journeyActions';
import { carryStepRename } from '../stepRename';
import { coverageOf, type CoverageRow } from './coverage';
import { current, openCase, writeTool } from './cycle.testkit';
import { chooseOtherNow, targetOf } from './otherPlanActions';
import { chooseToothItemNow } from './toothForProblem';
import { findStep } from './otherPlan';
import { dotOrder, problemDot, stepProblems, suggestProblems } from './stepLinks';

vi.setConfig({ testTimeout: 30000 });
beforeAll(async () => {
  await openUserDb('step-links-polish-test');
  await useLearning.getState().load();
});
afterAll(() => closeUserDb());

const sp = () => getSpecialty('ortho');
const rows = () => coverageOf(current(), sp(), BUILTIN_TREE, 'en').rows;
const rowOf = (text: RegExp | string): CoverageRow => rows().find((r) => (typeof text === 'string' ? r.text === text : text.test(r.text)))!;
const BOLTON = { row: 'Special procedure', value: 'Bolton IPR' };
const RME = { row: 'Special procedure', value: 'Rapid Maxillary Expansion' };
const SIZE = /tooth-size/i;

function records() {
  openCase('ortho');
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
  writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
}
const stages = () => deriveJourney(current(), sp()).stages;
const stepNamed = (text: string) => {
  for (const stage of stages()) {
    const step = stage.steps.find((x) => x.key === chipKey(text));
    if (step) return { stage, step };
  }
  return undefined;
};
const links = () => stepProblems(current(), deriveJourney(current(), sp()), rows());
const rename = (from: string, to: string) => {
  const at = stepNamed(from)!;
  setStageChips(at.stage.id, stageChips(current(), at.stage.id).map((x) => (chipKey(x.text) === chipKey(from) ? { ...x, text: to } : x)));
};

describe('a step renamed keeps its link to the problem', () => {
  it("the owner's case: the treatment chosen for 'Lower tooth-size excess' stays linked after the step is reworded, in every store", () => {
    records();
    const a = rowOf(SIZE);
    expect(a).toBeDefined();
    expect(chooseOtherNow([targetOf(a)], BOLTON)).toBe(true);
    const was = stepNamed('Bolton IPR')!;
    expect(links().get(markKey(was.stage.id, was.step.text))?.keys).toEqual([a.key]);

    rename('Bolton IPR', 'Bolton IPR for lowers');
    // the treatment names the new words, the step's stored link moved with it
    expect(itemsOf(current().problemPlans, a.key)[0]!.step).toBe('Bolton IPR for lowers');
    const now = stepNamed('Bolton IPR for lowers')!;
    expect(current().journey!.for![markKey(now.stage.id, now.step.text)]).toEqual([a.key]);
    expect(links().get(markKey(now.stage.id, now.step.text))).toEqual({ keys: [a.key], source: 'stored' });
    // the problem still says where its treatment stands
    expect(rowOf(SIZE).otherPlans?.[0]).toMatchObject({ value: 'Bolton IPR', stage: now.stage.title });

    // one undo takes the rename and everything carried with it back together
    useEditor.getState().undo();
    expect(itemsOf(current().problemPlans, a.key)[0]!.step).toBe('Bolton IPR');
    expect(stepNamed('Bolton IPR')).toBeDefined();
  });

  it('only the problems that name the step are written again', () => {
    records();
    const a = rowOf(SIZE);
    const b = rowOf(/gonial/i);
    chooseOtherNow([targetOf(a)], BOLTON);
    chooseOtherNow([targetOf(b)], RME);
    const bAt = current().problemPlans![b.key]!.at;
    const bStep = itemsOf(current().problemPlans, b.key)[0]!.step;
    rename('Bolton IPR', 'Bolton IPR lowers');
    expect(current().problemPlans![b.key]!.at).toBe(bAt);
    expect(itemsOf(current().problemPlans, b.key)[0]!.step).toBe(bStep);
    expect(itemsOf(current().problemPlans, a.key)[0]!.step).toBe('Bolton IPR lowers');
  });

  it("the planning chart's memory of the step follows it too", () => {
    const c = {
      ...openCase('ortho'),
      widgets: { teethPlan: { formatVersion: 1, teeth: {}, _steps: { 'crown@16': { stage: 'p:0', text: 'Crown: 16', teeth: ['16'] }, 'crown@26': { stage: 'p:1', text: 'Crown: 16', teeth: ['26'] } } } },
    } as CaseRecord;
    const next = carryStepRename(c, 'p:0', 'Crown: 16', 'Crown 16 zirconia');
    const steps = (next.widgets.teethPlan as { _steps: Record<string, { text: string }> })._steps;
    expect(steps['crown@16']!.text).toBe('Crown 16 zirconia');
    expect(steps['crown@26']!.text).toBe('Crown: 16'); // another stage's step with the same words is another step
    expect(carryStepRename(c, 'p:0', 'Nothing here', 'Other')).toBe(c);
  });
});

describe('a reworded step is found again by its words', () => {
  const stagesOf = (...texts: string[]) => [{ id: 'p:0', title: 'Start', steps: texts.map((text) => ({ key: chipKey(text), text, hl: false, status: 'planned', doneAt: null, photos: [], teeth: [] })) }] as never;

  it("a step that starts with the treatment's words, or holds them as a whole phrase, is the step", () => {
    expect(findStep(stagesOf('Bolton IPR for lowers'), { step: 'Bolton IPR' })?.step.text).toBe('Bolton IPR for lowers');
    expect(findStep(stagesOf('Lower Bolton IPR'), { step: 'Bolton IPR' })?.step.text).toBe('Lower Bolton IPR');
    // not inside another word
    expect(findStep(stagesOf('Bolton IPRs'), { step: 'Bolton IPR' })).toBeUndefined();
    // the exact step wins, even when other steps hold the words too
    expect(findStep(stagesOf('Bolton IPR for lowers', 'Bolton IPR'), { step: 'Bolton IPR' })?.step.text).toBe('Bolton IPR');
  });

  it('a step that says "no / non / without" before the words is the opposite of the treatment, not its step', () => {
    expect(findStep(stagesOf('Non-extraction'), { step: 'Extraction' })).toBeUndefined();
    expect(findStep(stagesOf('No extraction needed'), { step: 'Extraction' })).toBeUndefined();
    expect(findStep(stagesOf('No need for extraction'), { step: 'Extraction' })).toBeUndefined();
    expect(findStep(stagesOf('Without extraction'), { step: 'Extraction' })).toBeUndefined();
    expect(findStep(stagesOf('لا حاجة لخلع أي سن'), { step: 'خلع' })).toBeUndefined();
    // the real step is still found, and a "non-extraction" step beside it does not make it ambiguous
    expect(findStep(stagesOf('Non-extraction', 'Extraction of 14 and 24'), { step: 'Extraction' })?.step.text).toBe('Extraction of 14 and 24');
    // a treatment that is itself the negative one is found by its own words
    expect(findStep(stagesOf('Non-extraction (monitor)'), { step: 'Non-extraction' })?.step.text).toBe('Non-extraction (monitor)');
  });

  it('two steps that fit mean no link: a guess is never a link', () => {
    expect(findStep(stagesOf('Bolton IPR for lowers', 'Bolton IPR for uppers'), { step: 'Bolton IPR' })).toBeUndefined();
  });

  it("a step another treatment names word for word is that treatment's, not this one's", () => {
    const others = [{ step: 'Bolton IPR for lowers' }];
    expect(findStep(stagesOf('Bolton IPR for lowers'), { step: 'Bolton IPR' }, others)).toBeUndefined();
  });

  it('an older case (nothing stored) reads as linked without anything being written', () => {
    records();
    const a = rowOf(SIZE);
    chooseOtherNow([targetOf(a)], BOLTON);
    // the case as an older version left it: the step reworded, the treatment still naming the old words, no stored link
    const at = stepNamed('Bolton IPR')!;
    useEditor.getState().update((d) => {
      d.steps = { ...d.steps };
      const slot = at.stage.id.slice(2);
      d.steps[slot] = (d.steps[slot] ?? []).map((x) => (chipKey(x.text) === 'bolton ipr' ? { ...x, text: 'Bolton IPR for lowers' } : x));
      delete d.journey;
    });
    const before = JSON.stringify(current());
    const now = stepNamed('Bolton IPR for lowers')!;
    expect(links().get(markKey(now.stage.id, now.step.text))).toEqual({ keys: [a.key], source: 'plan' });
    expect(JSON.stringify(current())).toBe(before);
  });
});

describe('the window "What is this step for?" puts the problems that fit first', () => {
  it('the problem whose planned treatment is the step comes first, then the ones that share words', () => {
    records();
    const a = rowOf(SIZE);
    chooseOtherNow([targetOf(a)], BOLTON);
    const list = suggestProblems({ text: 'Bolton IPR for lowers' }, rows());
    expect(list[0]).toBe(a.key);
    expect(new Set(list).size).toBe(list.length);
    expect(suggestProblems({ text: 'Zzzz qqqq' }, rows())).toEqual([]);
  });

  it("a step's words that match a problem's own words suggest it", () => {
    records();
    const list = suggestProblems({ text: 'Overjet reduction' }, rows());
    expect(rows().find((r) => r.key === list[0])?.text.toLowerCase()).toContain('overjet');
  });
});

describe('the coloured dots', () => {
  it('only a problem with a treatment or a linked step has a colour, the colours follow the list and never repeat in a normal case', () => {
    records();
    const all = rows().filter((r) => r.kind === 'problem');
    expect(all.length).toBeGreaterThan(2);
    // nothing planned: nobody wears a colour
    expect(dotOrder(rows()).size).toBe(0);
    const a = rowOf(SIZE);
    const b = rowOf(/gonial/i);
    chooseOtherNow([targetOf(b)], RME);
    chooseOtherNow([targetOf(a)], BOLTON);
    const order = dotOrder(rows(), links());
    const listed = rows().filter((r) => r.kind === 'problem' && order.has(r.key)).map((r) => r.key);
    expect(listed.sort()).toEqual([a.key, b.key].sort());
    // in the problem list's order, from the first colour
    expect([problemDot(a.key, order), problemDot(b.key, order)].sort()).toEqual([1, 2]);
    const firstInList = rows().find((r) => r.key === a.key || r.key === b.key)!.key;
    expect(problemDot(firstInList, order)).toBe(1);
    // a problem without a treatment has none (the screens draw a hollow ring)
    const idle = all.find((r) => r.key !== a.key && r.key !== b.key)!;
    expect(problemDot(idle.key, order)).toBeNull();
  });

  it('a step said to be for a problem gives the problem its colour', () => {
    records();
    const idle = rows().find((r) => r.kind === 'problem')!;
    useEditor.getState().update((d) => void (d.steps = { ...d.steps, '0': [{ text: 'Hand-typed step', hl: false }] }));
    const stage = stages().find((s) => s.steps.length)!;
    const step = stage.steps[0]!;
    useEditor.getState().update((d) => void (d.journey = { v: 1, for: { [markKey(stage.id, step.text)]: [idle.key] } }));
    const order = dotOrder(rows(), links());
    expect(problemDot(idle.key, order)).toBe(1);
  });
});

describe('every way of choosing a treatment says what the step is for, straight away', () => {
  it("a treatment whose step already exists (typed by hand, open) is that step: no second step is made, and it is for the problem", () => {
    records();
    useEditor.getState().update((d) => void (d.steps = { ...d.steps, '0': [{ text: 'Rapid Maxillary Expansion', hl: false }] }));
    const before = deriveJourney(current(), sp()).stages.flatMap((s) => s.steps).length;
    const a = rowOf(/gonial/i);
    expect(chooseOtherNow([targetOf(a)], RME)).toBe(true);
    expect(deriveJourney(current(), sp()).stages.flatMap((s) => s.steps)).toHaveLength(before);
    const at = stepNamed('Rapid Maxillary Expansion')!;
    expect(current().journey!.for![markKey(at.stage.id, at.step.text)]).toEqual([a.key]);
    expect(links().get(markKey(at.stage.id, at.step.text))).toEqual({ keys: [a.key], source: 'stored' });
  });

  it('a tooth treatment chosen from the problem\'s pop-up says it too, and survives the step being renamed', () => {
    openCase('prostho');
    useEditor.getState().update((d) => void (d.problem = { ...d.problem, '0': [{ text: 'Generalised calculus', hl: false }] }));
    const row = coverageOf(current(), getSpecialty('prostho'), BUILTIN_TREE, 'en').rows.find((r) => r.text === 'Generalised calculus')!;
    expect(row).toBeDefined();
    expect(chooseToothItemNow([targetOf(row)], 'crown', ['16'], { system: 'FDI', dentition: 'permanent', lang: 'en' })).toBe(true);
    const view = () => deriveJourney(current(), getSpecialty('prostho'));
    const made = view().stages.flatMap((s) => s.steps.map((step) => ({ stage: s, step }))).find((x) => x.step.teeth.includes('16'))!;
    expect(made).toBeDefined();
    const key = markKey(made.stage.id, made.step.text);
    const rowsNow = () => coverageOf(current(), getSpecialty('prostho'), BUILTIN_TREE, 'en').rows;
    expect(current().journey!.for![key]).toEqual([row.key]);
    // reworded: the problem still names it
    const tags = current().steps[made.stage.id.slice(2)] ?? [];
    setStageChips(made.stage.id, tags.map((x) => (chipKey(x.text) === made.step.key ? { ...x, text: 'Zirconia crown on 16' } : x)));
    const renamed = view().stages.flatMap((s) => s.steps.map((step) => ({ stage: s, step }))).find((x) => x.step.text === 'Zirconia crown on 16')!;
    expect(itemsOf(current().problemPlans, row.key)[0]!.step).toBe('Zirconia crown on 16');
    expect(stepProblems(current(), view(), rowsNow()).get(markKey(renamed.stage.id, renamed.step.text))?.keys).toEqual([row.key]);
    // the chart's own memory of the step follows too
    const records = (current().widgets.teethPlan as { _steps?: Record<string, { text: string }> })._steps ?? {};
    expect(Object.values(records).map((r) => r.text)).toContain('Zirconia crown on 16');
  });
});
