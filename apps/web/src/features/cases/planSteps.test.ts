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
import { toothJourney } from './toothJourney';
import { suggestStepTeeth } from './suggestStepTeeth';

/** A step an OLDER version of the app left as skipped: a tap can no longer make one, so the saved data is built by hand. */
const skippedMark = (j: CaseJourney | undefined, stageId: string, text: string): CaseJourney => ({ ...(j ?? { v: 1 }), marks: { ...(j?.marks ?? {}), [markKey(stageId, text)]: { s: 'skipped' } } });
const closeStep = (j: CaseJourney | undefined, stageId: string, text: string, how: 'done' | 'skipped'): CaseJourney => (how === 'done' ? cycleMark(j, stageId, text, 1) : skippedMark(j, stageId, text));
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
    // coverage is per tooth: the suggestion is for the tooth no step holds, not for all three
    expect(again.map((x) => [x.optionId, x.teeth, x.id])).toEqual([['crown.zirconia', ['36'], 'crown.zirconia@36']]);
  });
});

describe('applyPlanStep', () => {
  const p = plan([['extraction', ['18', '28']], ['crown.zirconia', ['16']]]);
  const base = () => caseOf(p, { steps: { '0': [tag('Scaling')] } });

  it('adds the chip to the suggested stage, links the teeth and remembers it', () => {
    const c = base();
    const s = sug(c)[0]!;
    const next = applyPlanStep(c, sp, tree, s);
    // the step is worded with its teeth, and the chart files it under the option and the teeth it was made for
    expect(next.steps['0']).toEqual([tag('Scaling'), tag('Extraction: 18, 28')]);
    expect(stageSteps(next, 'p:0').map((x) => [x.text, x.teeth])).toEqual([['Scaling', []], ['Extraction: 18, 28', ['18', '28']]]);
    expect(planOf(next)._steps).toEqual({ 'extraction@18,28': { stage: 'p:0', text: 'Extraction: 18, 28', teeth: ['18', '28'] } });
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
    expect(applyPlanStep(c, sp, tree, s, 'p:1').steps['1']).toEqual([tag('Extraction: 18, 28')]);
    expect(applyPlanStep(c, sp, tree, s, 'p:9')).toBe(c);
    expect(applyPlanStep(c, sp, tree, s, 'x:nope')).toBe(c);
  });

  it('adds to an added stage through the journey', () => {
    const c = caseOf(p, { journey: addStage(undefined, BUILT_IN_SPECIALTIES.implant!, { newId: () => 'a1' }) });
    const next = applyPlanStep(c, sp, tree, sug(c)[0]!, 'x:a1');
    expect(next.journey!.added![0]!.steps).toEqual([tag('Extraction: 18, 28')]);
    expect(next.journey!.teeth!['x:a1|extraction: 18, 28']).toEqual(['18', '28']);
  });

  it('never adds a duplicate chip: a chip with exactly that wording is reused, any other chip is left alone', () => {
    // a chip the dentist wrote himself ("EXTRACTION", with a tooth of his own) is another step: nothing joins it
    const own = caseOf(p, { steps: { '0': [tag('EXTRACTION')] }, journey: setStepTeeth(undefined, 'p:0', 'EXTRACTION', ['38']) });
    const s = sug(own)[0]!;
    const beside = applyPlanStep(own, sp, tree, s);
    expect(beside.steps['0']).toEqual([tag('EXTRACTION'), tag('Extraction: 18, 28')]);
    expect(stepTeethOf(beside.journey, markKey('p:0', 'EXTRACTION'))).toEqual(['38']);
    // the same wording (any case) that is still open is the same step: reused, its teeth are added to
    const same = caseOf(p, { steps: { '0': [tag('EXTRACTION: 18, 28')] }, journey: setStepTeeth(undefined, 'p:0', 'EXTRACTION: 18, 28', ['38']) });
    const again = sug(same)[0]!;
    const next = applyPlanStep(same, sp, tree, again);
    expect(next.steps['0']).toEqual([tag('EXTRACTION: 18, 28')]);
    expect(stepTeethOf(next.journey, markKey('p:0', 'EXTRACTION: 18, 28'))).toEqual(['18', '28', '38']);
    expect(planOf(next)._steps!['extraction@18,28']).toEqual({ stage: 'p:0', text: 'EXTRACTION: 18, 28', teeth: ['18', '28', '38'] });
    // twice in a row changes nothing more
    const twice = applyPlanStep(next, sp, tree, again);
    expect(twice.steps['0']).toEqual([tag('EXTRACTION: 18, 28')]);
  });

  it('forgets a dismissal of the same suggestion', () => {
    const c = dismissPlanStep(base(), tree, 'extraction@18,28');
    const next = applyPlanStep(c, sp, tree, sug(c)[0]!);
    expect(planOf(next)._stepsDismissed).toBeUndefined();
  });
});

