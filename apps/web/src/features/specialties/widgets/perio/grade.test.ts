import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { PERIO_NORMS } from '../norms.perio';
import { providedType, readContextFor, toolOf } from '../registry';
import type { ReadContext } from '../schema';
import { gradeModifiers, PERIO_INPUTS, proposeExtent, proposeGrade } from './grade';
import { hasPerioData, parsePerioChart, setBoneLoss, setChoice, setPlaqueWholeMouth, setTeethLost, type PerioChartData } from './model';
import { assessPerio, perioSuggestions } from './staging';
import { summarizePerio } from './summary';
import { summaryRows, summaryTable } from './table';

const flat = (n: number | null) => Array<number | null>(6).fill(n);
const chart = (teeth: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}): PerioChartData => parsePerioChart({ formatVersion: 1, teeth, ...extra });
const ctxFor = (age: string | undefined, medical?: Record<string, unknown>, gender = 'male'): ReadContext =>
  readContextFor({ patient: { name: '', age: age ?? '', dob: '', gender, cc: '', fileNo: '' } as never, widgets: medical ? { medicalRisk: medical } : {} });
const bone = (pct: number | undefined, extra: Record<string, unknown> = {}) => parsePerioChart({ formatVersion: 1, teeth: {}, boneLossPct: pct, ...extra });

describe('grade from bone loss and age (Tonetti, Greenwell & Kornman 2018): the cut-offs are 0.25 and 1.0', () => {
  const grade = (pct: number, age: number) => proposeGrade(bone(pct), ctxFor(String(age)));

  it('below 0.25 is Grade A; 0.25 up to and including 1.0 is Grade B; above 1.0 is Grade C', () => {
    expect(PERIO_NORMS.gradeRatio).toEqual({ A: 0.25, C: 1.0 });
    expect(grade(14, 60).suggested?.value).toBe('A'); // 0.233
    expect(grade(15, 60).suggested?.value).toBe('B'); // exactly 0.25
    expect(grade(30, 60).suggested?.value).toBe('B'); // 0.5
    expect(grade(60, 60).suggested?.value).toBe('B'); // exactly 1.0
    expect(grade(61, 60).suggested?.value).toBe('C'); // 1.017
    expect(grade(80, 40).suggested?.value).toBe('C');
    expect(grade(0, 50).suggested?.value).toBe('A');
  });

  it('is compared unrounded, so a ratio that rounds to 0.25 but is below it stays Grade A', () => {
    // 24.9 cannot be typed (whole percent), so use an age that gives 0.2496: 24 / 96.15
    const r = proposeGrade(bone(24), ctxFor('96.2'));
    expect(r.ratio).toBe(0.25); // shown rounded
    expect(r.suggested?.value).toBe('A'); // 24 / 96.2 = 0.2494
    expect(grade(25, 100).suggested?.value).toBe('B'); // exactly 0.25
  });

  it('says why, in both languages, and the ratio shown has two decimals', () => {
    const r = grade(30, 60);
    expect(r.ratio).toBe(0.5);
    expect(r.suggested?.reason.en).toBe('bone loss 30% ÷ age 60 = 0.5 (0.25 to 1.0: Grade B)');
    expect(r.suggested?.reason.ar).toContain('30%');
    expect(r.suggested?.reason.ar).toContain('Grade B');
  });

  it('names what is missing and suggests nothing: bone loss, the patient’s age, or no patient at all', () => {
    expect(proposeGrade(bone(undefined), ctxFor('60')).suggested).toBeUndefined();
    expect(proposeGrade(bone(undefined), ctxFor('60')).missing.map((m) => m.en)).toEqual(['Radiographic bone loss (% of root length)']);
    expect(proposeGrade(bone(40), ctxFor(undefined)).missing.map((m) => m.en)).toEqual(['Patient age (on the case)']);
    expect(proposeGrade(bone(40), undefined).missing.map((m) => m.en)).toEqual(['Patient age (on the case)']);
    expect(proposeGrade(bone(undefined), undefined).missing).toHaveLength(2);
    expect(proposeGrade(bone(40), ctxFor('0')).suggested).toBeUndefined();
  });
});

