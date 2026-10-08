// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { PLAN_ITEM_IDS, applyPlanItem, parseToothPlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { addStage, cycleMark, deriveJourney, journeyForCopy, markKey, restoreStage, removeStage, setAddedSteps, setStepPhotos, setStepTeeth, stepTeethOf, writeJourney } from './journey';
import {
  ROOT_PHASE,
  ROOT_SPECIALTIES,
  applyPlanStep,
  dismissPlanStep,
  matchStage,
  planStepItems,
  planStepSuggestions,
  removePlanStep,
  restorePlanStep,
  suggestedStage,
  syncPlanSteps,
  writePlanStepCase,
} from './planSteps';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';

const sp = BUILT_IN_SPECIALTIES.ortho!; // three phases: Initial, In progress, Finishing
const tree = BUILTIN_TREE;
const tag = (text: string) => ({ text, hl: false });
const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });
const col = (label: string) => ({ label, presets: [] as string[] });
const spOf = (n: number) => ({ steps: Array.from({ length: n }, (_, i) => col(`Phase ${i + 1}`)) });

function plan(items: Array<[string, string[]]>, extra: Record<string, unknown> = {}): ToothPlanData {
  let p = empty();
  for (const [item, teeth] of items) p = applyPlanItem(p, teeth, item, true, tree);
  return { ...p, ...extra } as ToothPlanData;
}
function caseOf(p: ToothPlanData | undefined, over: Partial<CaseRecord> = {}): CaseRecord {
  return { specialty: 'ortho', steps: {}, widgets: p ? { teethPlan: p } : {}, ...over } as CaseRecord;
}
const planOf = (c: CaseRecord) => parseToothPlan(c.widgets?.teethPlan, tree);
const sug = (c: CaseRecord, s = sp, lang: 'en' | 'ar' = 'en') => planStepSuggestions(c, s, tree, lang);
const stageSteps = (c: CaseRecord, id: string, s: { steps: unknown[] } = sp) => deriveJourney(c, s as typeof sp).stages.find((x) => x.id === id)!.steps;

describe('planStepSuggestions: one per planned option', () => {
  it('gives nothing without a plan chart, or with an empty one', () => {
    expect(sug(caseOf(undefined))).toEqual([]);
    expect(sug(caseOf(empty()))).toEqual([]);
  });

  it('lists the options in the chart order, with their name path, their teeth and a stage', () => {
    const c = caseOf(plan([['crown.zirconia', ['26', '16']], ['extraction', ['28', '18']], ['rct', ['36']]]));
    const list = sug(c);
    expect(list.map((x) => x.optionId)).toEqual(['extraction', 'rct', 'crown.zirconia']);
    expect(list.map((x) => x.text)).toEqual(['Extraction', 'Root canal', 'Crown · zirconia']);
    expect(list.map((x) => x.teeth)).toEqual([['18', '28'], ['36'], ['16', '26']]);
    expect(list.map((x) => x.teethText)).toEqual(['18, 28', '36', '16, 26']);
    expect(list.map((x) => x.id)).toEqual(['extraction@18,28', 'rct@36', 'crown.zirconia@16,26']);
    expect(list.map((x) => [x.stageId, x.stageTitle])).toEqual([['p:0', 'Initial'], ['p:0', 'Initial'], ['p:2', 'Finishing']]);
  });

  it('words the text in the language asked for', () => {
    const c = caseOf(plan([['crown.zirconia', ['16']]]));
    expect(sug(c, sp, 'ar')[0]!.text).toBe('تاج · زركون');
  });

  it('numbers the teeth the way the case does: FDI, Universal, Palmer', () => {
    const p = plan([['extraction', ['18', '28', '38', '48']]]);
    const withSystem = (system: string) => caseOf(p, { widgets: { teethPlan: p, teeth: { formatVersion: 1, system, dentition: 'permanent', teeth: {} } } });
    expect(sug(withSystem('FDI'))[0]!.teethText).toBe('18, 28, 48, 38');
    expect(sug(withSystem('Universal'))[0]!.teethText).toBe('1, 16, 32, 17');
    expect(sug(withSystem('Palmer'))[0]!.teethText).toBe('UR8, UL8, LR8, LL8');
    // no tooth chart: the system the caller knows, else FDI
    expect(planStepSuggestions(caseOf(p), sp, tree, 'en', { system: 'Universal' })[0]!.teethText).toBe('1, 16, 32, 17');
  });

  it('never offers "Other"', () => {
    const c = caseOf(plan([['other', ['11']], ['crown', ['16']]]));
    expect(sug(c).map((x) => x.optionId)).toEqual(['crown']);
  });

  it("files an option of the dentist's own (the table does not know it) under the stage in progress", () => {
    const own = { formatVersion: 1, teeth: { 16: { plan: ['custom1'] } }, labels: { custom1: { en: 'Night guard', ar: 'واقي ليلي' } } };
    const c = caseOf(own as unknown as ToothPlanData, { steps: { '0': [tag('Scaling')], '1': [tag('Bonding')] }, journey: cycleMark(undefined, 'p:0', 'Scaling', 1) });
    const list = sug(c);
    expect(list.map((x) => x.optionId)).toEqual(['custom1']);
    expect(list[0]!.stageId).toBe('p:1');
  });
});

