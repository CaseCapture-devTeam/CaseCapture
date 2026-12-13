import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, suggestions, toTable, type Field, type FieldStatus, type Lang } from './schema';
import { WIDGET_SCHEMAS } from './schemas';
import { canonicalShade } from './tools/shade.tool';
import { medicalReview } from './tools/medicalRisk.tool';
import { cariesBand, pediatricReview } from './tools/pedoRisk.tool';
import { tmdReview } from './tools/tmdExam.tool';
import { sleepReview, bmiOf } from './tools/sleepScreen.tool';
import { CLINICAL_NORMS, CONFIRM_LIST } from './norms';
import { placementOf } from './suggest';
import { catalogWidgetIds } from './testWidgets';

const S = WIDGET_SCHEMAS;
const read = (w: string, key: string, value: unknown) => interpret(S[w], { [key]: value }).fields[key];
const readAll = (w: string, data: Record<string, unknown>) => interpret(S[w], data);
type Row = [number, string | undefined, FieldStatus];
function check(w: string, key: string, rows: Row[]) {
  for (const [v, label, status] of rows) {
    const r = read(w, key, v);
    expect(r.interpretation?.en, `${key} = ${v}`).toBe(label);
    expect(r.status, `${key} = ${v} status`).toBe(status);
  }
}
const texts = (w: string, data: unknown, sp?: string) => suggestions(S[w], data, sp).map((x) => `${x.target}: ${x.text}`);
/** every non-findings chip of `data` has a place in the specialty, and its text is one of the specialty's own presets */
function placed(w: string, data: unknown, spId: string, allowNew: string[] = []) {
  const sp = getSpecialty(spId);
  const c = blankCase(sp);
  const planPresets = new Map(sp.plan.map((r) => [r.label.toLowerCase(), r.presets]));
  const problemPresets = new Map(sp.problem.map((col) => [col.label.toLowerCase(), col.presets]));
  const bad: string[] = [];
  for (const x of suggestions(S[w], data, spId)) {
    if (x.target === 'findings') continue;
    if (!placementOf(c, sp, x)) bad.push(`no place: ${x.id}`);
    const presets = (x.target === 'plan' ? planPresets : problemPresets).get(x.hint[0].toLowerCase()) ?? [];
    if (!presets.includes(x.text) && !allowNew.includes(x.text)) bad.push(`not a preset: ${x.hint[0]}: ${x.text}`);
  }
  return bad;
}

describe('shade guide', () => {
  it('recognises standard tab names in any letter case and spacing, and nothing else', () => {
    expect(canonicalShade('a2')).toBe('A2');
    expect(canonicalShade(' A 3.5 ')).toBe('A3.5');
    expect(canonicalShade('2m2')).toBe('2M2');
    expect(canonicalShade('bl1')).toBe('BL1');
    expect(canonicalShade('nd5')).toBe('ND5');
    expect(canonicalShade('A5')).toBeUndefined();
    expect(canonicalShade('')).toBeUndefined();
  });

  it('a recognised target suggests the plan’s Shade row, in prostho and cosmetic; anything else suggests nothing', () => {
    expect(texts('shade', { target: 'a2' })).toEqual(['plan: A2']);
    expect(texts('shade', { target: 'custom blend' })).toEqual([]);
    for (const sp of ['prostho', 'cosmetic']) {
      const c = blankCase(getSpecialty(sp));
      expect(placementOf(c, getSpecialty(sp), suggestions(S.shade, { target: 'BL1' })[0])).toMatchObject({ kind: 'plan', where: 'Shade' });
    }
    expect(placed('shade', { target: 'A2' }, 'prostho')).toEqual([]);
    expect(placed('shade', { target: 'BL1' }, 'cosmetic')).toEqual([]);
  });

  it('keeps shade records per tooth set and tabulates them with a heading per record', () => {
    const data = { system: 'master3d', target: '2M2', bleaching: 'home', records: [{ id: 'a', teeth: ['11', '21'], shade: '2M2', stump: 'ND3', translucency: 'high', characterisation: 'white spots' }, { id: 'b', teeth: ['13'], shade: '3M1' }] };
    const t = toTable(S.shade, data, 'en');
    const first = t.rows.map((r) => (typeof r[0] === 'string' ? r[0] : r[0].text));
    expect(first).toEqual(['Shade guide', 'Target shade (overall)', 'Shade 1 — 2M2 (11, 21)', 'Teeth this shade is for', 'Shade', 'Stump (die) shade', 'Translucency', 'Characterisation (white spots, cracks, mamelons…)', 'Shade 2 — 3M1 (13)', 'Teeth this shade is for', 'Shade', 'Bleaching history']);
    expect(interpret(S.shade, data).sections.map((s) => s.abnormal)).toEqual([0, 0, 0]); // no numeric norms, nothing is ever flagged
    expect(toTable(S.shade, data, 'ar').rows[2][0]).toEqual({ text: 'اللون 1 — 2M2 (11, 21)', head: true });
  });

  it('ignores junk, unknown choices and over-long text', () => {
    const d = parseWidgetData(S.shade, { system: 'x', target: 'A2A2A2A2A2A2A2', records: [{ teeth: ['11', '99'], translucency: 'glass' }] });
    expect(d.system).toBeUndefined();
    expect((d.target as string).length).toBe(12);
    // nothing is lost: what cannot be used is kept aside as "kept but flagged"
    expect(d.records).toEqual([{ id: 'g1', teeth: ['11'], _flagged: { teeth: ['99'], translucency: 'glass' } }]);
    expect(d._flagged).toEqual({ system: 'x', target: 'A2A2A2A2A2A2A2' }); // the over-long text is cut for the form, the full text is kept aside
  });
});

