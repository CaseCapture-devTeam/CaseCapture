import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { chartOf } from './cycle/cycle.testkit';
import { deriveDiagnosis } from './cycle/autoDiagnosis';
import { buildAppWords, localizeCase } from './appWords';
import { cycleMark, deriveJourney, markKey, setStepPhotos, setStepTeeth, stepPhotosOf, stepTeethOf } from './journey';
import { joinSteps, splitStep, type StepRef } from './planGroups';
import { planTreatments } from './planTreatments';

const tree = BUILTIN_TREE;
const sp = getSpecialty('prostho');
const ROW = 'Prosthesis type';
const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });
const withItems = (items: Array<[string, string[]]>): ToothPlanData => items.reduce((p, [item, teeth]) => applyPlanItem(p, teeth, item, true, tree), empty());
const ctxOf = (lang: 'en' | 'ar', system: 'FDI' | 'Universal' | 'Palmer' = 'FDI') => ({ lang, system, specialtyId: 'prostho', tree, dentition: 'permanent' as const, auto: { lang } });
const optsOf = (lang: 'en' | 'ar') => ({ lang, system: 'FDI' as const });
const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];

const c = (): CaseRecord => useEditor.getState().c!;
const tag = (text: string) => ({ text, hl: false });
const stepsOf = (x: CaseRecord) => deriveJourney(x, sp).stages.flatMap((s) => s.steps.map((st) => st.text));
const lines = (x: CaseRecord, label = ROW) => x.plan.find((r) => r.label === label)?.values ?? [];
const refOf = (x: CaseRecord, text: string): StepRef => ({ stageId: deriveJourney(x, sp).stages.find((s) => s.steps.some((st) => st.text === text))!.id, text });

