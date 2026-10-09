import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { carryRename, cycleMark, deriveJourney, setStepPhotos, stepPhotosOf, writeJourney } from './journey';
import { canSplit, joinChoices, joinSteps, remakeSteps, splitStep, type StepRef } from './planGroups';
import { planTreatments } from './planTreatments';
import { WAY_BY_ROOT, offeredWay, smartWay } from './stepWay';

const tree = BUILTIN_TREE;
const sp = getSpecialty('prostho');
const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });
const withItems = (items: Array<[string, string[]]>, base: ToothPlanData = empty()): ToothPlanData => items.reduce((p, [item, teeth]) => applyPlanItem(p, teeth, item, true, tree), base);
const opts = { lang: 'en' as const, system: 'FDI' as const };
const ctx = { lang: 'en' as const, system: 'FDI' as const, specialtyId: 'prostho', tree, dentition: 'permanent' as const, auto: { lang: 'en' as const } };
const ROW = 'Prosthesis type';

const c = (): CaseRecord => useEditor.getState().c!;
const plan = () => parseToothPlan(c().widgets.teethPlan, tree);
const lines = (x: CaseRecord = c(), label = ROW) => x.plan.find((r) => r.label === label)?.values ?? [];
const stepsOf = (x: CaseRecord) => deriveJourney(x, sp).stages.flatMap((s) => s.steps.map((st) => [st.text, st.status] as const));
const refOf = (x: CaseRecord, text: string): StepRef => {
  const stage = deriveJourney(x, sp).stages.find((s) => s.steps.some((st) => st.text === text))!;
  return { stageId: stage.id, text };
};
const reasonOf = (x: CaseRecord, text: string, label = ROW) => x.justify[justifyKey(label, text)];
const choose = (p: ToothPlanData) => commitPlanChart(p, ctx);