describe('the risk modifiers raise the grade, read from the Medical risk record or from the chart’s own entry', () => {
  const g = (pct: number, age: number, extra: Record<string, unknown>, medical?: Record<string, unknown>) => proposeGrade(bone(pct, extra), ctxFor(String(age), medical));

  it('the chart’s own selectors: under 10 a day = B, 10 or more = C, controlled diabetes = B, uncontrolled = C; the higher wins', () => {
    expect(g(10, 60, { smoking: 'light' }).suggested?.value).toBe('B');
    expect(g(10, 60, { smoking: 'heavy' }).suggested?.value).toBe('C');
    expect(g(10, 60, { diabetes: 'controlled' }).suggested?.value).toBe('B');
    expect(g(10, 60, { diabetes: 'uncontrolled' }).suggested?.value).toBe('C');
    expect(g(10, 60, { smoking: 'light', diabetes: 'uncontrolled' }).suggested?.value).toBe('C');
    expect(g(10, 60, { smoking: 'none', diabetes: 'none' }).suggested?.value).toBe('A');
  });

  it('a modifier never lowers a grade', () => {
    expect(g(80, 40, { smoking: 'light' }).suggested?.value).toBe('C');
    expect(g(30, 60, { smoking: 'light' }).suggested?.value).toBe('B');
  });

  it('smoking and HbA1c come from the Medical risk record through typed inputs when the chart has no entry of its own', () => {
    expect(g(10, 60, {}, { conditions: ['smoking'] }).suggested?.value).toBe('B');
    expect(g(10, 60, {}, { conditions: ['smoking'] }).suggested?.reason.en).toContain('smoker in the Medical risk record');
    expect(g(10, 60, {}, { conditions: ['hypertension'] }).suggested?.value).toBe('A');
    // diabetes: HbA1c under 7 is B, 7.0 and over is C, none recorded is at least B
    expect(g(10, 60, {}, { conditions: ['diabetes'], hba1c: 6.9 }).suggested?.value).toBe('B');
    expect(g(10, 60, {}, { conditions: ['diabetes'], hba1c: 7.0 }).suggested?.value).toBe('C');
    expect(g(10, 60, {}, { conditions: ['diabetes'], hba1c: 9.4 }).suggested?.value).toBe('C');
    expect(g(10, 60, {}, { conditions: ['diabetes'] }).suggested?.value).toBe('B');
    expect(g(10, 60, {}, { conditions: ['diabetes'] }).suggested?.reason.en).toContain('HbA1c not recorded');
    // an HbA1c without the diabetes condition is not read as diabetes
    expect(g(10, 60, {}, { hba1c: 9.4 }).suggested?.value).toBe('A');
    // smoker AND diabetic with a high HbA1c
    expect(g(10, 60, {}, { conditions: ['smoking', 'diabetes'], hba1c: 8 }).suggested?.value).toBe('C');
  });

  it('the chart’s own entry wins over the Medical risk record (it knows the number of cigarettes)', () => {
    expect(g(10, 60, { smoking: 'none' }, { conditions: ['smoking'] }).suggested?.value).toBe('A');
    expect(g(10, 60, { smoking: 'heavy' }, { conditions: ['smoking'] }).suggested?.value).toBe('C');
    expect(gradeModifiers({ diabetes: 'controlled' }, ctxFor('60', { conditions: ['diabetes'], hba1c: 10 })).map((m) => m.grade)).toEqual(['B']);
  });

  it('works with no reading context at all: only the chart’s own entries count', () => {
    expect(gradeModifiers({ smoking: 'heavy' }, undefined).map((m) => m.grade)).toEqual(['C']);
    expect(gradeModifiers({}, undefined)).toEqual([]);
  });

  it('says in the reason that a modifier raised the grade', () => {
    expect(g(10, 60, { smoking: 'heavy' }).suggested?.reason.en).toBe('bone loss 10% ÷ age 60 = 0.17 (below 0.25: Grade A); raised by smoking 10 or more a day');
  });

  it('the inputs it asks of the Medical risk tool exist, with the types it says', () => {
    const med = toolOf('medicalRisk')!;
    for (const ref of Object.values(PERIO_INPUTS)) {
      expect(ref.tool).toBe('medicalRisk');
      expect(providedType(med, ref.key), ref.key).toBe(ref.type);
      expect(ref.optional).toBe(true);
    }
  });
});