describe('the phase table', () => {
  const buckets = (id: 0 | 1 | 2) => Object.entries(ROOT_PHASE).filter(([, b]) => b === id).map(([k]) => k);
  it('says early, middle or final for every built-in root but "other"', () => {
    expect(Object.keys(ROOT_PHASE).sort()).toEqual(PLAN_ITEM_IDS.filter((i) => i !== 'other').sort());
    expect(buckets(0)).toEqual(['scaling', 'extraction', 'rct', 'retreatment', 'pulpotomy', 'observe', 'splint', 'exposure', 'lesionSurgery', 'replant', 'fluoride']);
    expect(buckets(1)).toEqual(['restoration', 'postCore', 'implant', 'perioSurgery', 'orthoMove', 'spaceMaintainer', 'sealant', 'ssc', 'rootResection']);
    expect(buckets(2)).toEqual(['crown', 'onlay', 'veneer', 'bridgeAbutment', 'bridgePontic', 'whitening', 'occlusalAdjust', 'denture', 'recontour']);
  });

  const all = plan([['extraction', ['18']], ['restoration', ['36']], ['crown', ['16']]]);
  const where = (c: CaseRecord, s: { steps: unknown[] }) => planStepSuggestions(c, s as typeof sp, tree, 'en').map((x) => x.stageId);
  it('puts them on the first, middle and last of three phases', () => {
    expect(where(caseOf(all), spOf(3))).toEqual(['p:0', 'p:1', 'p:2']);
  });
  it('lays them over six phases at the 1st, 3rd and 5th', () => {
    expect(where(caseOf(all), spOf(6))).toEqual(['p:0', 'p:2', 'p:4']);
  });
  it('clamps to the last phase when there are two or one', () => {
    expect(where(caseOf(all), spOf(2))).toEqual(['p:0', 'p:1', 'p:1']);
    expect(where(caseOf(all), spOf(1))).toEqual(['p:0', 'p:0', 'p:0']);
  });
  it('skips a done stage forward to the next one that is not done', () => {
    const c = caseOf(all, { steps: { '0': [tag('Scale')], '1': [tag('Fill')] } });
    const withDone = { ...c, journey: cycleMark(undefined, 'p:0', 'Scale', 1) };
    expect(where(withDone, sp)).toEqual(['p:1', 'p:1', 'p:2']);
  });
  it('falls back to the stage in progress, then the first not done, then the last, when every later stage is done', () => {
    const steps = { '0': [tag('A')], '1': [tag('B')], '2': [tag('C')] };
    let j: CaseJourney | undefined;
    for (const [stage, text] of [['p:1', 'B'], ['p:2', 'C']] as const) j = cycleMark(j, stage, text, 1);
    const c = caseOf(plan([['crown', ['16']]]), { steps, journey: j });
    expect(where(c, sp)).toEqual(['p:0']); // Initial is the one still open
    j = cycleMark(j, 'p:0', 'A', 1);
    expect(where(caseOf(plan([['crown', ['16']]]), { steps, journey: j }), sp)).toEqual(['p:2']);
  });
  it('sends an option the table does not know to the stage in progress', () => {
    const view = deriveJourney(caseOf(undefined, { steps: { '0': [tag('A')], '1': [tag('B')] }, journey: cycleMark(undefined, 'p:0', 'A', 1) }), sp);
    expect(suggestedStage(view.stages, 'custom1')!.id).toBe('p:1');
    expect(suggestedStage(view.stages, 'extraction')!.id).toBe('p:1'); // early, but Initial is done
  });
  it('never offers a phase the dentist removed', () => {
    const c = caseOf(plan([['extraction', ['18']], ['crown', ['16']]]), { journey: removeStage(undefined, 'p:0') });
    expect(planStepSuggestions(c, sp, tree, 'en').map((x) => x.stageId)).toEqual(['p:1', 'p:2']);
    const back = { ...c, journey: restoreStage(c.journey, 'p:0') };
    expect(planStepSuggestions(back, sp, tree, 'en').map((x) => x.stageId)).toEqual(['p:0', 'p:2']);
  });
  it('uses added stages only when no phase is left', () => {
    let j: CaseJourney = addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' });
    const c = caseOf(plan([['whitening', ['16']]]), { journey: j });
    expect(planStepSuggestions(c, sp, tree, 'en').map((x) => x.stageId)).toEqual(['p:2']);
    const noPhases = { steps: [] as never[] };
    expect(planStepSuggestions(c, noPhases as unknown as typeof sp, tree, 'en').map((x) => x.stageId)).toEqual(['x:a1']);
    j = removeStage(undefined, 'x:a1');
    expect(planStepSuggestions({ ...c, journey: j }, noPhases as unknown as typeof sp, tree, 'en')).toEqual([]); // no stage at all: nowhere to put it
  });
});