beforeAll(async () => {
  await openUserDb('plan-groups-test');
});
afterAll(() => deleteUserDb('plan-groups-test'));
afterEach(async () => {
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

function start(over: (c: CaseRecord) => void = () => undefined) {
  const base = blankCase(sp);
  over(base);
  useEditor.setState({ c: base, photos: [], past: [], future: [], save: 'saved' });
}
/** Crown on three teeth as ONE step and ONE line (the dentist chose "one step for all"). */
function crownJoined(): CaseRecord {
  start();
  choose(withItems([['crown', ['14', '15', '16']]]));
  let x = c();
  x = joinSteps(x, sp, tree, refOf(x, 'Crown: 16'), refOf(x, 'Crown: 15'), opts);
  x = joinSteps(x, sp, tree, refOf(x, 'Crown: 16, 15'), refOf(x, 'Crown: 14'), opts);
  useEditor.setState({ c: x });
  return x;
}

describe('what is offered first: one step for all, or one per tooth', () => {
  it('single-tooth work is offered per tooth, area work for all', () => {
    for (const root of ['restoration', 'rct', 'retreatment', 'postCore', 'crown', 'onlay', 'veneer', 'extraction', 'implant', 'pulpotomy', 'ssc', 'sealant']) expect(smartWay(root)).toBe('each');
    for (const root of ['scaling', 'whitening', 'perioSurgery', 'orthoMove', 'observe', 'bridgeAbutment', 'bridgePontic', 'denture', 'spaceMaintainer', 'splint', 'occlusalAdjust', 'other']) expect(smartWay(root)).toBe('all');
  });

  it('follows the root (a branch is like its root), and an item the table does not know (his own) is area work', () => {
    expect(smartWay('crown.zirconia')).toBe('each');
    expect(smartWay('rct.retreat')).toBe('each');
    expect(smartWay('myOwnThing.x1')).toBe('all');
    expect(WAY_BY_ROOT.nothing).toBeUndefined();
  });

  it('his last choice for a kind of treatment is offered first', () => {
    expect(offeredWay('crown.zirconia', {})).toBe('each');
    expect(offeredWay('crown.zirconia', { crown: 'all' })).toBe('all');
    expect(offeredWay('scaling', { crown: 'all' })).toBe('all');
    expect(offeredWay('scaling', { scaling: 'each' })).toBe('each');
  });
});

describe('teeth chosen together become steps the way the dentist chose', () => {
  it('per tooth: one step and one line per tooth, in the same stage, each with its own reason', () => {
    start();
    choose(withItems([['crown', ['14', '15', '16']]]));
    const stages = deriveJourney(c(), sp).stages.filter((s) => s.steps.length);
    expect(stages).toHaveLength(1);
    expect(stages[0]!.steps.map((s) => s.text)).toEqual(['Crown: 16', 'Crown: 15', 'Crown: 14']);
    expect(lines().sort()).toEqual(['Crown: 14', 'Crown: 15', 'Crown: 16']);
    const [t] = planTreatments(c(), sp, tree, opts);
    expect(t!.groups.map((g) => g.label)).toEqual(['Crown: 16', 'Crown: 15', 'Crown: 14']);
    expect(t!.groups.every((g) => g.steps.length === 1 && g.line)).toBe(true);
    useEditor.getState().update((d) => {
      d.justify[justifyKey(ROW, 'Crown: 14')] = 'Open margin';
    });
    const [after] = planTreatments(c(), sp, tree, opts);
    expect(after!.groups.map((g) => g.reasons)).toEqual([[], [], ['Open margin']]); // only the line of tooth 14 has this reason
  });

  it('for all (area work): one step and one line, named by the group when the teeth are one', () => {
    start();
    choose(withItems([['whitening', ['11', '12', '13', '21', '22', '23']]]));
    expect(stepsOf(c())).toEqual([['Whitening: 13, 12, 11, 21, 22, 23', 'planned']]);
    expect(lines(c(), 'Whitening')).toEqual(['Whitening: 13, 12, 11, 21, 22, 23']);
  });
});

describe('split, by the dentist only', () => {
  it('per tooth: the first tooth keeps the step (and its photos), each other tooth is a new step right after it, in the same stage, with the line and the reason of each', () => {
    const x = crownJoined();
    expect(stepsOf(x)).toEqual([['Crown: 16, 15, 14', 'planned']]);
    expect(lines(x)).toEqual(['Crown: 16, 15, 14']);
    const ref = refOf(x, 'Crown: 16, 15, 14');
    let y = structuredClone(x);
    y.justify[justifyKey(ROW, 'Crown: 16, 15, 14')] = 'Open margin';
    y.journey = setStepPhotos(y.journey, ref.stageId, ref.text, [{ id: 'photoA', role: 'before' }]);
    expect(canSplit(y, sp, tree, ref)).toBe(true);
    const out = splitStep(y, sp, tree, ref, 'each', opts);
    expect(stepsOf(out)).toEqual([['Crown: 16', 'planned'], ['Crown: 15', 'planned'], ['Crown: 14', 'planned']]);
    expect(lines(out).sort()).toEqual(['Crown: 14', 'Crown: 15', 'Crown: 16']);
    // the reason is copied to each new line
    for (const t of ['Crown: 14', 'Crown: 15', 'Crown: 16']) expect(reasonOf(out, t)).toBe('Open margin');
    expect(reasonOf(out, 'Crown: 16, 15, 14')).toBeUndefined();
    // the photos stay with the first part
    const stage = deriveJourney(out, sp).stages.find((s) => s.steps.length)!;
    expect(stepPhotosOf(out.journey, `${stage.id}|crown: 16`).map((p) => p.id)).toEqual(['photoA']);
    expect(stage.steps.find((s) => s.text === 'Crown: 15')!.photos).toEqual([]);
    expect(stage.steps.map((s) => s.teeth)).toEqual([['16'], ['15'], ['14']]);
    // the chart remembers a record and a line per group
    expect(Object.keys(parseToothPlan(out.widgets.teethPlan, tree)._steps ?? {}).sort()).toEqual(['crown@14', 'crown@15', 'crown@16']);
    expect(Object.keys(parseToothPlan(out.widgets.teethPlan, tree)._applied ?? {}).sort()).toEqual(['crown@14', 'crown@15', 'crown@16']);
    // the input is never changed
    expect(stepsOf(x)).toEqual([['Crown: 16, 15, 14', 'planned']]);
  });

  it('split off: the chosen teeth become ONE new step after this one, the others stay', () => {
    const x = crownJoined();
    const out = splitStep(x, sp, tree, refOf(x, 'Crown: 16, 15, 14'), { off: ['14', '15'] }, opts);
    expect(stepsOf(out)).toEqual([['Crown: 16', 'planned'], ['Crown: 15, 14', 'planned']]);
    expect(lines(out).sort()).toEqual(['Crown: 15, 14', 'Crown: 16']);
    // all teeth off, or none: nothing to split
    expect(splitStep(x, sp, tree, refOf(x, 'Crown: 16, 15, 14'), { off: ['14', '15', '16'] }, opts)).toBe(x);
    expect(splitStep(x, sp, tree, refOf(x, 'Crown: 16, 15, 14'), { off: [] }, opts)).toBe(x);
  });

  it('a step the dentist reworded keeps his words for the first part; the others are worded by the plan', () => {
    let x = crownJoined();
    const ref = refOf(x, 'Crown: 16, 15, 14');
    x = { ...x, steps: Object.fromEntries(Object.entries(x.steps).map(([k, v]) => [k, v.map((t) => (t.text === ref.text ? { ...t, text: 'Zirconia crowns, back teeth' } : t))])) };
    x.journey = carryRename(x.journey, ref.stageId, ref.text, 'Zirconia crowns, back teeth');
    const rec = parseToothPlan(x.widgets.teethPlan, tree);
    x.widgets = { teethPlan: { ...rec, _steps: Object.fromEntries(Object.entries(rec._steps!).map(([k, v]) => [k, { ...v, text: 'Zirconia crowns, back teeth' }])) } };
    const out = splitStep(x, sp, tree, { stageId: ref.stageId, text: 'Zirconia crowns, back teeth' }, 'each', opts);
    expect(stepsOf(out).map((s) => s[0])).toEqual(['Zirconia crowns, back teeth', 'Crown: 15', 'Crown: 14']);
  });

  it('a ticked or skipped step cannot be split, nor a step of one tooth, nor one the plan did not make', () => {
    const x = crownJoined();
    const ref = refOf(x, 'Crown: 16, 15, 14');
    const ticked = structuredClone(x);
    writeJourney(ticked, cycleMark(ticked.journey, ref.stageId, ref.text, 1));
    expect(canSplit(ticked, sp, tree, ref)).toBe(false);
    expect(splitStep(ticked, sp, tree, ref, 'each', opts)).toBe(ticked);
    const one = splitStep(x, sp, tree, ref, { off: ['14'] }, opts);
    expect(canSplit(one, sp, tree, refOf(one, 'Crown: 16, 15'))).toBe(true);
    expect(canSplit(one, sp, tree, refOf(one, 'Crown: 14'))).toBe(false);
    const own = structuredClone(x);
    own.steps = { ...own.steps, [ref.stageId.slice(2)]: [{ text: 'My own step', hl: false }] };
    expect(canSplit(own, sp, tree, { stageId: ref.stageId, text: 'My own step' })).toBe(false);
  });

  it('a name already taken gets a counter, so a split never joins an existing step', () => {
    const x = crownJoined();
    const ref = refOf(x, 'Crown: 16, 15, 14');
    // an open step with the name of a part already stands in the stage
    const tagged = structuredClone(x);
    tagged.steps = { ...tagged.steps, [ref.stageId.slice(2)]: [...tagged.steps[ref.stageId.slice(2)]!, { text: 'Crown: 14', hl: false }] };
    const out = splitStep(tagged, sp, tree, ref, 'each', opts);
    expect(stepsOf(out).map((s) => s[0]).sort()).toEqual(['Crown: 14', 'Crown: 14 (2)', 'Crown: 15', 'Crown: 16']);
  });
});

describe('join, by the dentist only', () => {
  function threeSteps(): CaseRecord {
    start();
    choose(withItems([['crown', ['14', '15', '16']]]));
    return c();
  }

  it('offers the other OPEN steps of the same treatment, and nothing else', () => {
    let x = threeSteps();
    const ref = refOf(x, 'Crown: 16');
    expect(joinChoices(x, sp, tree, ref).map((j) => j.text)).toEqual(['Crown: 15', 'Crown: 14']);
    const ticked = structuredClone(x);
    writeJourney(ticked, cycleMark(ticked.journey, refOf(x, 'Crown: 15').stageId, 'Crown: 15', 1));
    expect(joinChoices(ticked, sp, tree, ref).map((j) => j.text)).toEqual(['Crown: 14']); // a ticked step is history
    x = structuredClone(x);
    choose(withItems([['rct', ['16']]], plan()));
    expect(joinChoices(c(), sp, tree, refOf(c(), 'Crown: 16')).map((j) => j.text)).toEqual(['Crown: 15', 'Crown: 14']); // another treatment is not offered
  });

  it('joins the teeth into one step (named by the plan), the photos of both, one line, both reasons kept', () => {
    const x = structuredClone(threeSteps());
    x.justify[justifyKey(ROW, 'Crown: 16')] = 'Open margin';
    x.justify[justifyKey(ROW, 'Crown: 15')] = 'Fracture; Open margin';
    const a = refOf(x, 'Crown: 16');
    const b = refOf(x, 'Crown: 15');
    x.journey = setStepPhotos(x.journey, a.stageId, a.text, [{ id: 'pA', role: 'before' }]);
    x.journey = setStepPhotos(x.journey, b.stageId, b.text, [{ id: 'pB', role: 'after' }]);
    const out = joinSteps(x, sp, tree, a, b, opts);
    expect(stepsOf(out)).toEqual([['Crown: 16, 15', 'planned'], ['Crown: 14', 'planned']]);
    expect(lines(out).sort()).toEqual(['Crown: 14', 'Crown: 16, 15']);
    expect(reasonOf(out, 'Crown: 16, 15')).toBe('Open margin; Fracture');
    expect(reasonOf(out, 'Crown: 16')).toBeUndefined();
    expect(reasonOf(out, 'Crown: 15')).toBeUndefined();
    const stage = deriveJourney(out, sp).stages.find((s) => s.steps.length)!;
    expect(stage.steps[0]!.photos.map((p) => [p.id, p.role])).toEqual([['pA', 'before'], ['pB', 'after']]);
    expect(stage.steps[0]!.teeth).toEqual(['16', '15']);
    expect(Object.keys(parseToothPlan(out.widgets.teethPlan, tree)._steps ?? {}).sort()).toEqual(['crown@14', 'crown@16,15']);
    expect(Object.keys(parseToothPlan(out.widgets.teethPlan, tree)._applied ?? {}).sort()).toEqual(['crown@14', 'crown@16,15']);
  });

  it('refuses a ticked or skipped step, another treatment, and itself', () => {
    const x = threeSteps();
    const a = refOf(x, 'Crown: 16');
    const ticked = structuredClone(x);
    writeJourney(ticked, cycleMark(ticked.journey, a.stageId, 'Crown: 15', 1));
    expect(joinSteps(ticked, sp, tree, a, refOf(x, 'Crown: 15'), opts)).toBe(ticked);
    expect(joinSteps(ticked, sp, tree, refOf(x, 'Crown: 15'), a, opts)).toBe(ticked);
    expect(joinSteps(x, sp, tree, a, a, opts)).toBe(x);
  });

  it('nothing joins by itself: a tooth planned later while an identically named step is ticked gets a NEW open step', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    const a = refOf(c(), 'Crown: 16');
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, a.stageId, a.text, 1)));
    choose({ ...plan(), teeth: {} }); // taken off the chart: the ticked step stays as history
    choose(withItems([['crown', ['16']]], plan()));
    expect(stepsOf(c()).filter((s) => s[1] === 'planned').length).toBe(1);
    expect(stepsOf(c()).map((s) => s[1]).sort()).toEqual(['done', 'planned']); // the ticked one is history, a new open one is made
    // and teeth chosen later never join an open step either
    choose(withItems([['crown', ['26']]], plan()));
    expect(stepsOf(c()).map((s) => s[0]).sort()).toEqual(['Crown: 16', 'Crown: 16', 'Crown: 26']);
  });
});