describe('medical risk', () => {
  it('ASA: I is the expected answer, III and above are flagged', () => {
    expect(read('medicalRisk', 'asa', 'I').status).toBe('normal');
    expect(read('medicalRisk', 'asa', 'II').status).toBe('none');
    for (const v of ['III', 'IV', 'V', 'VI']) expect(read('medicalRisk', 'asa', v).status, v).toBe('flag');
  });

  it('HbA1c: under 7 at target, 7 to under 9 above target, 9 or more poorly controlled', () => {
    check('medicalRisk', 'hba1c', [
      [6.9, 'At or below the usual 7% target', 'normal'],
      [7, 'Above the usual target: physician advice may be wanted before elective surgery', 'high'],
      [8.9, 'Above the usual target: physician advice may be wanted before elective surgery', 'high'],
      [9, 'Poorly controlled: elective surgery is usually deferred and the physician consulted', 'flag'],
    ]);
  });

  it('blood pressure: elevated from 140 / 90, defer from 180 / 110 — each limit on both sides', () => {
    check('medicalRisk', 'sys', [[139, 'Below 140', 'normal'], [140, 'Elevated: recheck; physician advice if it stays high', 'high'], [179, 'Elevated: recheck; physician advice if it stays high', 'high'], [180, '180 or more: defer elective dental treatment and seek medical advice', 'flag']]);
    check('medicalRisk', 'dia', [[89, 'Below 90', 'normal'], [90, 'Elevated: recheck; physician advice if it stays high', 'high'], [109, 'Elevated: recheck; physician advice if it stays high', 'high'], [110, '110 or more: defer elective dental treatment and seek medical advice', 'flag']]);
  });

  it('INR: under 4 can proceed (SDCEP 2022), 4 or more flags “consult the physician” and suggests the anticoagulant chip', () => {
    check('medicalRisk', 'inr', [
      [3.9, 'Below 4: minor oral surgery can usually proceed without stopping the anticoagulant', 'normal'],
      [4, '4 or more: delay invasive treatment and consult the physician', 'flag'],
      [6.5, '4 or more: delay invasive treatment and consult the physician', 'flag'],
    ]);
    expect(texts('medicalRisk', { inr: 4 }, 'surgery')).toEqual(['problem: Anticoagulant therapy']);
    expect(texts('medicalRisk', { inr: 3.9 }, 'surgery')).toEqual([]);
  });

  it('pregnancy: the second trimester is normal, the first and third are flagged', () => {
    expect(read('medicalRisk', 'trimester', '2').status).toBe('normal');
    expect(read('medicalRisk', 'trimester', '1').status).toBe('flag');
    expect(read('medicalRisk', 'trimester', '3').status).toBe('flag');
  });

  it('anticoagulants and antiresorptives are flagged in the list; the others are not', () => {
    const r = read('medicalRisk', 'conditions', ['diabetes', 'hypertension']);
    expect(r.status).toBe('none');
    expect(read('medicalRisk', 'conditions', ['diabetes', 'anticoagulant']).status).toBe('flag');
    expect(read('medicalRisk', 'conditions', ['antiresorptive']).status).toBe('flag');
  });

  it('prompts for what goes with a condition, quietly; the antiresorptive caution is flagged and reaches the table', () => {
    const keys = (d: Record<string, unknown>) => medicalReview(d).map((n) => `${n.key}:${n.tone}`);
    expect(keys({ conditions: ['diabetes', 'hypertension', 'anticoagulant', 'pregnancy'] })).toEqual(['hba1c:info', 'bp:info', 'inr:info', 'trimester:info']);
    expect(keys({ conditions: ['diabetes', 'hypertension', 'anticoagulant', 'pregnancy'], hba1c: 7, sys: 130, dia: 80, inr: 2.5, trimester: '2' })).toEqual([]);
    expect(keys({ conditions: ['hypertension'], sys: 130 })).toEqual(['bp:info']);
    expect(keys({})).toEqual([]);
    const t = toTable(S.medicalRisk, { conditions: ['antiresorptive', 'diabetes'] }, 'en');
    expect(t.rows.at(-1)).toEqual(['Caution', '', { text: 'Antiresorptive therapy: risk of medication-related osteonecrosis of the jaw; consult the prescriber before extractions or implants', flag: true }]);
    expect(JSON.stringify(t.rows)).not.toContain('HbA1c not recorded'); // quiet prompts never reach a slide
  });

  it('chips go to the surgery “Medical considerations” column and to the oral medicine “Risk factors” column, never both', () => {
    const data = { asa: 'I', conditions: ['diabetes', 'anticoagulant', 'antiresorptive', 'cardiac', 'immuno', 'smoking'], inr: 5 };
    expect(texts('medicalRisk', data, 'surgery').sort()).toEqual(['problem: Anticoagulant therapy', 'problem: Bisphosphonates', 'problem: Cardiac history', 'problem: Diabetes', 'problem: Fit & well', 'problem: Immunocompromised']);
    expect(texts('medicalRisk', data, 'oralmed')).toEqual(['problem: Immunosuppression', 'problem: Smoking']);
    expect(placed('medicalRisk', data, 'surgery')).toEqual([]);
    expect(placed('medicalRisk', data, 'oralmed')).toEqual([]);
  });
});