describe('extent: localized, generalized or a molar / incisor pattern', () => {
  const teeth28 = (n: number) => ['17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37'].slice(0, n);
  const extentOf = (pocket: string[], probed: string[]) => {
    const t: Record<string, Record<string, unknown>> = {};
    for (const f of probed) t[f] = { pd: flat(pocket.includes(f) ? 5 : 2) };
    const d = chart(t);
    return proposeExtent(summarizePerio(d, probed));
  };

  it('nothing is suggested without a pocket of 4 mm or more', () => {
    expect(extentOf([], teeth28(10)).suggested).toBeUndefined();
  });

  it('localized below 30% of the probed teeth, generalized from 30%', () => {
    const probed = ['15', '14', '13', '12', '24', '25', '34', '35', '44', '45']; // premolars and canines, lateral: not a molar / incisor set
    const a = extentOf(['15', '14'], probed);
    expect(a.suggested?.value).toBe('localized');
    expect(a.suggested?.reason.en).toBe('pockets of 4 mm or more on 2 of 10 probed teeth (20%, the line is 30%)');
    expect(extentOf(['15', '14', '13'], probed).suggested?.value).toBe('generalized'); // exactly 30%
    expect(extentOf(['15', '14', '13', '12', '24'], probed).suggested?.value).toBe('generalized');
    expect(extentOf(['15', '14', '24'], ['15', '14', '24', '25', '34', '35', '44', '45', '12', '13', '33']).suggested?.value).toBe('localized'); // 3 of 11 = 27%
  });

  it('molar / incisor pattern: only first molars and incisors, at least one of each', () => {
    const probed = ['16', '26', '36', '46', '11', '21', '15', '24', '34', '45'];
    expect(extentOf(['16', '11'], probed).suggested?.value).toBe('molarIncisor');
    expect(extentOf(['16', '36', '11', '21', '31'], probed).suggested?.value).toBe('molarIncisor');
    expect(extentOf(['16', '26'], probed).suggested?.value).toBe('localized'); // molars only
    expect(extentOf(['11', '21'], probed).suggested?.value).toBe('localized'); // incisors only
    expect(extentOf(['16', '11', '15'], probed).suggested?.value).toBe('generalized'); // a premolar is also involved: no pattern, and 3 of 10 teeth is 30%
    expect(extentOf(['16', '15'], probed).suggested?.value).toBe('localized'); // 2 of 10
  });
});

describe('the chart keeps what the dentist confirmed, and nothing else is stored as a suggestion', () => {
  it('reads, keeps and clears bone loss, teeth lost, the grade and the extent; drops what is not valid', () => {
    const d = parsePerioChart({
      formatVersion: 1,
      teeth: {},
      boneLossPct: '35',
      teethLost: 3,
      grade: { value: 'C', decision: 'overridden', suggested: 'B' },
      extentPattern: 'generalized',
      keep: 'me',
    });
    expect(d.boneLossPct).toBe(35);
    expect(d.teethLost).toBe(3);
    expect(d.grade).toEqual({ value: 'C', decision: 'overridden', suggested: 'B' });
    expect(d.extentPattern).toEqual({ value: 'generalized', decision: 'chosen' });
    expect(d.keep).toBe('me');
    expect(hasPerioData({ boneLossPct: 20 })).toBe(true);
    expect(hasPerioData({ grade: { value: 'A' } })).toBe(true);
    for (const junk of [{ boneLossPct: 101 }, { boneLossPct: -1 }, { boneLossPct: 'x' }, { teethLost: 33 }, { grade: { value: 'D' } }, { grade: 'B?' }, { extentPattern: 5 }]) {
      const p = parsePerioChart(junk);
      expect(p.boneLossPct).toBeUndefined();
      expect(p.teethLost).toBeUndefined();
      expect(p.grade).toBeUndefined();
      expect(p.extentPattern).toBeUndefined();
      expect(hasPerioData(junk)).toBe(false);
    }
    // a suggested value that is not an option is dropped, a decision of "chosen" never carries one
    expect(parsePerioChart({ grade: { value: 'B', decision: 'accepted', suggested: 'Z' } }).grade).toEqual({ value: 'B', decision: 'accepted' });
    expect(parsePerioChart({ grade: { value: 'B', decision: 'chosen', suggested: 'A' } }).grade).toEqual({ value: 'B', decision: 'chosen' });

    let e = setBoneLoss(chart({}), 42.4);
    expect(e.boneLossPct).toBe(42);
    expect(setBoneLoss(e, 400).boneLossPct).toBe(100);
    expect(setBoneLoss(e, undefined).boneLossPct).toBeUndefined();
    e = setTeethLost(e, 2);
    expect(e.teethLost).toBe(2);
    expect(setTeethLost(e, undefined).teethLost).toBeUndefined();
    expect(setChoice(e, 'grade', { value: 'A', decision: 'chosen' }).grade?.value).toBe('A');
    expect(setChoice(setChoice(e, 'grade', { value: 'A', decision: 'chosen' }), 'grade', undefined).grade).toBeUndefined();
    // an old chart without the new keys is unchanged
    const old = parsePerioChart({ formatVersion: 1, teeth: { '16': { pd: [3, 3, 3, 3, 3, 3] } }, smoking: 'light' });
    expect(Object.keys(old).sort()).toEqual(['formatVersion', 'smoking', 'teeth']);
  });
});