describe('the pop-up\'s choice re-makes only the steps its session made', () => {
  it('for all ↔ per tooth, never touching a ticked step or a step of other teeth', () => {
    start();
    choose(withItems([['crown', ['11']]])); // planned before, apart
    const old = refOf(c(), 'Crown: 11');
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, old.stageId, old.text, 1)));
    choose(withItems([['crown', ['14', '15', '16']]], plan()));
    const session = ['14', '15', '16'];
    const joined = remakeSteps(c(), sp, tree, 'crown', session, 'all', opts);
    expect(stepsOf(joined).map((s) => s[0]).sort()).toEqual(['Crown: 11', 'Crown: 16, 15, 14']);
    expect(lines(joined).sort()).toEqual(['Crown: 11', 'Crown: 16, 15, 14']);
    const back = remakeSteps(joined, sp, tree, 'crown', session, 'each', opts);
    expect(stepsOf(back).map((s) => s[0]).sort()).toEqual(['Crown: 11', 'Crown: 14', 'Crown: 15', 'Crown: 16']);
    expect(stepsOf(back).find((s) => s[0] === 'Crown: 11')![1]).toBe('done'); // history is left as it is
    expect(lines(back).sort()).toEqual(['Crown: 11', 'Crown: 14', 'Crown: 15', 'Crown: 16']);
    // already the way asked for: nothing changes
    expect(remakeSteps(back, sp, tree, 'crown', session, 'each', opts)).toBe(back);
  });

  it('is one undo when the editor runs it as one update', () => {
    start();
    choose(withItems([['crown', ['14', '15']]]));
    const depth = useEditor.getState().past.length;
    useEditor.getState().update((d) => {
      const next = remakeSteps(d, sp, tree, 'crown', ['14', '15'], 'all', opts);
      d.steps = next.steps;
      d.widgets = next.widgets;
      d.plan = next.plan;
      d.justify = next.justify;
      d.journey = next.journey;
    });
    expect(stepsOf(c())).toEqual([['Crown: 15, 14', 'planned']]);
    expect(useEditor.getState().past).toHaveLength(depth + 1);
    useEditor.getState().undo();
    expect(stepsOf(c()).map((s) => s[0])).toEqual(['Crown: 15', 'Crown: 14']);
    expect(lines(c()).sort()).toEqual(['Crown: 14', 'Crown: 15']);
  });
});