beforeAll(async () => {
  await openUserDb('app-words-test');
});
afterAll(() => deleteUserDb('app-words-test'));
afterEach(async () => {
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

/** A fresh case in the editor, in the numbering the test asks for. */
function start(system?: 'Universal' | 'Palmer') {
  const base = blankCase(sp);
  if (system) base.widgets = { teeth: { formatVersion: 1, system, dentition: 'permanent', teeth: {} } };
  useEditor.setState({ c: base, photos: [], past: [], future: [], save: 'saved' });
}
/** Choose the treatments on the teeth the way the dentist does, with the app in `lang`; the case as the editor then holds it. */
function choose(lang: 'en' | 'ar', items: Array<[string, string[]]>, system?: 'Universal' | 'Palmer'): CaseRecord {
  start(system);
  commitPlanChart(withItems(items), ctxOf(lang, system));
  return c();
}
const words = (x: CaseRecord) => buildAppWords(x, tree);
const english = (x: CaseRecord) => localizeCase(x, tree, 'en');
const arabic = (x: CaseRecord) => localizeCase(x, tree, 'ar');

describe('the dictionary: what the app wrote in a step and a plan line', () => {
  it('a step and a line written in Arabic read as English, and the other way round (the same words the app writes in that language)', () => {
    const items: Array<[string, string[]]> = [['crown', ['14', '15', '16']], ['denture', ['11', '12']]];
    const ar = choose('ar', items);
    const en = choose('en', items);
    expect(stepsOf(ar)).toContain('تاج: 16');
    expect(stepsOf(en)).toContain('Crown: 16');
    expect(stepsOf(english(ar)).sort()).toEqual(stepsOf(en).sort());
    expect(stepsOf(arabic(en)).sort()).toEqual(stepsOf(ar).sort());
    expect(lines(english(ar)).sort()).toEqual(lines(en).sort());
    expect(lines(arabic(en)).sort()).toEqual(lines(ar).sort());
    const w = words(ar);
    expect(w.get('تاج: 16')).toEqual({ en: 'Crown: 16', ar: 'تاج: 16' });
    expect(w.say('تاج: 16', 'en')).toBe('Crown: 16');
    expect(w.say('تاج: 16', 'ar')).toBe('تاج: 16');
  });

  it('an older case that still holds the Arabic WITH diacritics (before 2026-11-28) reads the same: it still turns into English', () => {
    const ar = choose('ar', [['crown', ['16']]]);
    // the same case as an older device saved it: the app's Arabic word with a fatha on it
    const oldArabic = '\u062A\u064E\u0627\u062C: 16'; // تاج with a fatha on the ت, as older devices saved it
    const old = JSON.parse(JSON.stringify(ar).split('تاج: 16').join(oldArabic)) as typeof ar;
    const w = words(old);
    expect(w.say(oldArabic, 'en')).toBe('Crown: 16');
    expect(stepsOf(english(old))).toContain('Crown: 16');
  });

  it('teeth written in another numbering system stay the same numbers (digits are never translated)', () => {
    for (const system of ['Universal', 'Palmer'] as const) {
      const ar = choose('ar', [['crown', ['16', '26']]], system);
      const en = choose('en', [['crown', ['16', '26']]], system);
      expect(stepsOf(ar).every((t) => t.startsWith('تاج: '))).toBe(true);
      expect(stepsOf(english(ar)).sort()).toEqual(stepsOf(en).sort());
      expect(lines(arabic(en)).sort()).toEqual(lines(ar).sort());
    }
  });

  it('teeth written as the words of a group: full mouth, an arch, a quarter; the group words follow the language', () => {
    const groups: Array<[string[], string, string]> = [
      [MOUTH, 'Whitening: full mouth', 'تبييض: الفم كامل'],
      [MOUTH.slice(0, 16), 'Whitening: upper jaw', 'تبييض: الفك العلوي'],
      [['18', '17', '16', '15', '14', '13', '12', '11'], 'Whitening: upper right', 'تبييض: العلوي الأيمن'],
    ];
    for (const [teeth, en, ar] of groups) {
      const made = choose('ar', [['whitening', teeth]]);
      expect(stepsOf(made)).toEqual([ar]);
      expect(stepsOf(english(made))).toEqual([en]);
      expect(english(made).plan.flatMap((r) => r.values)).toEqual([en]); // the row is named after the treatment in the language of that moment
      expect(stepsOf(arabic(choose('en', [['whitening', teeth]])))).toEqual([ar]);
    }
  });

  it('a step that already existed in its stage carries a counter, and the counter stays', () => {
    const x = { ...blankCase(sp), steps: { '0': [tag('تاج: 16'), tag('تاج: 16 (2)'), tag('تاج: 16 (2) (2)')] } };
    const w = buildAppWords(x, tree);
    expect(w.say('تاج: 16 (2)', 'en')).toBe('Crown: 16 (2)');
    expect(w.say('تاج: 16 (2) (2)', 'en')).toBe('Crown: 16 (2) (2)');
    expect(buildAppWords({ ...x, steps: { '0': [tag('Crown: full mouth (3)')] } }, tree).say('Crown: full mouth (3)', 'ar')).toBe('تاج: الفم كامل (3)');
  });

  it('a counter belongs to steps only: a plan line or a finding with one is not the app\'s', () => {
    const x = { ...blankCase(sp), plan: [{ id: 'r', label: ROW, values: ['Crown: 16 (2)'] }], findings: [{ text: 'Caries: 16 (2)', flag: false }] };
    expect(buildAppWords(x, tree).size).toBe(0);
  });

  it('a name the app did not write is not in the dictionary: typed steps, reworded steps, other numbers', () => {
    const x = {
      ...blankCase(sp),
      steps: { '0': [tag('Crown for the front teeth'), tag('Crown: 16 + core'), tag('Crown: sixteen'), tag('Crown'), tag('Crown:16'), tag('crown: 16'), tag('تاج: ١٦')] },
      plan: [{ id: 'r', label: ROW, values: ['Zirconia crowns, shade A2', 'Crown 16'] }],
    };
    expect(buildAppWords(x, tree).size).toBe(0);
  });

  it("an option of the dentist's own has one name: it stays, and only the group words follow the language", () => {
    const own = { formatVersion: 1, teeth: { 16: { plan: ['custom1'] } }, labels: { custom1: { en: 'Night guard', ar: 'Night guard' } } };
    const x = { ...blankCase(sp), widgets: { teethPlan: own }, steps: { '0': [tag('Night guard: 16'), tag('Night guard: full mouth')] } };
    const w = buildAppWords(x, tree);
    expect(w.say('Night guard: 16', 'ar')).toBe('Night guard: 16');
    expect(w.say('Night guard: full mouth', 'ar')).toBe('Night guard: الفم كامل');
  });

  it("an option the chart names in both languages through its snapshot is read from the snapshot", () => {
    const own = { formatVersion: 1, teeth: { 16: { plan: ['custom1'] } }, labels: { custom1: { en: 'Night guard', ar: 'واقي ليلي' } } };
    const x = { ...blankCase(sp), widgets: { teethPlan: own }, steps: { '0': [tag('واقي ليلي: 16')] } };
    expect(buildAppWords(x, tree).say('واقي ليلي: 16', 'en')).toBe('Night guard: 16');
  });

  it('a split step and a joined step are read like any other', () => {
    const ar = choose('ar', [['crown', ['14', '15', '16']]]);
    // join the three per-tooth steps, then split the joined one again
    let x = joinSteps(ar, sp, tree, refOf(ar, 'تاج: 16'), refOf(ar, 'تاج: 15'), optsOf('ar'));
    x = joinSteps(x, sp, tree, refOf(x, stepsOf(x)[0]!), refOf(x, 'تاج: 14'), optsOf('ar'));
    expect(stepsOf(x)).toEqual(['تاج: 16, 15, 14']);
    expect(stepsOf(english(x))).toEqual(['Crown: 16, 15, 14']);
    const split = splitStep(x, sp, tree, refOf(x, 'تاج: 16, 15, 14'), 'each', optsOf('ar'));
    expect(stepsOf(split)).toEqual(['تاج: 16', 'تاج: 15', 'تاج: 14']);
    expect(stepsOf(english(split))).toEqual(['Crown: 16', 'Crown: 15', 'Crown: 14']);
    expect(lines(english(split))).toEqual(expect.arrayContaining(['Crown: 14', 'Crown: 15', 'Crown: 16']));
  });
});

describe('the dictionary: what the app wrote from the findings chart', () => {
  const chart = (teeth: Record<string, string[]>) => ({ teeth: chartOf(teeth) });
  const caseWith = (lang: 'en' | 'ar', teeth: Record<string, string[]>): CaseRecord => {
    const x = blankCase(getSpecialty('prostho'));
    x.widgets = chart(teeth);
    x.output = { ...x.output, lang };
    const items = deriveDiagnosis(x, getSpecialty('prostho'), tree, lang, { taught: {} });
    x.findings = items.map((i) => ({ text: i.text, flag: false }));
    x.problem = { '0': items.map((i) => tag(i.text)) };
    return x;
  };
  const many = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12'].map((f) => [f, ['missing']]));
  const cases: Array<[string, Record<string, string[]>]> = [
    ['numbers', { '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] }],
    ['a count', many],
    ['a group', Object.fromEntries(MOUTH.map((f) => [f, ['wear.erosion']]))],
  ];
  it.each(cases)('findings and problem chips with %s read in the other language exactly like the app writes them there', (_name, teeth) => {
    const ar = caseWith('ar', teeth);
    const en = caseWith('en', teeth);
    expect(english(ar).findings.map((f) => f.text)).toEqual(en.findings.map((f) => f.text));
    expect(english(ar).problem['0']!.map((t) => t.text)).toEqual(en.problem['0']!.map((t) => t.text));
    expect(arabic(en).findings.map((f) => f.text)).toEqual(ar.findings.map((f) => f.text));
  });

  it('reads the plain names ("Calculus: 16") and the older path wording ("Pocket · calculus: 16") in the other language, each as the app wrote it', () => {
    const ar = caseWith('ar', { '16': ['periodontal.calculus'] });
    const en = caseWith('en', { '16': ['periodontal.calculus'] });
    expect(en.findings.map((f) => f.text)).toEqual(['Calculus: 16']);
    expect(arabic(en).findings.map((f) => f.text)).toEqual(ar.findings.map((f) => f.text));
    expect(english(ar).findings.map((f) => f.text)).toEqual(['Calculus: 16']);
    // a case saved before the plain names: its chips say the path, and still read in Arabic (nothing is lost or doubled)
    const older = { ...en, findings: [{ text: 'Pocket · calculus: 16', flag: false }], problem: { '0': [tag('Pocket · calculus: 16')] } };
    expect(arabic(older).findings.map((f) => f.text)).toEqual(['جيب لثوي · جير: 16']);
    expect(arabic(older).problem['0']!.map((t) => t.text)).toEqual(['جيب لثوي · جير: 16']);
  });

  it('keeps a finding the dentist typed, and a finding the dentist reworded', () => {
    const ar = caseWith('ar', { '16': ['caries.deep'] });
    ar.findings = [...ar.findings, { text: 'Pain on biting', flag: true }, { text: 'تسوس عميق في الستة العلوي', flag: false }];
    const out = english(ar);
    expect(out.findings.map((f) => f.text)).toEqual(['Caries · deep: 16', 'Pain on biting', 'تسوس عميق في الستة العلوي']);
    expect(out.findings[1]!.flag).toBe(true);
  });
});

describe('localizeCase: a copy in one language, nothing stored is changed', () => {
  it('returns the same object when there is nothing to do, and never changes its input', () => {
    const typed = { ...blankCase(sp), steps: { '0': [tag('Scaling')] }, findings: [{ text: 'Pain', flag: false }] };
    expect(localizeCase(typed, tree, 'ar')).toBe(typed);
    const en = choose('en', [['crown', ['14', '15']]]);
    expect(localizeCase(en, tree, 'en')).toBe(en);
    const before = JSON.stringify(en);
    const out = arabic(en);
    expect(out).not.toBe(en);
    expect(JSON.stringify(en)).toBe(before);
  });

  it('the tick and its date, the step photos and the step teeth follow the renamed step', () => {
    const ar = choose('ar', [['crown', ['14', '15']]]);
    const ref = refOf(ar, 'تاج: 15');
    let j = cycleMark(ar.journey, ref.stageId, ref.text, 1_700_000_000_000);
    j = setStepPhotos(j, ref.stageId, ref.text, [{ id: 'p1', role: 'after' }]);
    j = setStepTeeth(j, ref.stageId, ref.text, ['16', '15']);
    const x: CaseRecord = { ...ar, journey: j };
    const out = english(x);
    const step = deriveJourney(out, sp).stages.flatMap((s) => s.steps).find((s) => s.text === 'Crown: 15')!;
    expect(step).toMatchObject({ status: 'done', doneAt: 1_700_000_000_000, teeth: ['16', '15'] });
    expect(step.photos).toEqual([{ id: 'p1', role: 'after' }]);
    // nothing is left under the old name
    expect(out.journey!.marks![markKey(ref.stageId, 'تاج: 15')]).toBeUndefined();
    expect(stepPhotosOf(out.journey, `${ref.stageId}|crown: 15`)).toHaveLength(1);
    expect(stepTeethOf(out.journey, `${ref.stageId}|crown: 15`)).toEqual(['16', '15']);
    // the saved case is untouched
    expect(x.journey!.marks![markKey(ref.stageId, 'تاج: 15')]).toMatchObject({ s: 'done' });
  });

  it("the chart's records and the plan lines' memory stay consistent: the app's own functions still link every step to its treatment and line", () => {
    const ar = choose('ar', [['crown', ['14', '15', '16']]]);
    const out = english(ar);
    const plan = parseToothPlan(out.widgets.teethPlan, tree);
    expect(Object.values(plan._steps ?? {}).map((r) => r.text).sort()).toEqual(['Crown: 14', 'Crown: 15', 'Crown: 16']);
    expect(Object.values(plan._applied ?? {}).sort()).toEqual(['Crown: 14', 'Crown: 15', 'Crown: 16']);
    const [t] = planTreatments(out, sp, tree, optsOf('en'));
    expect(t!.groups.map((g) => g.label)).toEqual(['Crown: 16', 'Crown: 15', 'Crown: 14']);
    expect(t!.groups.every((g) => g.steps.length === 1 && g.steps[0]!.text === g.label && g.line?.text === g.label)).toBe(true);
    // the saved case still holds Arabic
    expect(Object.values(parseToothPlan(ar.widgets.teethPlan, tree)._steps ?? {}).every((r) => r.text.startsWith('تاج'))).toBe(true);
  });

  it('the reasons filed under a plan line follow it', () => {
    const ar = choose('ar', [['crown', ['14']]]);
    const text = lines(ar)[0]!;
    const x: CaseRecord = { ...ar, justify: { ...ar.justify, [justifyKey(ROW, text)]: 'فتحة في الحافة' } };
    const out = english(x);
    expect(out.justify[justifyKey(ROW, 'Crown: 14')]).toBe('فتحة في الحافة');
    expect(out.justify[justifyKey(ROW, text)]).toBeUndefined();
    expect(x.justify[justifyKey(ROW, text)]).toBe('فتحة في الحافة');
  });

  it('never makes two equal chips in one list: the one whose translation is already there stays as it is', () => {
    const x = { ...blankCase(sp), steps: { '0': [tag('تاج: 16'), tag('Crown: 16'), tag('تاج: 15')] } };
    const out = localizeCase(x, tree, 'en');
    expect(out.steps['0']!.map((t) => t.text)).toEqual(['تاج: 16', 'Crown: 16', 'Crown: 15']);
    const f = { ...blankCase(sp), findings: [{ text: 'مفقود: 16', flag: false }, { text: 'Missing: 16', flag: false }] };
    expect(localizeCase(f, tree, 'en').findings.map((t) => t.text)).toEqual(['مفقود: 16', 'Missing: 16']);
  });

  it('the photos of a typed chip are filed under its words, and follow when the words are translated', () => {
    const x: CaseRecord = { ...blankCase(sp), findings: [{ text: 'مفقود: 16', flag: false }], pointPhotos: { v: 1, points: { 'c:مفقود: 16': [{ id: 'p1' }] } } };
    const out = localizeCase(x, tree, 'en');
    expect(out.pointPhotos!.points).toEqual({ 'c:missing: 16': [{ id: 'p1' }] });
    expect(x.pointPhotos!.points['c:مفقود: 16']).toBeDefined();
  });

  it('the choice of finding or problem for a typed chip follows when the words are translated', () => {
    const x: CaseRecord = { ...blankCase(sp), findings: [{ text: 'مفقود: 16', flag: false }], pointKinds: { v: 1, k: { 'c:مفقود: 16': 'f' } } };
    const out = localizeCase(x, tree, 'en');
    expect(out.pointKinds!.k).toEqual({ 'c:missing: 16': 'f' });
    expect(x.pointKinds!.k['c:مفقود: 16']).toBe('f');
  });

  it('the steps that were said to be for a typed chip follow it when the words are translated', () => {
    const x: CaseRecord = { ...blankCase(sp), findings: [{ text: 'مفقود: 16', flag: false }], steps: { '0': [{ text: 'Implant', hl: false }] }, journey: { v: 1, for: { [markKey('p:0', 'Implant')]: ['c:مفقود: 16', 'c:bruxism'] } } };
    const out = localizeCase(x, tree, 'en');
    expect(out.journey!.for).toEqual({ [markKey('p:0', 'Implant')]: ['c:missing: 16', 'c:bruxism'] });
    expect(x.journey!.for![markKey('p:0', 'Implant')]![0]).toBe('c:مفقود: 16');
  });

  it('opening a case in the other language never writes to it: the editor case and its updatedAt stay as they are', () => {
    const ar = choose('ar', [['crown', ['14', '15']]]);
    const stamp = ar.updatedAt;
    const before = JSON.stringify(c());
    const out = english(c());
    expect(out).not.toBe(c());
    expect(c().updatedAt).toBe(stamp);
    expect(JSON.stringify(c())).toBe(before);
  });
});