describe('which stage: smart match', () => {
  const spec = (id: string) => BUILT_IN_SPECIALTIES[id]!;
  const caseIn = (specialty: string, items: Array<[string, string[]]>, over: Partial<CaseRecord> = {}) => caseOf(plan(items), { specialty, ...over });
  const stageOf = (c: CaseRecord, optionId: string, lang: 'en' | 'ar' = 'en', s: { steps: unknown[] } = spec(c.specialty)) => {
    const x = planStepSuggestions(c, s as typeof sp, tree, lang).find((i) => i.optionId === optionId)!;
    return [x.stageId, x.sure] as const;
  };

  it('has a specialty list for every built-in root but "other"', () => {
    expect(Object.keys(ROOT_SPECIALTIES).sort()).toEqual(PLAN_ITEM_IDS.filter((i) => i !== 'other').sort());
    expect(ROOT_SPECIALTIES.rct).toEqual(['endo']);
    expect(ROOT_SPECIALTIES.pulpotomy).toEqual(['pedo', 'endo']);
    expect(ROOT_SPECIALTIES.observe).toEqual([]);
    expect(ROOT_SPECIALTIES.rootResection).toEqual(['endo', 'perio']);
    expect(ROOT_SPECIALTIES.occlusalAdjust).toEqual(['prostho', 'fullrehab', 'tmd']);
    expect(ROOT_SPECIALTIES.fluoride).toEqual(['pedo', 'resto']);
    expect(ROOT_SPECIALTIES.recontour).toEqual(['cosmetic']);
  });

  it('sends a root canal to the Endo stage added to a cosmetic case, and scaling to the added Perio stage', () => {
    let j: CaseJourney = addStage(undefined, spec('endo'), { newId: () => 'e1' });
    j = addStage(j, spec('perio'), { newId: () => 'p1' });
    const c = caseIn('cosmetic', [['rct', ['36']], ['scaling', ['11']]], { journey: j });
    expect(stageOf(c, 'rct')).toEqual(['x:e1', true]);
    expect(stageOf(c, 'scaling')).toEqual(['x:p1', true]);
    // a sealant has no stage of its own here and no word matches: a guess by position
    expect(stageOf(caseIn('cosmetic', [['sealant', ['16']]], { journey: j }), 'sealant')).toEqual(['p:1', false]);
  });

  it('puts the new roots early, in the middle or at the end of a three-phase journey, and sends them to their specialty’s stage', () => {
    const where = (c: CaseRecord, n: number) => planStepSuggestions(c, spOf(n) as typeof sp, tree, 'en').map((x) => x.stageId);
    const early = plan([['splint', ['11']], ['lesionSurgery', ['38']], ['exposure', ['13']], ['replant', ['21']], ['fluoride', ['16']]]);
    expect(where(caseOf(early), 3)).toEqual(['p:0', 'p:0', 'p:0', 'p:0', 'p:0']);
    expect(where(caseOf(plan([['rootResection', ['26']]])), 3)).toEqual(['p:1']);
    expect(where(caseOf(plan([['occlusalAdjust', ['16']], ['denture', ['36']], ['recontour', ['11']]])), 3)).toEqual(['p:2', 'p:2', 'p:2']);
    // an Endo stage added to a Perio case is where a hemisection goes; a Cosmetic stage takes the recontouring; an Ortho or a Surgery stage takes an exposure
    let j: CaseJourney = addStage(undefined, spec('endo'), { newId: () => 'e1' });
    j = addStage(j, spec('cosmetic'), { newId: () => 'c1' });
    j = addStage(j, spec('surgery'), { newId: () => 's1' });
    const c = caseIn('general', [['rootResection', ['26']], ['recontour', ['11']], ['exposure', ['13']]], { journey: j });
    expect(stageOf(c, 'rootResection')).toEqual(['x:e1', true]);
    expect(stageOf(c, 'recontour')).toEqual(['x:c1', true]);
    expect(stageOf(c, 'exposure')).toEqual(['x:s1', true]);
  });

  it('reports the title of the stage it chose', () => {
    const j = addStage(undefined, spec('endo'), { newId: () => 'e1' });
    const items = planStepItems(caseIn('cosmetic', [['rct', ['36']]], { journey: j }), spec('cosmetic'), tree, 'en');
    expect(items.map((x) => [x.stageId, x.stageTitle, x.sure])).toEqual([['x:e1', 'Endodontics', true]]);
  });

  it("matches by words among the case's own phases: crowns go to the phase that lists crowns", () => {
    const c = caseIn('fullrehab', [['crown', ['16']], ['rct', ['36']], ['extraction', ['18']], ['scaling', ['11']], ['implant', ['46']]]);
    expect(stageOf(c, 'crown')).toEqual(['p:4', true]); // "Definitive crowns and bridges" (a plural still matches)
    expect(stageOf(c, 'rct')).toEqual(['p:1', true]); // "Root canal treatment"
    expect(stageOf(c, 'extraction')).toEqual(['p:0', true]); // "Extraction of hopeless teeth"
    expect(stageOf(c, 'scaling')).toEqual(['p:0', true]); // "Scaling and root planing"
    expect(stageOf(c, 'implant')).toEqual(['p:2', true]); // "Surgery & implants"
  });

  it('a prostho case: no phase names a crown, so the position among its own phases decides, and it is sure', () => {
    const c = caseIn('prostho', [['crown', ['16']]]);
    expect(stageOf(c, 'crown')).toEqual(['p:2', true]);
  });

  it('counts the words of the whole option: "Crown · zirconia" still finds "crown"', () => {
    const c = caseIn('fullrehab', [['crown.zirconia', ['16']]]);
    expect(stageOf(c, 'crown.zirconia')).toEqual(['p:4', true]);
  });

  it('skips a stage that is done', () => {
    const steps = { '2': [tag('Final cementation')] };
    const done = { ...caseIn('prostho', [['crown', ['16']]], { steps }), journey: cycleMark(undefined, 'p:2', 'Final cementation', 1) };
    const [id, sure] = stageOf(done, 'crown');
    expect(id).not.toBe('p:2');
    expect(sure).toBe(true);
    // a done Endo stage is no candidate: the root canal falls back to a guess in the cosmetic phases
    let j: CaseJourney = addStage(undefined, spec('endo'), { newId: () => 'e1' });
    j = setAddedSteps(j, 'x:e1', [tag('Access cavity')]);
    j = cycleMark(j, 'x:e1', 'Access cavity', 1);
    expect(stageOf(caseIn('cosmetic', [['rct', ['36']]], { journey: j }), 'rct')).toEqual(['p:0', false]);
  });

  it('never offers a stage the dentist removed', () => {
    let j: CaseJourney = addStage(undefined, spec('endo'), { newId: () => 'e1' });
    j = removeStage(j, 'x:e1');
    expect(stageOf(caseIn('cosmetic', [['rct', ['36']]], { journey: j }), 'rct')).toEqual(['p:0', false]);
  });

  it('is not sure when nothing fits: the position rule, marked unsure', () => {
    const c = caseIn('ortho', [['crown.zirconia', ['16']], ['restoration', ['36']]]);
    expect(stageOf(c, 'crown.zirconia')).toEqual(['p:2', false]);
    expect(stageOf(c, 'restoration')).toEqual(['p:1', false]);
  });

  it('matches words anywhere when no stage has the specialty: "Extractions" in an ortho case', () => {
    expect(stageOf(caseIn('ortho', [['extraction', ['18']]]), 'extraction')).toEqual(['p:0', true]);
  });

  it("an option of the dentist's own matches by its words, in either language, or is unsure", () => {
    const own = { formatVersion: 1, teeth: { 16: { plan: ['custom1'] } }, labels: { custom1: { en: 'Night guard', ar: 'إزالة الجير' } } };
    const c = () => caseOf(own as unknown as ToothPlanData, { specialty: 'x' });
    const mine = { steps: [{ label: 'Prepare', presets: ['Records'] }, { label: 'Fit', presets: ['Night guards delivery', 'Check'] }] };
    expect(stageOf(c(), 'custom1', 'en', mine)).toEqual(['p:1', true]);
    // the Arabic name is read too: alef forms and ta marbuta are normalised (إزالة = ازاله)
    const arabic = { steps: [{ label: 'تحضير', presets: [] }, { label: 'جلسة', presets: ['ازاله جير', 'مراجعة'] }] };
    expect(stageOf(c(), 'custom1', 'ar', arabic)).toEqual(['p:1', true]);
    // no word in common: the stage in progress, unsure
    expect(stageOf(c(), 'custom1', 'en', spOf(3))).toEqual(['p:0', false]);
  });

  it('matches only name words of 3 letters or more', () => {
    const own = { formatVersion: 1, teeth: { 16: { plan: ['custom1'] } }, labels: { custom1: { en: 'Re', ar: 'Re' } } };
    const sp2 = { steps: [{ label: 'One', presets: [] }, { label: 'Two', presets: ['Review'] }] };
    expect(stageOf(caseOf(own as unknown as ToothPlanData), 'custom1', 'en', sp2)).toEqual(['p:0', false]);
  });

  it('matchStage on its own: the best word score wins; on a tie the position rule if it is among them, else the earliest open stage', () => {
    const view = deriveJourney(caseOf(undefined, { specialty: 'prostho' }), spec('prostho'));
    const presets = (s: { id: string }) => (s.id === 'p:1' ? ['Provisional crown'] : s.id === 'p:2' ? ['Provisional crown', 'Final crown'] : []);
    expect(matchStage(view.stages, 'crown', ['Crown', 'Final'], presets)!.stage.id).toBe('p:2');
    expect(matchStage(view.stages, 'crown', ['Provisional'], presets)!.stage.id).toBe('p:2'); // tied with p:1; a crown belongs at the end
    expect(matchStage(view.stages, 'scaling', ['Provisional'], presets)!.stage.id).toBe('p:1'); // tied; scaling belongs at the start, which is not among them
    expect(matchStage([], 'crown', ['Crown'], () => [])).toBeUndefined();
  });
});