describe('older cases: a joined line stays until its treatment changes', () => {
  /** A case as the app made it before: ONE joined line and ONE step for "Root canal: 22, 47". */
  function legacy(): void {
    start((x) => {
      x.widgets = { teethPlan: { ...withItems([['rct', ['22', '47']]]), _applied: { rct: 'Root canal: 22, 47' }, _steps: { 'rct@22,47': { stage: 'p:0', text: 'Root canal: 22, 47', teeth: ['22', '47'] } } } };
      x.plan = [{ id: 'r1', label: 'Technique', values: ['Root canal: 22, 47', 'Other thing'] }];
      x.steps = { '0': [{ text: 'Root canal: 22, 47', hl: false }] };
      x.journey = { v: 1, teeth: { 'p:0|root canal: 22, 47': ['22', '47'] } };
      x.justify[justifyKey('Technique', 'Root canal: 22, 47')] = 'Pulp necrosis';
    });
  }
  const tech = () => c().plan.find((r) => r.label === 'Technique')!.values;

  it('opening and changing OTHER treatments leave it alone', () => {
    legacy();
    choose(withItems([['crown', ['16']]], plan()));
    expect(tech()).toEqual(['Root canal: 22, 47', 'Other thing']);
    expect(plan()._applied).toMatchObject({ rct: 'Root canal: 22, 47' });
    expect(c().justify[justifyKey('Technique', 'Root canal: 22, 47')]).toBe('Pulp necrosis');
  });

  it('a change of that treatment rewrites ONLY its lines: one per group, in place, with its reason on each; no duplicates', () => {
    legacy();
    choose(withItems([['rct', ['33']]], plan()));
    // the old step stays joined (nothing joins by itself, nothing splits by itself); the new tooth is its own step and line
    expect(tech()).toEqual(['Root canal: 22, 47', 'Root canal: 33', 'Other thing']);
    expect(tech().filter((v) => c().justify[justifyKey('Technique', v)] === 'Pulp necrosis')).toEqual(['Root canal: 22, 47']); // the reason stays with the teeth it was about; a new tooth has its own
    expect(Object.keys(plan()._applied ?? {}).sort()).toEqual(['rct@22,47', 'rct@33']);
  });

  it('a split by the dentist rewrites the joined line too: one line per tooth, the reason on each', () => {
    legacy();
    const out = splitStep(c(), sp, tree, refOf(c(), 'Root canal: 22, 47'), 'each', opts);
    const values = out.plan.find((r) => r.label === 'Technique')!.values;
    expect(values).toEqual(['Root canal: 22', 'Root canal: 47', 'Other thing']);
    expect(values.map((v) => out.justify[justifyKey('Technique', v)])).toEqual(['Pulp necrosis', 'Pulp necrosis', undefined]);
    expect(Object.keys(parseToothPlan(out.widgets.teethPlan, tree)._applied ?? {}).sort()).toEqual(['rct@22', 'rct@47']);
    expect(out.justify[justifyKey('Technique', 'Root canal: 22, 47')]).toBeUndefined();
  });

  it('a line he deleted before is left alone when its treatment changes', () => {
    legacy();
    useEditor.getState().update((d) => {
      d.plan[0]!.values = ['Other thing'];
    });
    choose(withItems([['rct', ['33']]], plan()));
    expect(tech()).toEqual(['Other thing']);
    expect(plan()._lineOff).toEqual(['rct']);
    expect(plan()._applied).toBeUndefined();
  });
});