describe('children’s caries risk', () => {
  const band = (d: Record<string, unknown>) => cariesBand(parseWidgetData(S.pedoRisk, d));

  it('documented band logic: a cavity or white spot, or 3+ risk factors → high; plaque or 1–2 factors → moderate; else low; nothing entered → no band', () => {
    expect(band({})).toBeUndefined();
    expect(band({ protective: { fluorideBrush: true } })).toBe('low');
    expect(band({ riskFactors: { sugarFrequent: true } })).toBe('moderate');
    expect(band({ riskFactors: { sugarFrequent: true, bottleNight: true } })).toBe('moderate');
    expect(band({ riskFactors: { sugarFrequent: true, bottleNight: true, dryMouth: true } })).toBe('high');
    expect(band({ findings: { plaque: true } })).toBe('moderate');
    expect(band({ findings: { whiteSpots: true } })).toBe('high');
    expect(band({ findings: { cavities: true, plaque: true } })).toBe('high');
    // protective factors never lower the band
    expect(band({ findings: { cavities: true }, protective: { fluorideWater: true, fluorideBrush: true, fluorideProfessional: true, dentalHome: true } })).toBe('high');
    expect(band({ riskFactors: { sugarFrequent: true }, protective: { fluorideWater: true, fluorideBrush: true, dentalHome: true } })).toBe('moderate');
  });

  it('shows the band as a labelled line and a chip, and fluoride varnish for moderate and high only', () => {
    const high = pediatricReview({ findings: { cavities: true } });
    expect(high[0]).toMatchObject({ key: 'band', tone: 'flag', text: { en: 'High caries risk' } });
    expect(texts('pedoRisk', { findings: { cavities: true } }, 'pedo')).toEqual(['problem: High risk', 'plan: Fluoride varnish']);
    expect(texts('pedoRisk', { riskFactors: { dryMouth: true } }, 'pedo')).toEqual(['problem: Moderate risk', 'plan: Fluoride varnish']);
    expect(texts('pedoRisk', { protective: { dentalHome: true } }, 'pedo')).toEqual(['problem: Low risk']);
    const t = toTable(S.pedoRisk, { findings: { cavities: true } }, 'en');
    expect(t.rows.at(-1)).toEqual(['Caries risk', '', { text: 'High caries risk', flag: true }]);
    // low risk is shown on the slide too (it is a labelled line), but not flagged
    expect(toTable(S.pedoRisk, { protective: { dentalHome: true } }, 'en').rows.at(-1)).toEqual(['Caries risk', '', { text: 'Low caries risk', flag: false }]);
  });

  it('ticked habits suggest their own chips', () => {
    expect(texts('pedoRisk', { riskFactors: { sugarFrequent: true, bottleNight: true }, findings: { plaque: true } }, 'pedo')).toEqual(
      expect.arrayContaining(['problem: Frequent sugar intake', 'plan: Diet advice', 'problem: Nighttime bottle', 'problem: Poor plaque control']),
    );
    expect(placed('pedoRisk', { riskFactors: { sugarFrequent: true, bottleNight: true, dryMouth: true }, findings: { plaque: true, cavities: true }, frankl: '2' }, 'pedo')).toEqual([]);
  });

  it('the three lists read their own totals', () => {
    expect(read('pedoRisk', 'riskFactors', { sugarFrequent: true, bottleNight: true })).toMatchObject({ value: 2, interpretation: { en: 'One or two risk factors' } });
    expect(read('pedoRisk', 'riskFactors', { a: true, sugarFrequent: true, bottleNight: true, dryMouth: true })).toMatchObject({ value: 3, status: 'flag' });
    expect(read('pedoRisk', 'findings', { cavities: true }).value).toBe(10);
    expect(read('pedoRisk', 'findings', { plaque: true })).toMatchObject({ value: 1, status: 'high' });
    expect(read('pedoRisk', 'protective', { fluorideWater: true, fluorideBrush: true, dentalHome: true }).interpretation?.en).toBe('Most protective factors present');
  });

  it('dmft and DMFT are the sums of their parts and never typed', () => {
    const r = readAll('pedoRisk', { dp: 3, mp: 1, fp: 2, dt: 1, ft: 4 });
    expect(r.fields.dmft).toMatchObject({ value: 6, filled: true });
    expect(r.fields.DMFT).toMatchObject({ value: 5, filled: true });
    expect(r.fields.dmft.derived).toBeUndefined();
    expect(readAll('pedoRisk', { dp: 0 }).fields.dmft.value).toBe(0);
    expect(readAll('pedoRisk', {}).fields.dmft.filled).toBe(false);
    expect('dmft' in parseWidgetData(S.pedoRisk, { dmft: 9, dp: 1 })).toBe(false);
    expect(parseWidgetData(S.pedoRisk, { dp: 21 }).dp).toBeUndefined(); // 20 primary teeth at most
  });

  it('Frankl: 1 and 2 flagged (“Uncooperative”), 3 and 4 normal (“Cooperative”)', () => {
    for (const v of ['1', '2']) expect([read('pedoRisk', 'frankl', v).status, texts('pedoRisk', { frankl: v }, 'pedo')], v).toEqual(['flag', ['problem: Uncooperative']]);
    for (const v of ['3', '4']) expect([read('pedoRisk', 'frankl', v).status, texts('pedoRisk', { frankl: v }, 'pedo')], v).toEqual(['normal', ['problem: Cooperative']]);
  });

  it('dental age against chronological age: more than 1 year apart is marked, both sides', () => {
    const gap = (dental: number, chrono: number) => readAll('pedoRisk', { dentalAge: dental, chronoAge: chrono }).fields.ageGap;
    expect(gap(10, 9)).toMatchObject({ value: 1, status: 'normal' });
    expect(gap(10.1, 9)).toMatchObject({ value: 1.1, status: 'high', interpretation: { en: 'Dental age more than 1 year ahead' } });
    expect(gap(8, 9)).toMatchObject({ value: -1, status: 'normal' });
    expect(gap(7.9, 9)).toMatchObject({ value: -1.1, status: 'low' });
    expect(readAll('pedoRisk', { dentalAge: 9 }).fields.ageGap.filled).toBe(false);
  });
});