describe('teeth lost to periodontitis in the stage', () => {
  const met = (extra: Record<string, unknown> = {}) => chart({ '16': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 } }, extra);
  const teeth = ['16', '26'];

  it('1 to 4 teeth lost lifts the stage to at least III; 5 or more is listed as a Stage IV factor but never sets Stage IV', () => {
    expect(assessPerio(met(), teeth).stage).toMatchObject({ state: 'derived', stage: 2 });
    const one = assessPerio(met({ teethLost: 1 }), teeth);
    expect(one.stage).toMatchObject({ state: 'derived', stage: 3 });
    expect(one.stage.factors.map((f) => f.key)).toEqual(['toothLoss']);
    expect(one.stage.factors[0].text.en).toBe('1 tooth lost to periodontitis (Stage III complexity factor)');
    expect(assessPerio(met({ teethLost: 4 }), teeth).stage.stage).toBe(3);
    const five = assessPerio(met({ teethLost: 5 }), teeth);
    expect(five.stage.stage).toBe(3);
    expect(five.stage.factors[0].text.en).toContain('a Stage IV complexity factor');
    expect(five.stage.factors[0].text.ar).toContain('المرحلة IV');
    expect(assessPerio(met({ teethLost: 0 }), teeth).stage.stage).toBe(2);
  });

  it('is listed even when the stage cannot be set (no recession), like the other factors', () => {
    const d = chart({ '16': { pd: [3, 6, 3, 3, 3, 3] }, '26': { pd: [3, 5, 3, 3, 3, 3] } }, { teethLost: 2 });
    const a = assessPerio(d, teeth);
    expect(a.stage.state).toBe('needsData');
    expect(a.stage.factors.map((f) => f.key)).toContain('toothLoss');
  });
});