describe('a step that already covers the option', () => {
  const p = plan([['crown.zirconia', ['16', '26']]]);
  it('hides the suggestion when a step names the option and holds all its teeth', () => {
    const c = caseOf(p, { steps: { '2': [tag('Crown · zirconia')] }, journey: setStepTeeth(undefined, 'p:2', 'Crown · zirconia', ['16', '26', '36']) });
    expect(sug(c)).toEqual([]);
  });
  it('shows it when the step names the option but not all its teeth', () => {
    const c = caseOf(p, { steps: { '2': [tag('Crown · zirconia')] }, journey: setStepTeeth(undefined, 'p:2', 'Crown · zirconia', ['16']) });
    expect(sug(c).map((x) => x.optionId)).toEqual(['crown.zirconia']);
    expect(sug(caseOf(p, { steps: { '2': [tag('Crown · zirconia')] } }))).toHaveLength(1); // no teeth linked
  });
  it('shows it when the teeth are right but the step does not name the option', () => {
    const c = caseOf(p, { steps: { '2': [tag('Final polish')] }, journey: setStepTeeth(undefined, 'p:2', 'Final polish', ['16', '26']) });
    expect(sug(c)).toHaveLength(1);
  });
  it('knows a root word covers its branches, and the Arabic name too', () => {
    const c = caseOf(p, { steps: { '2': [tag('Crown prep')] }, journey: setStepTeeth(undefined, 'p:2', 'Crown prep', ['16', '26']) });
    expect(sug(c)).toEqual([]);
    const ar = caseOf(p, { steps: { '2': [tag('تاج · زركون')] }, journey: setStepTeeth(undefined, 'p:2', 'تاج · زركون', ['16', '26']) });
    expect(sug(ar)).toEqual([]);
  });
  it('counts a done or skipped step, and a step in an added stage', () => {
    const j = cycleMark(setStepTeeth(undefined, 'p:0', 'Crown · zirconia', ['16', '26']), 'p:0', 'Crown · zirconia', 1);
    expect(sug(caseOf(p, { steps: { '0': [tag('Crown · zirconia')] }, journey: j }))).toEqual([]);
    let a = setAddedSteps(addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }), 'x:a1', [tag('Crown · zirconia')]);
    a = setStepTeeth(a, 'x:a1', 'Crown · zirconia', ['16', '26']);
    expect(sug(caseOf(p, { journey: a }))).toEqual([]);
  });
  it('shows the option again as soon as the plan gains a tooth', () => {
    const covered = caseOf(p, { steps: { '2': [tag('Crown · zirconia')] }, journey: setStepTeeth(undefined, 'p:2', 'Crown · zirconia', ['16', '26']) });
    expect(sug(covered)).toEqual([]);
    const more = applyPlanItem(p, ['36'], 'crown.zirconia', true, tree);
    const again = sug({ ...covered, widgets: { teethPlan: more } });
    expect(again.map((x) => [x.optionId, x.teeth])).toEqual([['crown.zirconia', ['16', '26', '36']]]);
  });
});