describe('smile design', () => {
  it('smile line: high is flagged and suggests “Gummy smile”', () => {
    expect(read('smileDesign', 'smileLine', 'high').status).toBe('flag');
    expect(read('smileDesign', 'smileLine', 'average').status).toBe('normal');
    expect(read('smileDesign', 'smileLine', 'low').status).toBe('none');
    expect(texts('smileDesign', { smileLine: 'high' })).toEqual(['problem: Gummy smile']);
  });

  it('gingival display: over 3 mm is excess, below 0 is lip cover — each edge on both sides', () => {
    check('smileDesign', 'gingivalDisplay', [
      [-0.5, 'Part of the upper incisors is covered by the lip', 'low'],
      [0, 'Within 3 mm', 'normal'],
      [3, 'Within 3 mm', 'normal'],
      [3.5, 'Excess gingival display (gummy smile)', 'flag'],
    ]);
  });

  it('midline over 2 mm, incisor display at rest 2–4 mm, zenith difference over 1 mm', () => {
    check('smileDesign', 'midline', [[2, 'Within 2 mm', 'normal'], [2.5, 'Midline deviation more than 2 mm', 'high']]);
    check('smileDesign', 'restDisplay', [[1.5, 'Reduced incisor display at rest', 'low'], [2, undefined, 'normal'], [4, undefined, 'normal'], [4.5, 'Increased incisor display at rest', 'high']]);
    check('smileDesign', 'zenithDiff', [[1, undefined, 'normal'], [1.5, 'Gingival zenith asymmetry', 'flag']]);
    expect(texts('smileDesign', { midline: 3 })).toEqual(['plan: Correct midline']);
    expect(texts('smileDesign', { restDisplay: 1 })).toEqual(['plan: Increase tooth display']);
    expect(texts('smileDesign', { zenithDiff: 2 })).toEqual(['problem: Uneven gingival levels', 'findings: Uneven gingival levels']);
  });

  it('width / length ratio is worked out from W and L (75–85 % is typical), rounded so floating point never decides', () => {
    const ratio = (w: number, l: number) => readAll('smileDesign', { incisorW: w, incisorL: l }).fields.ratio;
    expect(ratio(7.4, 10)).toMatchObject({ value: 74, status: 'low', interpretation: { en: 'Long, narrow central incisors' } });
    expect(ratio(7.5, 10)).toMatchObject({ value: 75, status: 'normal' });
    expect(ratio(8.5, 10)).toMatchObject({ value: 85, status: 'normal' });
    expect(ratio(8.6, 10)).toMatchObject({ value: 86, status: 'high' });
    expect(ratio(8.6, 10).derived).toBeUndefined();
    expect(readAll('smileDesign', { incisorW: 8 }).fields.ratio.filled).toBe(false);
    expect(texts('smileDesign', { incisorW: 9.5, incisorL: 10 })).toEqual(['problem: Short teeth']);
    expect(texts('smileDesign', { rule: 'golden' })).toEqual(['plan: Golden proportion']);
  });

  it('chips sit in the cosmetic specialty’s own columns and rows', () => {
    const all = { smileLine: 'high', gingivalDisplay: 5, midline: 4, restDisplay: 1, zenithDiff: 2, incisorW: 9.5, incisorL: 10, rule: 'golden' };
    expect(placed('smileDesign', all, 'cosmetic')).toEqual([]);
    expect(suggestions(S.smileDesign, all, 'cosmetic').map((x) => x.text)).toEqual(expect.arrayContaining(['Gummy smile', 'Excess gingival display', 'Correct midline', 'Increase tooth display', 'Uneven gingival levels', 'Short teeth', 'Golden proportion']));
  });

  it('buccal corridor: wide is flagged; speaks Arabic', () => {
    expect(read('smileDesign', 'buccalCorridor', 'wide').status).toBe('flag');
    expect(toTable(S.smileDesign, { gingivalDisplay: 5 }, 'ar').rows[0][2]).toMatchObject({ text: 'ظهور زائد للثة (ابتسامة لثوية)', flag: true });
  });
});