describe('removePlanStep', () => {
  const p = plan([['extraction', ['18', '28']]]);
  const T = 'Extraction: 18, 28';
  const added = () => {
    const c = caseOf(p, { steps: { '0': [tag('Scaling')] } });
    return applyPlanStep(c, sp, tree, sug(c)[0]!);
  };

  it('takes an untouched step out again, with its teeth, and forgets it', () => {
    const next = removePlanStep(added(), sp, tree, 'extraction@18,28');
    expect(next.steps['0']).toEqual([tag('Scaling')]);
    expect(next.journey).toBeUndefined();
    expect(planOf(next)._steps).toBeUndefined();
    expect(sug(next).map((x) => x.optionId)).toEqual(['extraction']); // on offer again
  });

  it('leaves a step that was ticked, left skipped by an older version, given a photo, reworded or given other teeth, and only forgets it', () => {
    const touched: Array<[string, (c: CaseRecord) => CaseRecord]> = [
      ['ticked', (c) => ({ ...c, journey: cycleMark(c.journey, 'p:0', T, 1) })],
      ['skipped', (c) => ({ ...c, journey: skippedMark(c.journey, 'p:0', T) })],
      ['photo', (c) => ({ ...c, journey: setStepPhotos(c.journey, 'p:0', T, [{ id: 'ph1', role: 'during' }]) })],
      ['teeth', (c) => ({ ...c, journey: setStepTeeth(c.journey, 'p:0', T, ['18']) })],
      ['reworded', (c) => ({ ...c, steps: { '0': [tag('Scaling'), tag('Extraction of 18 and 28')] } })],
    ];
    for (const [name, touch] of touched) {
      const c = touch(added());
      const next = removePlanStep(c, sp, tree, 'extraction@18,28');
      expect(planOf(next)._steps, name).toBeUndefined();
      expect(next.steps['0']!.length, name).toBe(2);
      if (name === 'ticked' || name === 'skipped') expect(deriveJourney(next, sp).stages[0]!.steps[1]!.status, name).not.toBe('planned');
    }
  });

  it('does nothing when the chart remembers nothing under the key', () => {
    const c = caseOf(p);
    expect(removePlanStep(c, sp, tree, 'extraction@18,28')).toBe(c);
    expect(removePlanStep(added(), sp, tree, 'extraction')).toEqual(added()); // an older one-per-option key is not this record
  });

  it('takes out a step the chart remembers under the older key (the option id alone)', () => {
    const c = caseOf(p, { steps: { '0': [tag('Scaling'), tag('Extraction')] }, journey: setStepTeeth(undefined, 'p:0', 'Extraction', ['18', '28']) });
    const old = { ...c, widgets: { teethPlan: { ...p, _steps: { extraction: { stage: 'p:0', text: 'Extraction', teeth: ['18', '28'] } } } } } as CaseRecord;
    const next = removePlanStep(old, sp, tree, 'extraction');
    expect(next.steps['0']).toEqual([tag('Scaling')]);
    expect(planOf(next)._steps).toBeUndefined();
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
  const E = 'Extraction: 18, 28';

  it('changes nothing when nothing was added from the plan', () => {
    const c = caseOf(p0);
    expect(syncPlanSteps(c, sp, tree)).toBe(c);
    expect(syncPlanSteps(caseOf(undefined), sp, tree)).toEqual(caseOf(undefined));
  });

  it('never adds a tooth to a step: a tooth planned later is left for a step of its own', () => {
    const c = retooth(withAdded(), (p) => applyPlanItem(p, ['38'], 'extraction', true, tree));
    expect(syncPlanSteps(c, sp, tree)).toBe(c); // nothing to do at all
    expect(stageSteps(c, 'p:0').find((x) => x.text === E)!.teeth).toEqual(['18', '28']);
    expect(sug(c).map((x) => [x.optionId, x.teeth, x.id])).toEqual([['extraction', ['38'], 'extraction@38']]);
  });

  it('takes a tooth off the step when it is no longer planned, and the wording follows', () => {
    const c = retooth(withAdded(), (p) => applyPlanItem(p, ['18'], 'extraction', false, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(next.steps['0']!.map((x) => x.text)).toEqual(['Extraction: 28']);
    expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['28']);
    // the record moves to the teeth it has now (the step was open, so it is still remembered)
    expect(planOf(next)._steps!['extraction@28']).toEqual({ stage: 'p:0', text: 'Extraction: 28', teeth: ['28'] });
    expect(planOf(next)._steps!['extraction@18,28']).toBeUndefined();
    expect(sug(next)).toEqual([]);
  });

  it("keeps the dentist's own wording of a step, and still takes the tooth off it", () => {
    const c0 = retooth(withAdded(), (p) => applyPlanItem(p, ['18'], 'extraction', false, tree));
    // only the letters of the wording differ: the chip is still found, but it is no longer exactly what the plan wrote
    const c = { ...c0, steps: { ...c0.steps, '0': [tag('extraction: 18, 28')] } };
    const next = syncPlanSteps(c, sp, tree);
    expect(next.steps['0']!.map((x) => x.text)).toEqual(['extraction: 18, 28']);
    expect(stepTeethOf(next.journey, markKey('p:0', 'extraction: 18, 28'))).toEqual(['28']);
  });

  it('keeps teeth the dentist added to the step by hand', () => {
    const c0 = withAdded();
    const hand = { ...c0, journey: setStepTeeth(c0.journey, 'p:0', E, ['18', '28', '36']) };
    const c = retooth(hand, (p) => applyPlanItem(p, ['18'], 'extraction', false, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['28', '36']);
  });

  it('takes the step out when no tooth is left and nothing was done to it; otherwise it stays and is forgotten', () => {
    const gone = (c: CaseRecord) => retooth(c, (p) => applyPlanItem(p, ['18', '28'], 'extraction', false, tree));
    const next = syncPlanSteps(gone(withAdded()), sp, tree);
    expect(next.steps['0']).toEqual([]);
    expect(planOf(next)._steps!['extraction@18,28']).toBeUndefined();
    expect(planOf(next)._steps!['crown@16']).toBeDefined();
    const photo = { ...withAdded() };
    photo.journey = setStepPhotos(photo.journey, 'p:0', E, [{ id: 'ph1', role: 'during' }]);
    const kept = syncPlanSteps(gone(photo), sp, tree);
    expect(kept.steps['0']!.map((x) => x.text)).toEqual([E]);
    expect(stageSteps(kept, 'p:0')[0]!.teeth).toEqual(['18', '28']);
    expect(planOf(kept)._steps!['extraction@18,28']).toBeUndefined();
    // a step with a tooth added by hand is worked on too
    const hand = { ...withAdded() };
    hand.journey = setStepTeeth(hand.journey, 'p:0', E, ['18', '28', '36']);
    expect(syncPlanSteps(gone(hand), sp, tree).steps['0']!.map((x) => x.text)).toEqual([E]);
  });

  it('never touches a step that is done (or was left skipped by an older version): its teeth stay, and the chart forgets it', () => {
    for (const how of ['done', 'skipped'] as const) {
      let c = withAdded();
      c = { ...c, journey: closeStep(c.journey, 'p:0', E, how) };
      const edits = [
        (p: ToothPlanData) => applyPlanItem(p, ['18'], 'extraction', false, tree),
        (p: ToothPlanData) => applyPlanItem(p, ['18', '28'], 'extraction', false, tree),
        (p: ToothPlanData) => applyPlanItem(p, ['38'], 'extraction', true, tree),
      ];
      for (const edit of edits) {
        const next = syncPlanSteps(retooth(c, edit), sp, tree);
        expect(next.steps['0']!.map((x) => x.text), `closed as ${how}`).toEqual([E]);
        expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['18', '28']);
        expect(stageSteps(next, 'p:0')[0]!.status).not.toBe('planned');
        expect(planOf(next)._steps!['extraction@18,28']).toBeUndefined();
      }
    }
  });

  it('does not overwrite teeth the dentist changed on the step (only a tooth that is no longer planned goes)', () => {
    const edited = { ...withAdded() };
    edited.journey = setStepTeeth(edited.journey, 'p:0', E, ['18']);
    const c = retooth(edited, (p) => applyPlanItem(p, ['38'], 'extraction', true, tree));
    const next = syncPlanSteps(c, sp, tree);
    expect(stageSteps(next, 'p:0').find((x) => x.text === E)!.teeth).toEqual(['18']);
    expect(planOf(next)._steps!['extraction@18,28']).toBeDefined(); // still remembered as added from the plan
  });

  it('drops the memory of a step that was deleted or reworded', () => {
    const c = { ...withAdded(), steps: { '0': [tag('Extraction of everything')], '2': [] } };
    const next = syncPlanSteps(c, sp, tree);
    expect(planOf(next)._steps).toBeUndefined();
    expect(next.steps['0']).toEqual([tag('Extraction of everything')]);
  });

  it('forgets dismissed suggestions whose option or teeth are gone', () => {
    let c = dismissPlanStep(dismissPlanStep(caseOf(p0), tree, 'crown@16'), tree, 'extraction@18');
    c = syncPlanSteps(c, sp, tree);
    expect(planOf(c)._stepsDismissed).toEqual(['crown@16']);
  });

  it('keeps a dismissed suggestion for the teeth no step covers, and a later one for more teeth is a new suggestion', () => {
    // 11, 21 are in a done step; tooth 16 is planned and its suggestion dismissed
    const p = plan([['extraction', ['11', '21', '16']]]);
    const done = cycleMark(setStepTeeth(undefined, 'p:0', 'Extraction', ['11', '21']), 'p:0', 'Extraction', 1);
    let c = caseOf(p, { steps: { '0': [tag('Extraction')] }, journey: done });
    expect(sug(c).map((x) => x.id)).toEqual(['extraction@16']);
    c = dismissPlanStep(c, tree, 'extraction@16');
    c = syncPlanSteps(c, sp, tree);
    expect(planOf(c)._stepsDismissed).toEqual(['extraction@16']);
    expect(planStepItems(c, sp, tree, 'en').map((x) => [x.id, x.dismissed])).toEqual([['extraction@16', true]]);
    // tooth 26 is planned too: the suggestion is for 16, 26 (a new id), so it is not hidden
    const more = retooth(c, (q) => applyPlanItem(q, ['26'], 'extraction', true, tree));
    expect(planStepItems(more, sp, tree, 'en').map((x) => [x.id, x.dismissed])).toEqual([['extraction@16,26', false]]);
    // and the old dismissal is forgotten the next time the chart is synced
    expect(planOf(syncPlanSteps(more, sp, tree))._stepsDismissed).toBeUndefined();
  });

  it('clearing the whole chart clears both memories, and takes out the steps nothing was done to', () => {
    const c = dismissPlanStep(withAdded(), tree, 'crown@16');
    const cleared = syncPlanSteps({ ...c, widgets: { teethPlan: { ...planOf(c), teeth: {} } } }, sp, tree);
    expect(planOf(cleared)._steps).toBeUndefined();
    expect(planOf(cleared)._stepsDismissed).toBeUndefined();
    expect(cleared.steps['0']).toEqual([]);
  });

  it('writePlanStepCase puts the result into a draft, and removes the journey when it is empty', () => {
    const c = withAdded();
    const draft = structuredClone(c);
    writePlanStepCase(draft, removePlanStep(c, sp, tree, 'extraction@18,28'));
    expect(draft.steps['0']).toEqual([]);
    expect(planOf(draft)._steps!['extraction@18,28']).toBeUndefined();
  });

  it('reads and syncs the older records filed under the option id alone', () => {
    const c = caseOf(plan([['extraction', ['18', '28']]]), { steps: { '0': [tag('Extraction')] }, journey: setStepTeeth(undefined, 'p:0', 'Extraction', ['18', '28']) });
    const old = { ...c, widgets: { teethPlan: { ...planOf(c), _steps: { extraction: { stage: 'p:0', text: 'Extraction', teeth: ['18', '28'] } } } } } as CaseRecord;
    expect(planStepItems(old, sp, tree, 'en').map((x) => [x.optionId, x.added, x.memoryKey])).toEqual([['extraction', true, 'extraction']]);
    expect(syncPlanSteps(old, sp, tree)).toBe(old); // nothing to change, nothing rewritten
    // a tooth is taken off the plan: the step loses it (its wording was not the generated one, so it stays), and the record gets the new key
    const next = syncPlanSteps(retooth(old, (p) => applyPlanItem(p, ['18'], 'extraction', false, tree)), sp, tree);
    expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['28']);
    expect(next.steps['0']).toEqual([tag('Extraction')]);
    expect(planOf(next)._steps).toEqual({ 'extraction@28': { stage: 'p:0', text: 'Extraction', teeth: ['28'] } });
    // and a tooth planned later is not added to it
    const later = retooth(old, (p) => applyPlanItem(p, ['38'], 'extraction', true, tree));
    expect(syncPlanSteps(later, sp, tree)).toBe(later);
    expect(stageSteps(later, 'p:0')[0]!.teeth).toEqual(['18', '28']);
  });

  it('renames the step in the language and numbering it was written in', () => {
    const q = plan([['extraction', ['18', '28']]]);
    const palmer = (c: CaseRecord) => ({ ...c, widgets: { ...c.widgets, teeth: { formatVersion: 1, system: 'Palmer', dentition: 'permanent', teeth: {} } } }) as CaseRecord;
    let c = palmer(caseOf(q));
    c = applyPlanStep(c, sp, tree, planStepItems(c, sp, tree, 'ar')[0]!);
    expect(c.steps['0']).toEqual([tag('خلع: UR8, UL8')]);
    const next = syncPlanSteps(retooth(c, (p) => applyPlanItem(p, ['18'], 'extraction', false, tree)), sp, tree);
    expect(next.steps['0']).toEqual([tag('خلع: UL8')]);
    expect(stageSteps(next, 'p:0')[0]!.teeth).toEqual(['28']);
  });
});

describe('several steps of one treatment, told apart by their teeth', () => {
  const at = (c: CaseRecord, id = 'p:0') => stageSteps(c, id).map((x) => [x.text, x.status, x.teeth]);
  const addAll = (c: CaseRecord) => {
    const open = planStepItems(c, sp, tree, 'en').filter((x) => !x.added);
    return open.reduce((acc, s) => applyPlanStep(acc, sp, tree, s), c);
  };
  const plan44 = (over: Partial<CaseRecord> = {}) => addAll(caseOf(plan([['extraction', ['45', '44']]]), over));
  const planMore = (c: CaseRecord, teeth: string[]) => ({ ...c, widgets: { ...c.widgets, teethPlan: applyPlanItem(planOf(c), teeth, 'extraction', true, tree) } });

  it('teeth chosen together make one step; a tooth planned later makes its own, and the first one is unchanged', () => {
    const first = plan44();
    expect(at(first)).toEqual([['Extraction: 45, 44', 'planned', ['45', '44']]]);
    const later = planMore(first, ['16']);
    // the plan chart's commit runs the sync: it adds nothing
    const synced = syncPlanSteps(later, sp, tree);
    expect(at(synced)).toEqual([['Extraction: 45, 44', 'planned', ['45', '44']]]);
    const items = planStepItems(synced, sp, tree, 'en');
    expect(items.map((x) => [x.added, x.teeth, x.teethText])).toEqual([[true, ['45', '44'], '45, 44'], [false, ['16'], '16']]);
    const second = applyPlanStep(synced, sp, tree, items.find((x) => !x.added)!);
    expect(at(second)).toEqual([['Extraction: 45, 44', 'planned', ['45', '44']], ['Extraction: 16', 'planned', ['16']]]);
    expect(Object.keys(planOf(second)._steps!)).toEqual(['extraction@45,44', 'extraction@16']);
    // both are shown as added, each with its own key and teeth; nothing is left to suggest
    const shown = planStepItems(second, sp, tree, 'en');
    expect(shown.map((x) => [x.added, x.teethText, x.memoryKey])).toEqual([[true, '45, 44', 'extraction@45,44'], [true, '16', 'extraction@16']]);
  });

  it('ticking the first finishes 44 and 45 and leaves 16 planned', () => {
    // another step of the stage comes first, so the step of 16 is not the one being done next
    const synced = syncPlanSteps(planMore(plan44({ steps: { '0': [tag('Scaling')] } }), ['16']), sp, tree);
    const second = applyPlanStep(synced, sp, tree, planStepItems(synced, sp, tree, 'en').find((x) => !x.added)!);
    const ticked = { ...second, journey: cycleMark(second.journey, 'p:0', 'Extraction: 45, 44', 1) };
    const states = Object.fromEntries(toothJourney(ticked, deriveJourney(ticked, sp), tree).teeth.map((t) => [t.fdi, t.state]));
    expect(states).toEqual({ 16: 'planned', 44: 'done', 45: 'done' });
    // when nothing else is first in the stage, 16's step is the next one to do: the tooth is still only planned (nothing was done on it), never finished
    const bare = syncPlanSteps(planMore(plan44(), ['16']), sp, tree);
    const both = applyPlanStep(bare, sp, tree, planStepItems(bare, sp, tree, 'en').find((x) => !x.added)!);
    const tickedBare = { ...both, journey: cycleMark(both.journey, 'p:0', 'Extraction: 45, 44', 1) };
    expect(toothJourney(tickedBare, deriveJourney(tickedBare, sp), tree).teeth.find((t) => t.fdi === '16')!.state).toBe('planned');
    // a plan change afterwards forgets the ticked step's record, and leaves both steps as they are
    const after = syncPlanSteps(planMore(ticked, ['26']), sp, tree);
    expect(Object.keys(planOf(after)._steps!)).toEqual(['extraction@16']);
    expect(at(after).map((x) => x[2])).toEqual([[], ['45', '44'], ['16']]);
  });

  it('un-planning 45 turns the open step into "Extraction: 44"', () => {
    const second = addAll(syncPlanSteps(planMore(plan44(), ['16']), sp, tree));
    const less = syncPlanSteps({ ...second, widgets: { ...second.widgets, teethPlan: applyPlanItem(planOf(second), ['45'], 'extraction', false, tree) } }, sp, tree);
    expect(at(less)).toEqual([['Extraction: 44', 'planned', ['44']], ['Extraction: 16', 'planned', ['16']]]);
    expect(Object.keys(planOf(less)._steps!)).toEqual(['extraction@44', 'extraction@16']);
  });

  it('the older records and the new ones live side by side', () => {
    const c = caseOf(plan([['extraction', ['45', '44']]]), { steps: { '0': [tag('Extraction')] }, journey: setStepTeeth(undefined, 'p:0', 'Extraction', ['45', '44']) });
    const old = { ...c, widgets: { teethPlan: { ...planOf(c), _steps: { extraction: { stage: 'p:0', text: 'Extraction', teeth: ['45', '44'] } } } } } as CaseRecord;
    const more = addAll(planMore(old, ['16']));
    expect(at(more)).toEqual([['Extraction', 'planned', ['45', '44']], ['Extraction: 16', 'planned', ['16']]]);
    expect(Object.keys(planOf(more)._steps!)).toEqual(['extraction', 'extraction@16']);
    expect(planStepItems(more, sp, tree, 'en').map((x) => x.memoryKey)).toEqual(['extraction', 'extraction@16']);
  });

  it('keeps at most 120 records (the newest), when read and when written', () => {
    const all = ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28'];
    const keys: string[] = [];
    for (const a of all) {
      keys.push(`extraction@${a}`);
      for (const b of all) if (a < b) keys.push(`extraction@${a},${b}`);
    }
    expect(keys.length).toBeGreaterThan(125);
    const raw = Object.fromEntries(keys.map((k, i) => [k, { stage: 'p:0', text: `T${i}`, teeth: [] }]));
    const read = parseToothPlan({ formatVersion: 1, teeth: {}, _steps: raw }, tree)._steps!;
    expect(Object.keys(read)).toHaveLength(120);
    expect(Object.keys(read)[119]).toBe(keys[keys.length - 1]);
    expect(Object.keys(read)[0]).toBe(keys[keys.length - 120]);
    const planned = plan([['extraction', ['44']]]);
    const full = caseOf(planned, { widgets: { teethPlan: { ...planned, _steps: read } } as never });
    const more = applyPlanStep(full, sp, tree, planStepItems(full, sp, tree, 'en')[0]!);
    expect(Object.keys(planOf(more)._steps!)).toHaveLength(120);
    expect(Object.keys(planOf(more)._steps!).pop()).toBe('extraction@44');
  });

  it('refuses keys that are not an option, or an option with teeth', () => {
    const raw = {
      'extraction@44': { stage: 'p:0', text: 'A', teeth: [] },
      'extraction@4': { stage: 'p:0', text: 'B', teeth: [] },
      'extraction@44@45': { stage: 'p:0', text: 'C', teeth: [] },
      '@44': { stage: 'p:0', text: 'D', teeth: [] },
      'bad key@44': { stage: 'p:0', text: 'E', teeth: [] },
    };
    expect(Object.keys(parseToothPlan({ formatVersion: 1, teeth: {}, _steps: raw }, tree)._steps!)).toEqual(['extraction@44']);
  });
});

describe('a step that is ticked (or was left skipped by an older version) is closed: history, never joined by a tooth planned later', () => {
  const retooth = (c: CaseRecord, f: (p: ToothPlanData) => ToothPlanData) => ({ ...c, widgets: { ...c.widgets, teethPlan: f(planOf(c)) } });
  const states = (c: CaseRecord) => Object.fromEntries(toothJourney(c, deriveJourney(c, sp), tree).teeth.map((t) => [t.fdi, t.state]));
  /** The owner's case: "Extraction" was ticked for 11, 21, 22 (the chart remembers it, the older way), "Scaling" is still to do, and tooth 16 gets planned. */
  const ownersCase = (how: 'done' | 'skipped') => {
    const p = plan([['extraction', ['11', '21', '22']]]);
    let journey = setStepTeeth(undefined, 'p:0', 'Extraction', ['11', '21', '22']);
    journey = closeStep(journey, 'p:0', 'Extraction', how);
    const c = caseOf(p, { steps: { '0': [tag('Scaling'), tag('Extraction')] }, journey });
    const remembered = { ...c, widgets: { teethPlan: { ...p, _steps: { extraction: { stage: 'p:0', text: 'Extraction', teeth: ['11', '21', '22'] } } } } } as CaseRecord;
    return retooth(remembered, (q) => applyPlanItem(q, ['16'], 'extraction', true, tree));
  };

  for (const name of ['done', 'skipped'] as const) {
    it(`${name}: the step keeps its teeth, tooth 16 is only planned, and it gets its own open step`, () => {
      const planned = ownersCase(name);
      // the plan chart's commit: the closed step is left exactly as it is, and forgotten
      const synced = syncPlanSteps(planned, sp, tree);
      expect(stageSteps(synced, 'p:0').map((x) => [x.text, x.status, x.teeth])).toEqual([['Scaling', 'planned', []], ['Extraction', name === 'done' ? 'done' : 'skipped', ['11', '21', '22']]]);
      expect(planOf(synced)._steps).toBeUndefined();
      // the suggestion is for tooth 16 only
      const [s] = planStepSuggestions(synced, sp, tree, 'en');
      expect([s!.teeth, s!.teethText, s!.id]).toEqual([['16'], '16', 'extraction@16']);
      expect(states(synced)[16]).toBe('planned');
      // adding it makes a new open step linked to 16 alone; the ticked one is untouched
      const added = applyPlanStep(synced, sp, tree, s!);
      expect(stageSteps(added, 'p:0').map((x) => [x.text, x.status, x.teeth])).toEqual([
        ['Scaling', 'planned', []],
        ['Extraction', name === 'done' ? 'done' : 'skipped', ['11', '21', '22']],
        ['Extraction: 16', 'planned', ['16']],
      ]);
      expect(planOf(added)._steps).toEqual({ 'extraction@16': { stage: 'p:0', text: 'Extraction: 16', teeth: ['16'] } });
      const after = states(added);
      expect(after[16]).toBe('planned');
      if (name === 'done') expect([after[11], after[21], after[22]]).toEqual(['done', 'done', 'done']);
      // nothing is left to suggest, and the new step shows as added
      expect(planStepSuggestions(added, sp, tree, 'en')).toEqual([]);
      expect(planStepItems(added, sp, tree, 'en').map((x) => [x.added, x.teethText])).toEqual([[true, '16']]);
    });

    it(`${name}: applying the suggestion without the chart's commit having run first gives the same result`, () => {
      const planned = ownersCase(name);
      const [s] = planStepSuggestions(planned, sp, tree, 'en');
      expect(s!.teeth).toEqual(['16']);
      const added = applyPlanStep(planned, sp, tree, s!);
      expect(stageSteps(added, 'p:0')[1]!.teeth).toEqual(['11', '21', '22']);
      expect(stageSteps(added, 'p:0')[2]).toMatchObject({ text: 'Extraction: 16', status: 'planned', teeth: ['16'] });
    });
  }

  it('a step of the same wording that is closed is never reused: the wording gets a counter, each time, and stays unique', () => {
    const p = plan([['extraction', ['16']]]);
    let journey = setStepTeeth(undefined, 'p:0', 'Extraction: 16', []);
    journey = cycleMark(journey, 'p:0', 'Extraction: 16', 1);
    let c = caseOf(p, { steps: { '0': [tag('Extraction: 16')] }, journey });
    // 16 is held by no step (the closed step has no teeth linked), so it is offered; the plain wording is closed
    const first = applyPlanStep(c, sp, tree, planStepSuggestions(c, sp, tree, 'en')[0]!, 'p:0'); // the stage is named: a stage with only closed steps is not suggested
    expect(first.steps['0']!.map((x) => x.text)).toEqual(['Extraction: 16', 'Extraction: 16 (2)']);
    // tick that one too, forget its link, and ask again: the next counter
    let j2 = cycleMark(first.journey, 'p:0', 'Extraction: 16 (2)', 1);
    j2 = setStepTeeth(j2, 'p:0', 'Extraction: 16 (2)', []);
    c = { ...first, journey: j2, widgets: { teethPlan: { ...planOf(first), _steps: undefined } } } as CaseRecord;
    const second = applyPlanStep(c, sp, tree, planStepSuggestions(c, sp, tree, 'en')[0]!, 'p:0');
    expect(second.steps['0']!.map((x) => x.text)).toEqual(['Extraction: 16', 'Extraction: 16 (2)', 'Extraction: 16 (3)']);
    expect(new Set(second.steps['0']!.map((x) => x.text.toLowerCase())).size).toBe(3);
    expect(stageSteps(second, 'p:0').map((x) => x.status)).toEqual(['done', 'done', 'planned']);
  });

  it('an open step with the same wording is the same step (reused), a closed one is not', () => {
    const p = plan([['extraction', ['16']]]);
    const open = caseOf(p, { steps: { '0': [tag('extraction: 16')] } });
    const same = applyPlanStep(open, sp, tree, planStepSuggestions(open, sp, tree, 'en')[0]!);
    expect(same.steps['0']).toEqual([tag('extraction: 16')]);
    expect(stageSteps(same, 'p:0')[0]!.teeth).toEqual(['16']);
  });

  it('words the step with its teeth in the language and the numbering of the case', () => {
    const p = plan([['extraction', ['18', '28']], ['crown.zirconia', ['16']]]);
    const withSystem = (system: string) => caseOf(p, { widgets: { teethPlan: p, teeth: { formatVersion: 1, system, dentition: 'permanent', teeth: {} } } });
    const wordings = (c: CaseRecord, lang: 'en' | 'ar') => {
      const items = planStepItems(c, sp, tree, lang);
      const next = items.reduce((acc, x) => applyPlanStep(acc, sp, tree, x), c);
      return Object.values(next.steps).flat().map((x) => x.text).sort();
    };
    expect(wordings(withSystem('FDI'), 'en')).toEqual(['Crown · zirconia: 16', 'Extraction: 18, 28']);
    expect(wordings(withSystem('Universal'), 'en')).toEqual(['Crown · zirconia: 3', 'Extraction: 1, 16']);
    expect(wordings(withSystem('Palmer'), 'en')).toEqual(['Crown · zirconia: UR6', 'Extraction: UR8, UL8']);
    expect(wordings(withSystem('FDI'), 'ar')).toEqual(['تاج · زركون: 16', 'خلع: 18, 28']);
  });

  it('a step the dentist wrote himself for some of the teeth covers them: the suggestion is for the others only', () => {
    const p = plan([['extraction', ['18', '28', '38']]]);
    const c = caseOf(p, { steps: { '0': [tag('Extraction of the wisdom teeth')] }, journey: setStepTeeth(undefined, 'p:0', 'Extraction of the wisdom teeth', ['18', '28']) });
    const [s] = planStepSuggestions(c, sp, tree, 'en');
    expect([s!.teeth, s!.teethText, s!.id]).toEqual([['38'], '38', 'extraction@38']);
    const next = applyPlanStep(c, sp, tree, s!);
    expect(stageSteps(next, 'p:0').map((x) => [x.text, x.teeth])).toEqual([['Extraction of the wisdom teeth', ['18', '28']], ['Extraction: 38', ['38']]]);
  });

  it('one editor update, one undo: nothing here needs more than one write (the functions are pure and return one case)', () => {
    const planned = ownersCase('done');
    const [s] = planStepSuggestions(planned, sp, tree, 'en');
    const snapshot = JSON.stringify(planned);
    const added = applyPlanStep(planned, sp, tree, s!);
    expect(JSON.stringify(planned)).toBe(snapshot); // the input is never changed
    const draft = structuredClone(planned);
    writePlanStepCase(draft, applyPlanStep(draft, sp, tree, s!));
    expect(draft.steps).toEqual(added.steps);
    expect(draft.journey).toEqual(added.journey);
  });
});

describe('copies and unknown keys', () => {
  it('keeps the memory in a copy, because a copy keeps the steps and their teeth (and loses only the progress)', () => {
    const p = plan([['extraction', ['18']]]);
    let c = caseOf(p);
    c = applyPlanStep(c, sp, tree, sug(c)[0]!);
    c.journey = cycleMark(c.journey, 'p:0', 'Extraction: 18', 5);
    // what repo.duplicateCase does: widgets and steps cloned whole, the journey through journeyForCopy
    const copy: CaseRecord = { ...structuredClone(c), widgets: structuredClone(c.widgets) };
    writeJourney(copy, journeyForCopy(c.journey));
    expect(planOf(copy)._steps!['extraction@18']).toEqual({ stage: 'p:0', text: 'Extraction: 18', teeth: ['18'] });
    const step = deriveJourney(copy, sp).stages[0]!.steps[0]!;
    expect([step.text, step.status, step.teeth]).toEqual(['Extraction: 18', 'planned', ['18']]);
    expect(planStepItems(copy, sp, tree, 'en')[0]!.added).toBe(true);
    // and the copy can still take it out
    expect(removePlanStep(copy, sp, tree, 'extraction@18').steps['0']).toEqual([]);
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
    check(removePlanStep(c, sp, tree, 'extraction@18,28'));
  });

  it('reads a damaged memory without throwing', () => {
    const bad = { formatVersion: 1, teeth: { 16: { plan: ['crown'] } }, _steps: { crown: 5, 'bad key!': { stage: 'p:0', text: 'x' }, extraction: { stage: 'p:0', text: '  ' }, rct: { stage: 'p:0', text: 'Root canal', teeth: ['99', '16'] } }, _stepsDismissed: ['a', 3, 'a'] };
    const d = parseToothPlan(bad, tree);
    expect(d._steps).toEqual({ rct: { stage: 'p:0', text: 'Root canal', teeth: ['16'] } });
    expect(d._stepsDismissed).toEqual(['a']);
    expect(() => planStepItems(caseOf(bad as unknown as ToothPlanData), sp, tree, 'en')).not.toThrow();
  });
});

describe('steps for teeth that are a group are worded by the group, never tooth by tooth', () => {
  const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
  const UPPER = MOUTH.slice(0, 16);
  const full = () => caseOf(plan([['crown', MOUTH]]));
  const open = (c: CaseRecord, lang: 'en' | 'ar' = 'en') => planStepItems(c, sp, tree, lang).find((x) => !x.added)!;
  const retooth = (c: CaseRecord, f: (p: ToothPlanData) => ToothPlanData) => ({ ...c, widgets: { ...c.widgets, teethPlan: f(planOf(c)) } });

  it('words the suggestion and the new step "treatment: full mouth" (or the arch, or the quarter), in the language asked for', () => {
    expect(open(full()).teethText).toBe('full mouth');
    expect(open(caseOf(plan([['crown', UPPER]]))).teethText).toBe('upper arch');
    expect(open(caseOf(plan([['crown', ['18', '17', '16', '15', '14', '13', '12', '11']]]))).teethText).toBe('upper right');
    expect(open(full(), 'ar').teethText).toBe('الفم كامل');
    const c = full();
    const next = applyPlanStep(c, sp, tree, open(c));
    expect(next.steps['2']).toEqual([tag('Crown: full mouth')]);
    expect(applyPlanStep(c, sp, tree, open(c, 'ar')).steps['2']).toEqual([tag('تاج: الفم كامل')]);
  });

  it('keeps every key and every tooth link in FDI numbers: only the name has words', () => {
    const next = applyPlanStep(full(), sp, tree, open(full()));
    const [key] = Object.keys(planOf(next)._steps!);
    expect(key).toMatch(/^crown@\d\d(,\d\d)+$/);
    expect(planOf(next)._steps![key!]).toMatchObject({ text: 'Crown: full mouth', teeth: expect.arrayContaining(['18', '48']) });
    expect(stepTeethOf(next.journey, markKey('p:2', 'Crown: full mouth'))).toHaveLength(32);
  });

  it('teeth that are no group are still listed as numbers, as before', () => {
    const c = caseOf(plan([['crown', MOUTH.filter((f) => f !== '18')]]));
    expect(open(c).teethText.split(', ')).toHaveLength(31);
    expect(open(caseOf(plan([['extraction', ['18', '28']]]))).teethText).toBe('18, 28');
  });

  it('does not rename a step the plan made earlier with the numbers, nor a ticked one: only NEW steps get the words', () => {
    const old = `Crown: ${MOUTH.join(', ')}`;
    const made = applyPlanStep(full(), sp, tree, { ...open(full()), teethText: MOUTH.join(', ') });
    expect(made.steps['2']).toEqual([tag(old)]);
    // it still covers its teeth: nothing is suggested again, and the step is shown as added
    expect(planStepItems(made, sp, tree, 'en').map((x) => [x.added, x.teethText])).toEqual([[true, 'full mouth']]);
    expect(syncPlanSteps(made, sp, tree)).toBe(made);
    const ticked = { ...made, journey: cycleMark(made.journey, 'p:2', old, 1) };
    const shrunk = retooth(ticked, (p) => applyPlanItem(p, ['18'], 'crown', false, tree));
    expect(syncPlanSteps(shrunk, sp, tree).steps['2']!.map((x) => x.text)).toEqual([old]);
  });

  it('a tooth planned later still gets a step of its own, and never joins the full-mouth step', () => {
    const c0 = applyPlanStep(full(), sp, tree, open(full()));
    const c1 = retooth(c0, (p) => applyPlanItem(p, ['18'], 'crown', false, tree)); // the plan loses a tooth
    const synced = syncPlanSteps(c1, sp, tree);
    expect(synced.steps['2']![0]!.text).toMatch(/^Crown: 17, 16, 15/); // no longer a group: its numbers
    const back = retooth(synced, (p) => applyPlanItem(p, ['18'], 'crown', true, tree));
    const items = planStepItems(back, sp, tree, 'en');
    expect(items.map((x) => [x.added, x.teeth])).toEqual([[true, MOUTH.filter((f) => f !== '18').sort((a, b) => MOUTH.indexOf(a) - MOUTH.indexOf(b))], [false, ['18']]]);
    expect(applyPlanStep(back, sp, tree, items.find((x) => !x.added)!).steps['2']!.map((x) => x.text)).toEqual([expect.stringMatching(/^Crown: 17, 16/), 'Crown: 18']);
  });

  it('when a step named by words loses teeth its name follows (as "Extraction: 44, 45" became "Extraction: 44"), unless the dentist reworded it', () => {
    const c0 = applyPlanStep(full(), sp, tree, open(full()));
    const shrunk = syncPlanSteps(retooth(c0, (p) => applyPlanItem(p, ['18'], 'crown', false, tree)), sp, tree);
    expect(shrunk.steps['2']![0]!.text).toBe(`Crown: ${MOUTH.slice(1).join(', ')}`);
    expect(Object.keys(planOf(shrunk)._steps!)).toHaveLength(1);
    // reworded by hand: the dentist's words stay
    const mine = { ...c0, steps: { ...c0.steps, '2': [tag('Crown: whole arch work')] } };
    const kept = syncPlanSteps(retooth(mine, (p) => applyPlanItem(p, ['18'], 'crown', false, tree)), sp, tree);
    expect(kept.steps['2']!.map((x) => x.text)).toEqual(['Crown: whole arch work']);
    // a group that shrinks into another group is named by the new group
    const upper = applyPlanStep(caseOf(plan([['crown', UPPER.concat('36')]])), sp, tree, planStepItems(caseOf(plan([['crown', UPPER.concat('36')]])), sp, tree, 'en')[0]!);
    const toUpper = syncPlanSteps(retooth(upper, (p) => applyPlanItem(p, ['36'], 'crown', false, tree)), sp, tree);
    expect(toUpper.steps['2']!.map((x) => x.text)).toEqual(['Crown: upper arch']);
  });

  it('works in the other language too: an Arabic step "تاج: الفم كامل" follows its teeth', () => {
    const c0 = applyPlanStep(full(), sp, tree, open(full(), 'ar'));
    const shrunk = syncPlanSteps(retooth(c0, (p) => applyPlanItem(p, ['18'], 'crown', false, tree)), sp, tree);
    expect(shrunk.steps['2']![0]!.text).toBe(`تاج: ${MOUTH.slice(1).join(', ')}`);
  });

  it('the teeth of a step named by words are still read from the plan by option name', () => {
    const c = full();
    const widgets = { ...c.widgets, teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} } };
    expect(suggestStepTeeth('Crown: full mouth', { specialty: 'ortho', widgets }, tree).sort()).toEqual([...MOUTH].sort());
    expect(suggestStepTeeth('Wear guard: upper arch', { specialty: 'ortho', widgets }, tree)).toEqual([]);
  });
});