describe('applyPlanStep', () => {
  const p = plan([['extraction', ['18', '28']], ['crown.zirconia', ['16']]]);
  const base = () => caseOf(p, { steps: { '0': [tag('Scaling')] } });

  it('adds the chip to the suggested stage, links the teeth and remembers it', () => {
    const c = base();
    const s = sug(c)[0]!;
    const next = applyPlanStep(c, sp, tree, s);
    expect(next.steps['0']).toEqual([tag('Scaling'), tag('Extraction')]);
    expect(stageSteps(next, 'p:0').map((x) => [x.text, x.teeth])).toEqual([['Scaling', []], ['Extraction', ['18', '28']]]);
    expect(planOf(next)._steps).toEqual({ extraction: { stage: 'p:0', text: 'Extraction', teeth: ['18', '28'] } });
    // it does not change what it was given
    expect(c.steps['0']).toEqual([tag('Scaling')]);
    expect(c.journey).toBeUndefined();
  });

  it('turns the suggestion into an "added" item and removes it from the open ones', () => {
    const next = applyPlanStep(base(), sp, tree, sug(base())[0]!);
    expect(sug(next).map((x) => x.optionId)).toEqual(['crown.zirconia']);
    const items = planStepItems(next, sp, tree, 'en');
    expect(items.map((x) => [x.optionId, x.added, x.stageId])).toEqual([['extraction', true, 'p:0'], ['crown.zirconia', false, 'p:2']]);
  });

  it('can put it in another stage, and ignores a stage the case does not have', () => {
    const c = base();
    const s = sug(c)[0]!;
    expect(applyPlanStep(c, sp, tree, s, 'p:1').steps['1']).toEqual([tag('Extraction')]);
    expect(applyPlanStep(c, sp, tree, s, 'p:9')).toBe(c);
    expect(applyPlanStep(c, sp, tree, s, 'x:nope')).toBe(c);
  });

  it('adds to an added stage through the journey', () => {
    const c = caseOf(p, { journey: addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }) });
    const next = applyPlanStep(c, sp, tree, sug(c)[0]!, 'x:a1');
    expect(next.journey!.added![0]!.steps).toEqual([tag('Extraction')]);
    expect(next.journey!.teeth!['x:a1|extraction']).toEqual(['18', '28']);
  });

  it('never adds a duplicate chip: a chip of the same name is reused and its teeth are added to', () => {
    const c = caseOf(p, { steps: { '0': [tag('EXTRACTION')] }, journey: setStepTeeth(undefined, 'p:0', 'EXTRACTION', ['38']) });
    const s = sug(c)[0]!;
    const next = applyPlanStep(c, sp, tree, s);
    expect(next.steps['0']).toEqual([tag('EXTRACTION')]);
    expect(stepTeethOf(next.journey, markKey('p:0', 'EXTRACTION'))).toEqual(['18', '28', '38']);
    expect(planOf(next)._steps!.extraction).toEqual({ stage: 'p:0', text: 'EXTRACTION', teeth: ['18', '28', '38'] });
    // twice in a row changes nothing more
    const twice = applyPlanStep(next, sp, tree, s);
    expect(twice.steps['0']).toEqual([tag('EXTRACTION')]);
  });

  it('forgets a dismissal of the same suggestion', () => {
    const c = dismissPlanStep(base(), tree, 'extraction@18,28');
    const next = applyPlanStep(c, sp, tree, sug(c)[0]!);
    expect(planOf(next)._stepsDismissed).toBeUndefined();
  });
});