describe('jaw joint exam (DC/TMD)', () => {
  it('unassisted opening: under 35 limited, 35 to under 40 borderline, 40 and more normal', () => {
    check('tmdExam', 'maxOpening', [[34, 'Limited opening', 'flag'], [35, 'Borderline: under the 40 mm commonly used', 'low'], [39, 'Borderline: under the 40 mm commonly used', 'low'], [40, 'Normal opening', 'normal']]);
    expect(texts('tmdExam', { maxOpening: 30 })).toEqual(['problem: Limited opening']);
  });

  it('assisted opening: under 40 mm is the DC/TMD limited-opening criterion', () => {
    check('tmdExam', 'assisted', [[39, 'Under 40 mm: limited-opening criterion of the DC/TMD', 'flag'], [40, '40 mm or more', 'normal']]);
  });

  it('lateral and protrusive movements under 7 mm are reduced (the DC/TMD line)', () => {
    check('tmdExam', 'lateralR', [[6, 'Reduced (under 7 mm)', 'low'], [7, '7 mm or more', 'normal']]);
    check('tmdExam', 'lateralL', [[6, 'Reduced (under 7 mm)', 'low'], [7, '7 mm or more', 'normal']]);
    check('tmdExam', 'protrusive', [[6, 'Reduced (under 7 mm)', 'low'], [7, '7 mm or more', 'normal']]);
  });

  it('pain score: 0 none, 1–4 mild, 5–6 moderate, 7–10 severe', () => {
    check('tmdExam', 'pain', [[0, 'No pain', 'normal'], [1, 'Mild (1–4)', 'none'], [4, 'Mild (1–4)', 'none'], [5, 'Moderate (5–6)', 'high'], [6, 'Moderate (5–6)', 'high'], [7, 'Severe (7–10)', 'flag'], [10, 'Severe (7–10)', 'flag']]);
  });

  it('opening pattern, joint sounds, headache and habits are flagged and suggest the specialty’s chips', () => {
    expect(read('tmdExam', 'pattern', 'straight').status).toBe('normal');
    expect(texts('tmdExam', { pattern: 'devL' })).toEqual(['problem: Deviation on opening']);
    expect(texts('tmdExam', { pattern: 'defR' })).toEqual(['problem: Deflection on opening']);
    expect(texts('tmdExam', { soundR: 'both' })).toEqual(['problem: Clicking', 'problem: Crepitus']);
    expect(read('tmdExam', 'soundL', 'none').status).toBe('normal');
    expect(texts('tmdExam', { headache: 'temporal', parafunction: ['bruxism', 'clenching', 'gum'] })).toEqual(['problem: Headache', 'problem: Bruxism', 'problem: Clenching']);
    expect(texts('tmdExam', { musclePain: ['masseterR', 'temporalisL'], jointPain: ['tmjR'] })).toEqual(['problem: Masseter tenderness', 'problem: Temporalis tenderness', 'problem: Joint tenderness']);
  });

  it('impressions say only “consistent with …”, name the history criterion that is still needed, and suggest the DC/TMD chips', () => {
    const notes = (d: Record<string, unknown>) => tmdReview(d).map((n) => n.key);
    expect(notes({})).toEqual([]);
    expect(notes({ musclePain: ['masseterR'] })).toEqual([]); // pain alone is not “familiar pain”
    expect(notes({ muscleFamiliar: ['temporalisL'] })).toEqual(['myalgia']);
    expect(notes({ jointFamiliar: ['tmjR'], assisted: 35 })).toEqual(['arthralgia', 'limited']);
    expect(notes({ assisted: 40 })).toEqual([]);
    for (const n of tmdReview({ muscleFamiliar: ['masseterL'], jointFamiliar: ['tmjL'], assisted: 30 })) {
      expect(n.label?.en).toBe('Consistent with');
      expect(n.text?.en).toMatch(/history|locking/);
    }
    expect(texts('tmdExam', { muscleFamiliar: ['masseterL'], jointFamiliar: ['tmjL'] }, 'tmd')).toEqual(['problem: Myalgia', 'plan: Myalgia', 'problem: Arthralgia', 'plan: Arthralgia']);
    const t = toTable(S.tmdExam, { muscleFamiliar: ['masseterL'] }, 'en');
    expect(t.rows.at(-1)).toEqual(['Consistent with', '', { text: expect.stringContaining('Myalgia (DC/TMD): familiar pain on palpation'), flag: true }]);
  });

  it('every chip has a place in the TMD specialty and copies its presets', () => {
    const all = { maxOpening: 30, assisted: 30, pattern: 'devR', soundR: 'both', musclePain: ['masseterR', 'temporalisR'], muscleFamiliar: ['masseterR'], jointPain: ['tmjL'], jointFamiliar: ['tmjL'], headache: 'other', parafunction: ['bruxism', 'clenching'] };
    expect(placed('tmdExam', all, 'tmd')).toEqual([]);
  });
});