describe('full-mouth scores, the rows of the slide and the chips', () => {
  const teeth = ['16', '26', '36', '46'];
  const base = { '16': { pd: [3, 4, 3, 3, 3, 3], bop: [0, 1], plaque: true, recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '36': { pd: flat(2), plaque: true, recB: 0, recL: 0 }, '46': { pd: flat(2), recB: 0, recL: 0 } };

  it('the plaque score is the share of the charted teeth marked with plaque, and absent when none is marked', () => {
    expect(summarizePerio(chart(base), teeth).plaquePct).toBe(50);
    expect(summarizePerio(chart({ ...base, '46': { pd: flat(2), plaque: true, recB: 0, recL: 0 } }), teeth).plaquePct).toBe(75);
    expect(summarizePerio(chart({ '16': { pd: flat(2) } }), ['16']).plaquePct).toBeNull();
    expect(summarizePerio(chart({ '16': { pd: flat(2), plaque: true } }), ['16', '26', '36']).plaquePct).toBe(33.33);
    // the bleeding score is the existing share of probed sites
    expect(summarizePerio(chart(base), teeth).bopPct).toBe(8.33); // 2 of 24 sites
  });

  it('an old chart (no confirmation) prints a count of marked teeth, never a full-mouth score; the score appears only once the dentist confirms the whole mouth', () => {
    const rowsOf = (extra: Record<string, unknown>, lang: 'en' | 'ar' = 'en') => summaryTable(summaryRows(chart(base, extra), teeth, 'FDI', ctxFor('60')), lang).rows.map((r) => [r[0], typeof r[1] === 'string' ? r[1] : r[1].text]);
    const old = rowsOf({});
    expect(old.map((r) => r[0])).not.toContain('Full-mouth plaque score');
    expect(old).toContainEqual(['Teeth marked with plaque', '2']);
    expect(rowsOf({}, 'ar').map((r) => r[0])).not.toContain('نسبة اللويحة في الفم كله');
    const confirmed = rowsOf({ plaqueWholeMouth: true });
    expect(confirmed).toContainEqual(['Full-mouth plaque score', '50% (2 of 4 teeth)']);
    // confirmed and nothing marked: the whole mouth was looked at and is clean, 0%
    expect(summaryTable(summaryRows(chart({ '16': { pd: flat(2), recB: 0, recL: 0 } }, { plaqueWholeMouth: true }), ['16'], 'FDI', ctxFor('60')), 'en').rows.map((r) => [r[0], typeof r[1] === 'string' ? r[1] : r[1].text])).toContainEqual(['Full-mouth plaque score', '0% (0 of 1 teeth)']);
  });

  it('the confirmation is kept through a load and a save, and clearing it removes the key', () => {
    expect(parsePerioChart({ formatVersion: 1, teeth: {}, plaqueWholeMouth: true }).plaqueWholeMouth).toBe(true);
    expect(parsePerioChart({ formatVersion: 1, teeth: {}, plaqueWholeMouth: 'yes' }).plaqueWholeMouth).toBeUndefined();
    expect('plaqueWholeMouth' in setPlaqueWholeMouth(setPlaqueWholeMouth(parsePerioChart({}), true), false)).toBe(false);
  });

  it('prints the plaque score, the bone loss, the teeth lost and, once confirmed, the grade and the extent', () => {
    const d = chart(base, { plaqueWholeMouth: true, boneLossPct: 30, teethLost: 2, grade: { value: 'B', decision: 'accepted', suggested: 'B' }, extentPattern: { value: 'localized', decision: 'chosen' } });
    const ctx = ctxFor('60');
    const rows = summaryRows(d, teeth, 'FDI', ctx);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.plaquePct.value.en).toBe('50% (2 of 4 teeth)');
    expect(by.boneLoss.value.en).toBe('30% of the root length');
    expect(by.teethLost.value.en).toBe('2');
    expect(by.teethLost.flag).toBe(true);
    expect(by.grade.value.en).toBe('Grade B: moderate progression (bone loss ÷ age = 0.5)');
    expect(by.extentPattern.value.en).toBe('Localized (fewer than 30% of teeth)');
    expect(by.grade.flag).toBe(false);
    const table = summaryTable(rows, 'ar');
    expect(table.rows.map((r) => r[0])).toContain('نسبة اللويحة في الفم كله');
    expect(JSON.stringify(table.rows)).toContain('الامتداد والتوزع');
    // without the patient (age) the grade still prints, without the ratio
    expect(summaryRows(d, teeth, 'FDI').find((r) => r.key === 'grade')!.value.en).toBe('Grade B: moderate progression');
    // a suggestion that was not confirmed is never printed
    const unconfirmed = summaryRows(chart(base, { boneLossPct: 90 }), teeth, 'FDI', ctx);
    expect(unconfirmed.some((r) => r.key === 'grade' && /Grade [ABC]:/.test(r.value.en))).toBe(false);
    expect(JSON.stringify(unconfirmed)).not.toContain('Grade C: rapid');
  });

  it('a confirmed grade gives its chip; the unconfirmed modifier chip is replaced by it; the confirmed extent chooses the plan chip', () => {
    const c = blankCase(getSpecialty('perio'));
    const withGrade = chart(base, { smoking: 'light', grade: { value: 'C', decision: 'overridden', suggested: 'B' } });
    const text = (d: PerioChartData) => perioSuggestions(d, teeth, 'perio', ctxFor('60')).map((s) => `${s.target}|${s.text}`);
    expect(text(withGrade)).toContain('problem|Grade C');
    expect(text(withGrade)).not.toContain('problem|Grade B');
    expect(text(chart(base, { smoking: 'light' }))).toContain('problem|Grade B'); // before the dentist confirms: the modifier chip, as before
    // the plan chip follows the confirmed extent (a stage is derived on this chart)
    expect(text(chart(base, { extentPattern: { value: 'generalized', decision: 'chosen' } }))).toContain('plan|Generalized Stage II');
    expect(text(chart(base, { extentPattern: { value: 'localized', decision: 'chosen' } }))).toContain('plan|Localized Stage II');
    expect(text(chart(base, { extentPattern: { value: 'molarIncisor', decision: 'chosen' } })).filter((t) => t.startsWith('plan|') && /Stage/.test(t))).toEqual([]);
    // and every chip lands in the perio specialty
    const perio = getSpecialty('perio');
    for (const s of perioSuggestions(withGrade, teeth, 'perio', ctxFor('60'))) if (s.target !== 'findings') expect(placementOf(c, perio, s), s.text).not.toBeNull();
  });
});