describe('removePlanStep', () => {
  const p = plan([['extraction', ['18', '28']]]);
  const added = () => {
    const c = caseOf(p, { steps: { '0': [tag('Scaling')] } });
    return applyPlanStep(c, sp, tree, sug(c)[0]!);
  };

  it('takes an untouched step out again, with its teeth, and forgets it', () => {
    const next = removePlanStep(added(), sp, tree, 'extraction');
    expect(next.steps['0']).toEqual([tag('Scaling')]);
    expect(next.journey).toBeUndefined();
    expect(planOf(next)._steps).toBeUndefined();
    expect(sug(next).map((x) => x.optionId)).toEqual(['extraction']); // on offer again
  });

  it('leaves a step that was ticked, skipped, given a photo, reworded or given other teeth, and only forgets it', () => {
    const touched: Array<[string, (c: CaseRecord) => CaseRecord]> = [
      ['ticked', (c) => ({ ...c, journey: cycleMark(c.journey, 'p:0', 'Extraction', 1) })],
      ['skipped', (c) => ({ ...c, journey: cycleMark(cycleMark(c.journey, 'p:0', 'Extraction', 1), 'p:0', 'Extraction', 2) })],
      ['photo', (c) => ({ ...c, journey: setStepPhotos(c.journey, 'p:0', 'Extraction', [{ id: 'ph1', role: 'during' }]) })],
      ['teeth', (c) => ({ ...c, journey: setStepTeeth(c.journey, 'p:0', 'Extraction', ['18']) })],
      ['reworded', (c) => ({ ...c, steps: { '0': [tag('Scaling'), tag('Extraction of 18 and 28')] } })],
    ];
    for (const [name, touch] of touched) {
      const c = touch(added());
      const next = removePlanStep(c, sp, tree, 'extraction');
      expect(planOf(next)._steps, name).toBeUndefined();
      expect(next.steps['0']!.length, name).toBe(2);
      if (name === 'ticked' || name === 'skipped') expect(deriveJourney(next, sp).stages[0]!.steps[1]!.status, name).not.toBe('planned');
    }
  });

  it('does nothing when the chart remembers nothing for the option', () => {
    const c = caseOf(p);
    expect(removePlanStep(c, sp, tree, 'extraction')).toBe(c);
  });
});