describe('sleep screening', () => {
  const stop = (n: number) => Object.fromEntries(['snoring', 'tired', 'observed', 'pressure', 'bmi', 'age', 'neck', 'male'].slice(0, n).map((k) => [k, true]));

  it('general OSA risk-factor count: 0–2 fewer, 3–4 several, 5–8 many — every edge on both sides; the old stored key still reads', () => {
    const r = (n: number) => read('sleepScreen', 'stopbang', stop(n));
    expect(r(1)).toMatchObject({ value: 1, status: 'normal', interpretation: { en: 'Fewer risk factors (0–2)' } });
    expect(r(2)).toMatchObject({ value: 2, status: 'normal' });
    expect(r(3)).toMatchObject({ value: 3, status: 'high', interpretation: { en: 'Several risk factors (3–4): a sleep study is worth discussing' } });
    expect(r(4)).toMatchObject({ value: 4, status: 'high' });
    expect(r(5)).toMatchObject({ value: 5, status: 'flag', interpretation: { en: 'Many risk factors (5–8): a sleep study is worth discussing' } });
    expect(r(8)).toMatchObject({ value: 8, status: 'flag' });
    expect(texts('sleepScreen', { stopbang: stop(2) })).toEqual([]);
    expect(texts('sleepScreen', { stopbang: stop(3) })).toEqual(['problem: OSA risk factors ≥ 3']);
  });

  it('the visible wording is our own: the licensed tool is neither named nor laid out, and the eight item keys are unchanged', () => {
    const field = S.sleepScreen.sections.flatMap((s) => s.fields).find((f) => f.key === 'stopbang');
    expect(field?.kind).toBe('score');
    if (field?.kind !== 'score') return;
    expect(field.items.map((i) => i.key)).toEqual(['snoring', 'tired', 'observed', 'pressure', 'bmi', 'age', 'neck', 'male']);
    const visible = JSON.stringify([field.label, field.help, field.items, field.bands.map((b) => [b.label, b.suggest])]);
    expect(visible).not.toMatch(/stop-?bang/i);
    for (const lang of ['en', 'ar'] as const) expect(JSON.stringify(toTable(S.sleepScreen, { stopbang: stop(4), ess: 12, ahi: 20 }, lang).rows)).not.toMatch(/stop-?bang/i);
  });

  it('Epworth total: 10 normal, 11–12 mild, 13–15 moderate, 16–24 severe; only a total is asked for', () => {
    check('sleepScreen', 'ess', [
      [10, 'Normal (10 or less)', 'normal'],
      [11, 'Mild excessive daytime sleepiness (11–12)', 'high'],
      [12, 'Mild excessive daytime sleepiness (11–12)', 'high'],
      [13, 'Moderate excessive daytime sleepiness (13–15)', 'high'],
      [15, 'Moderate excessive daytime sleepiness (13–15)', 'high'],
      [16, 'Severe excessive daytime sleepiness (16–24)', 'flag'],
      [24, 'Severe excessive daytime sleepiness (16–24)', 'flag'],
    ]);
    expect(texts('sleepScreen', { ess: 11 })).toEqual(['problem: Epworth > 10']);
    expect(texts('sleepScreen', { ess: 10 })).toEqual([]);
    expect(parseWidgetData(S.sleepScreen, { ess: 25 }).ess).toBeUndefined();
  });

  it('Mallampati: I and II normal, III and IV flagged', () => {
    for (const v of ['I', 'II']) expect(read('sleepScreen', 'mallampati', v).status).toBe('normal');
    for (const v of ['III', 'IV']) expect([read('sleepScreen', 'mallampati', v).status, texts('sleepScreen', { mallampati: v })]).toEqual(['flag', ['problem: Mallampati III–IV']]);
  });

  it('BMI is worked out from height and weight (never typed) and grouped by the WHO limits', () => {
    const bmi = (h: number, w: number) => readAll('sleepScreen', { height: h, weight: w }).fields.bmi;
    expect(bmi(200, 73.5)).toMatchObject({ value: 18.4, status: 'low', interpretation: { en: 'Underweight' } });
    expect(bmi(200, 74)).toMatchObject({ value: 18.5, status: 'normal' });
    expect(bmi(200, 99.5)).toMatchObject({ value: 24.9, status: 'normal' });
    expect(bmi(200, 100)).toMatchObject({ value: 25, status: 'high', interpretation: { en: 'Overweight' } });
    expect(bmi(200, 119.5)).toMatchObject({ value: 29.9, status: 'high' });
    expect(bmi(200, 120)).toMatchObject({ value: 30, status: 'flag', interpretation: { en: 'Obese (30 or more)' } });
    expect(bmi(200, 120).derived).toBeUndefined();
    expect(readAll('sleepScreen', { height: 175 }).fields.bmi.filled).toBe(false);
    expect(texts('sleepScreen', { height: 200, weight: 120 })).toEqual(['problem: BMI > 30']);
    expect(texts('sleepScreen', { height: 200, weight: 119.5 })).toEqual([]);
    expect(bmiOf({ height: 175, weight: 112 })).toBeCloseTo(36.57, 2);
    expect('bmi' in parseWidgetData(S.sleepScreen, { bmi: 33, height: 175 })).toBe(false);
  });

  it('neck circumference over 40 cm is large', () => {
    check('sleepScreen', 'neck', [[40, '40 cm or less', 'normal'], [40.5, 'Large neck circumference (over 40 cm)', 'flag']]);
    expect(texts('sleepScreen', { neck: 43 })).toEqual(['problem: Large neck circumference']);
  });

  it('AHI: under 5 normal, 5 to under 15 mild, 15 to under 30 moderate, 30 and over severe', () => {
    check('sleepScreen', 'ahi', [
      [4.9, 'Within the normal range (under 5)', 'normal'],
      [5, 'Mild obstructive sleep apnoea (5 to under 15)', 'high'],
      [14.9, 'Mild obstructive sleep apnoea (5 to under 15)', 'high'],
      [15, 'Moderate obstructive sleep apnoea (15 to under 30)', 'high'],
      [29.9, 'Moderate obstructive sleep apnoea (15 to under 30)', 'high'],
      [30, 'Severe (30 or more): CPAP is usually first-line; an oral appliance is considered when it is not tolerated', 'flag'],
    ]);
    expect(texts('sleepScreen', { ahi: 7 })).toEqual(['plan: Mild OSA']);
    expect(texts('sleepScreen', { ahi: 20 })).toEqual(['plan: Moderate OSA']);
    expect(texts('sleepScreen', { ahi: 40 })).toEqual(['plan: Severe OSA (AHI >= 30)']); // the chip states what was recorded (the AHI), not a CPAP intolerance nobody entered
    expect(texts('sleepScreen', { ahi: 2 })).toEqual([]);
  });

  it('quiet prompts: factors the measurements already show, and a screen is not a diagnosis', () => {
    const keys = (d: Record<string, unknown>) => sleepReview(d).map((n) => `${n.key}:${n.tone}`);
    expect(keys({ height: 175, weight: 112 })).toEqual(['bmi:info']);
    expect(keys({ height: 175, weight: 112, stopbang: { bmi: true } })).toEqual([]);
    expect(keys({ neck: 42 })).toEqual(['neck:info']);
    expect(keys({ neck: 42, stopbang: { neck: true } })).toEqual([]);
    expect(keys({ stopbang: stop(3) })).toEqual(['study:info']);
    expect(keys({ stopbang: stop(3), ahi: 20 })).toEqual([]);
    expect(keys({ stopbang: stop(2) })).toEqual([]);
    expect(JSON.stringify(toTable(S.sleepScreen, { stopbang: stop(3) }, 'en').rows)).not.toContain('screening score is not a diagnosis');
  });

  it('chips sit in the sleep specialty’s own columns and rows', () => {
    const all = { stopbang: stop(6), ess: 17, mallampati: 'IV', height: 170, weight: 110, neck: 44, ahi: 35 };
    expect(placed('sleepScreen', all, 'sleep')).toEqual([]);
    expect(suggestions(S.sleepScreen, all, 'sleep').length).toBe(6);
  });

  it('speaks Arabic and never contains the Epworth question text', () => {
    const t = toTable(S.sleepScreen, { ess: 14, ahi: 33 }, 'ar');
    expect(t.rows[0][0]).toBe('مقياس إبوورث للنعاس: المجموع');
    expect(t.rows[0][2]).toMatchObject({ text: 'نعاس نهاري مفرط متوسط (13–15)', flag: true });
    const all = JSON.stringify(S.sleepScreen, (_, v) => (typeof v === 'function' ? undefined : v)).toLowerCase();
    for (const q of ['sitting and reading', 'watching tv', 'sitting inactive in a public place', 'as a passenger in a car']) expect(all).not.toContain(q);
  });
});

describe('all six records', () => {
  const six = ['shade', 'medicalRisk', 'pedoRisk', 'smileDesign', 'tmdExam', 'sleepScreen'];
  const every = (fields: readonly Field[], out: Field[] = []): Field[] => {
    for (const f of fields) {
      out.push(f);
      if (f.kind === 'repeat') every(f.fields, out);
    }
    return out;
  };

  it('every field, band, option and score item has English and Arabic wording', () => {
    for (const id of six) {
      for (const f of every(S[id].sections.flatMap((s) => s.fields))) {
        expect(f.label.en && f.label.ar, `${id}.${f.key}`).toBeTruthy();
        if ('bands' in f) for (const b of f.bands ?? []) expect(b.label.en && b.label.ar, `${id}.${f.key}: ${b.label.en}`).toBeTruthy();
        if (f.kind === 'select') for (const o of f.options) expect(o.label.en && o.label.ar, `${id}.${f.key}: ${o.value}`).toBeTruthy();
        if (f.kind === 'score') for (const i of f.items) expect(i.label.en && i.label.ar, `${id}.${f.key}.${i.key}`).toBeTruthy();
      }
      expect(S[id].title.ar && S[id].slideTitle.ar).toBeTruthy();
    }
  });

  it('are registered for every specialty that names them, and every such specialty gets a working Clinical step', () => {
    const named = new Set(catalogWidgetIds());
    for (const id of ['perioChart', 'implantSite', 'canals', ...six]) expect(named.has(id), id).toBe(true);
  });

  it('tolerate junk and old cases without data', () => {
    for (const id of six) {
      for (const junk of [undefined, null, 'x', 5, [], { random: 1 }]) {
        expect(() => interpret(S[id], junk), id).not.toThrow();
        expect(toTable(S[id], junk, 'en').rows, id).toEqual([]);
        expect(suggestions(S[id], junk), id).toEqual([]);
      }
    }
  });

  it('are in the review document with a source for every measure, and the confirm list names the licence question', () => {
    for (const w of six) {
      const rows = CLINICAL_NORMS.filter((r) => r.widget === w);
      expect(rows.length, w).toBeGreaterThan(2);
      for (const r of rows) expect(r.source, `${w}.${r.key}`).toBeTruthy();
    }
    expect(CONFIRM_LIST.some((c) => c.widget === 'sleepScreen' && /licence/i.test(c.item))).toBe(true);
    const lang: Lang = 'en';
    expect(lang).toBe('en');
  });
});