describe('dismiss and restore', () => {
  const p = plan([['extraction', ['18']], ['crown', ['16']]]);
  it('hides a suggestion by its id and brings it back', () => {
    const c = caseOf(p);
    const d = dismissPlanStep(c, tree, 'crown@16');
    expect(planOf(d)._stepsDismissed).toEqual(['crown@16']);
    expect(planStepItems(d, sp, tree, 'en').map((x) => [x.optionId, x.dismissed])).toEqual([['extraction', false], ['crown', true]]);
    expect(dismissPlanStep(d, tree, 'crown@16')).toBe(d);
    const r = restorePlanStep(d, tree, 'crown@16');
    expect(planOf(r)._stepsDismissed).toBeUndefined();
    expect(restorePlanStep(r, tree, 'crown@16')).toBe(r);
  });
  it('keeps at most 100 dismissed ids (the newest)', () => {
    let c = caseOf(p);
    for (let i = 0; i < 105; i++) c = dismissPlanStep(c, tree, `x${i}@11`);
    const list = planOf(c)._stepsDismissed!;
    expect(list).toHaveLength(100);
    expect(list[0]).toBe('x5@11');
    expect(list[99]).toBe('x104@11');
  });
  it('is new again when the teeth of the option change (the id holds them)', () => {
    const d = dismissPlanStep(caseOf(p), tree, 'crown@16');
    const more = applyPlanItem(planOf(d), ['26'], 'crown', true, tree);
    const items = planStepItems({ ...d, widgets: { teethPlan: more } }, sp, tree, 'en');
    expect(items.find((x) => x.optionId === 'crown')!.dismissed).toBe(false);
  });
});

describe('syncPlanSteps', () => {
  const p0 = plan([['extraction', ['18', '28']], ['crown', ['16']]]);
  const withAdded = () => {
    let c = caseOf(p0);
    c = applyPlanStep(c, sp, tree, sug(c)[0]!);
    return applyPlanStep(c, sp, tree, sug(c)[0]!);
  };
  const retooth = (c: CaseRecord, f: (p: ToothPlanData) => ToothPlanData) => ({ ...c, widgets: { ...c.widgets, teethPlan: f(planOf(c)) } });

  it('changes nothing when nothing was added from the plan', () => {
    const c = caseOf(p0);
    expect(syncPlanSteps(c, sp, tree)).toBe(c);
    expect(syncPlanSteps(caseOf(undefined), sp, tree)).toEqual(caseOf(undefined));
  });

  it('gives the step the new teeth when the option\'s teeth change', () => {
    const c = retooth(withAdded(), (p) => applyPlanItem(p, ['38'], 'extraction', true, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(stageSteps(next, 'p:0').find((x) => x.text === 'Extraction')!.teeth).toEqual(['18', '28', '38']);
    expect(planOf(next)._steps!.extraction!.teeth).toEqual(['18', '28', '38']);
    // and again when one is taken off
    const less = syncPlanSteps(retooth(next, (p) => applyPlanItem(p, ['18'], 'extraction', false, tree)), sp, tree);
    expect(stageSteps(less, 'p:0').find((x) => x.text === 'Extraction')!.teeth).toEqual(['28', '38']);
    expect(sug(less)).toEqual([]);
  });

  it('does not overwrite teeth the dentist changed on the step', () => {
    const edited = { ...withAdded() };
    edited.journey = setStepTeeth(edited.journey, 'p:0', 'Extraction', ['18']);
    const c = retooth(edited, (p) => applyPlanItem(p, ['38'], 'extraction', true, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(stageSteps(next, 'p:0').find((x) => x.text === 'Extraction')!.teeth).toEqual(['18']);
    expect(planOf(next)._steps!.extraction).toBeDefined(); // still remembered as added from the plan
  });

  it('drops the memory of an option that is no longer planned, and leaves its step', () => {
    const c = retooth(withAdded(), (p) => applyPlanItem(p, ['18', '28'], 'extraction', false, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(planOf(next)._steps!.extraction).toBeUndefined();
    expect(planOf(next)._steps!.crown).toBeDefined();
    expect(next.steps['0']!.map((x) => x.text)).toEqual(['Extraction']);
    expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['18', '28']);
  });

  it('drops the memory of a step that was deleted or reworded', () => {
    const c = { ...withAdded(), steps: { '0': [tag('Extraction of everything')], '2': [] } };
    const next = syncPlanSteps(c, sp, tree);
    expect(planOf(next)._steps).toBeUndefined();
  });

  it('forgets dismissed suggestions whose option or teeth are gone', () => {
    let c = dismissPlanStep(dismissPlanStep(caseOf(p0), tree, 'crown@16'), tree, 'extraction@18');
    c = syncPlanSteps(c, sp, tree);
    expect(planOf(c)._stepsDismissed).toEqual(['crown@16']);
  });

  it('clearing the whole chart clears both memories', () => {
    const c = dismissPlanStep(withAdded(), tree, 'crown@16');
    const cleared = syncPlanSteps({ ...c, widgets: { teethPlan: { ...planOf(c), teeth: {} } } }, sp, tree);
    expect(planOf(cleared)._steps).toBeUndefined();
    expect(planOf(cleared)._stepsDismissed).toBeUndefined();
    expect(cleared.steps['0']).toHaveLength(1); // the steps stay
  });

  it('writePlanStepCase puts the result into a draft, and removes the journey when it is empty', () => {
    const c = withAdded();
    const draft = structuredClone(c);
    writePlanStepCase(draft, removePlanStep(c, sp, tree, 'extraction'));
    expect(draft.steps['0']).toEqual([]);
    expect(planOf(draft)._steps!.extraction).toBeUndefined();
  });
});

describe('copies and unknown keys', () => {
  it('keeps the memory in a copy, because a copy keeps the steps and their teeth (and loses only the progress)', () => {
    const p = plan([['extraction', ['18']]]);
    let c = caseOf(p);
    c = applyPlanStep(c, sp, tree, sug(c)[0]!);
    c.journey = cycleMark(c.journey, 'p:0', 'Extraction', 5);
    // what repo.duplicateCase does: widgets and steps cloned whole, the journey through journeyForCopy
    const copy: CaseRecord = { ...structuredClone(c), widgets: structuredClone(c.widgets) };
    writeJourney(copy, journeyForCopy(c.journey));
    expect(planOf(copy)._steps!.extraction).toEqual({ stage: 'p:0', text: 'Extraction', teeth: ['18'] });
    const step = deriveJourney(copy, sp).stages[0]!.steps[0]!;
    expect([step.text, step.status, step.teeth]).toEqual(['Extraction', 'planned', ['18']]);
    expect(planStepItems(copy, sp, tree, 'en')[0]!.added).toBe(true);
    // and the copy can still take it out
    expect(removePlanStep(copy, sp, tree, 'extraction').steps['0']).toEqual([]);
  });

  it('every function lets unknown top-level keys of the chart data through untouched', () => {
    const extra = { _state: { 16: 'done' }, someFutureKey: [1, 2, 3] };
    const p = plan([['extraction', ['18', '28']], ['crown', ['16']]], extra);
    expect(parseToothPlan(p, tree)).toMatchObject(extra);
    const check = (c: CaseRecord) => expect(planOf(c)).toMatchObject(extra);
    let c = caseOf(p);
    check(c);
    c = applyPlanStep(c, sp, tree, sug(c)[0]!);
    check(c);
    c = dismissPlanStep(c, tree, 'crown@16');
    check(c);
    c = restorePlanStep(c, tree, 'crown@16');
    check(c);
    check(syncPlanSteps({ ...c, widgets: { teethPlan: applyPlanItem(planOf(c), ['38'], 'extraction', true, tree) } }, sp, tree));
    check(removePlanStep(c, sp, tree, 'extraction'));
  });

  it('reads a damaged memory without throwing', () => {
    const bad = { formatVersion: 1, teeth: { 16: { plan: ['crown'] } }, _steps: { crown: 5, 'bad key!': { stage: 'p:0', text: 'x' }, extraction: { stage: 'p:0', text: '  ' }, rct: { stage: 'p:0', text: 'Root canal', teeth: ['99', '16'] } }, _stepsDismissed: ['a', 3, 'a'] };
    const d = parseToothPlan(bad, tree);
    expect(d._steps).toEqual({ rct: { stage: 'p:0', text: 'Root canal', teeth: ['16'] } });
    expect(d._stepsDismissed).toEqual(['a']);
    expect(() => planStepItems(caseOf(bad as unknown as ToothPlanData), sp, tree, 'en')).not.toThrow();
  });
});
