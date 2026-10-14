import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS } from '../defs';
import { readContextFor } from '../registry';
import { activeKeys, activeSetIds, interpret, parseWidgetData, suggestions, toTable, type ReadContext } from '../schema';
import { widgetPages } from '../slides';
import { placementOf } from '../suggest';
import { CEPH_SCHEMA, CEPH_SETS, cephPages, cephReview, setsToShow, skeletalClassProposal } from './ceph.tool';

const ALL = CEPH_SETS.map((s) => s.id);
const read = (key: string, value: unknown, extra: Record<string, unknown> = {}, ctx?: ReadContext) => interpret(CEPH_SCHEMA, { [key]: value, _sets: ALL, ...extra }, ctx).fields[key];
const patient = (p: { sex?: 'male' | 'female'; ageYears?: number }): ReadContext => ({ patient: p });

/** A believable reading of each McNamara measurement (inside the entry range). */
const SAMPLE: Record<string, number> = { aNperp: 1, pogNperp: 1, coA: 95, coGn: 130, mmDiff: 30, lafhMm: 70 };

type Rule = { key: string; norm: { mean: number; sd: number } | { low: number; high: number }; low?: string; high?: string };

/** Each threshold is tried on both sides: just inside the normal band reads normal, just outside reads Low / High with its wording. */
const BANDS: Rule[] = [
  { key: 'snd', norm: { mean: 76, sd: 2 }, low: 'Retrusive mandibular body (SND)', high: 'Protrusive mandibular body (SND)' },
  { key: 'u1na', norm: { mean: 22, sd: 2 }, low: 'Retroclined upper incisors (to NA)', high: 'Proclined upper incisors (to NA)' },
  { key: 'u1naMm', norm: { mean: 4, sd: 2 }, low: 'Upper incisors behind the usual position to NA', high: 'Upper incisors forward of NA' },
  { key: 'l1nb', norm: { mean: 25, sd: 2 }, low: 'Retroclined lower incisors (to NB)', high: 'Proclined lower incisors (to NB)' },
  { key: 'l1nbMm', norm: { mean: 4, sd: 2 }, low: 'Lower incisors behind the usual position to NB', high: 'Lower incisors forward of NB' },
  { key: 'facialAxis', norm: { mean: 90, sd: 3.5 }, low: 'Facial axis below the norm: downward (vertical) growth tendency', high: 'Facial axis above the norm: forward (horizontal) growth tendency' },
  { key: 'lfhAngle', norm: { mean: 47, sd: 4 }, low: 'Decreased lower face height (angle)', high: 'Increased lower face height (angle)' },
  { key: 'l1apog', norm: { mean: 1, sd: 2 }, low: 'Lower incisors behind A–Pog', high: 'Lower incisors forward of A–Pog' },
  { key: 'saddle', norm: { mean: 123, sd: 5 }, low: 'Small saddle angle (anterior condyle position)', high: 'Large saddle angle (posterior condyle position)' },
  { key: 'articular', norm: { mean: 143, sd: 6 }, low: 'Small articular angle (prognathic mandible tendency)', high: 'Large articular angle (retrognathic mandible tendency)' },
  { key: 'gonial', norm: { mean: 130, sd: 7 }, low: 'Small gonial angle (closed, horizontal form)', high: 'Large gonial angle (open, vertical form)' },
  { key: 'convexityAngle', norm: { low: -8.5, high: 10 }, low: 'Concave skeletal profile (Class III tendency)', high: 'Convex skeletal profile (Class II tendency)' },
  { key: 'abPlane', norm: { low: -9, high: 0 }, low: 'A–B plane below the range (Class II tendency)', high: 'A–B plane above the range (Class III tendency)' },
  { key: 'yAxis', norm: { low: 53, high: 66 }, low: 'Y-axis below the range: forward growth', high: 'Y-axis above the range: downward-backward growth' },
  { key: 'occPlaneFh', norm: { low: 1.5, high: 14 }, low: 'Flat occlusal plane', high: 'Steep occlusal plane' },
  { key: 'l1Occ', norm: { low: 3.5, high: 20 }, low: 'Lower incisor angle below the range to the occlusal plane', high: 'Lower incisor angle above the range to the occlusal plane' },
];

describe('new cephalometric measurements: each threshold, both sides', () => {
  for (const r of BANDS) {
    const [lo, hi] = 'mean' in r.norm ? [r.norm.mean - r.norm.sd, r.norm.mean + r.norm.sd] : [r.norm.low, r.norm.high];
    it(`${r.key}: normal from ${lo} to ${hi}`, () => {
      const at = (v: number) => read(r.key, v);
      expect(at(lo - 0.5)).toMatchObject({ status: 'low' });
      expect(at(lo - 0.5).interpretation?.en).toBe(r.low);
      expect(at(lo)).toMatchObject({ status: 'normal' });
      expect(at(lo).interpretation).toBeUndefined();
      expect(at(hi)).toMatchObject({ status: 'normal' });
      expect(at(hi + 0.5)).toMatchObject({ status: 'high' });
      expect(at(hi + 0.5).interpretation?.en).toBe(r.high);
    });
  }

  it('occlusal plane to SN (14° in Steiner) and upper incisor to A–Pog have no published spread: recorded, never graded', () => {
    for (const key of ['occSn', 'u1apog']) {
      for (const v of [-5, 5, 14]) {
        const r = read(key, v);
        expect(r).toMatchObject({ filled: true, status: 'none' });
        expect(r.normText).toBeUndefined();
        expect(r.interpretation).toBeUndefined();
      }
    }
  });
});

describe('Tweed: FMIA is 180° − FMA − IMPA', () => {
  it('is worked out from FMA and IMPA when not typed, and compared with 65° ± 5', () => {
    expect(read('fmia', undefined, { fma: 25, impa: 90 })).toMatchObject({ value: 65, derived: true, status: 'normal' });
    expect(read('fmia', undefined, { fma: 25, impa: 90 }).interpretation).toBeUndefined();
    expect(read('fmia', undefined, { fma: 30, impa: 96 })).toMatchObject({ value: 54, status: 'low' });
    expect(read('fmia', undefined, { fma: 30, impa: 96 }).interpretation?.en).toBe('Low FMIA: lower incisors proclined over the face');
    expect(read('fmia', undefined, { fma: 20, impa: 88 })).toMatchObject({ value: 72, status: 'high' });
    expect(read('fmia', undefined, { fma: 20, impa: 88 }).interpretation?.en).toBe('High FMIA: lower incisors upright over the face');
  });

  it('the band edges: 60° and 70° are still normal', () => {
    for (const [v, status] of [[59.9, 'low'], [60, 'normal'], [70, 'normal'], [70.1, 'high']] as const) expect(read('fmia', v)).toMatchObject({ status });
  });

  it('a typed FMIA wins over the calculation, and one missing angle gives nothing', () => {
    expect(read('fmia', 62, { fma: 25, impa: 90 })).toMatchObject({ value: 62, derived: undefined });
    expect(read('fmia', undefined, { fma: 25 }).filled).toBe(false);
  });
});

describe('McNamara: norms by sex and age (adults), the general norm otherwise', () => {
  const norm = (key: string, p: ReadContext) => read(key, SAMPLE[key], {}, p).normText;

  it('uses the male or female adult norm from 18 years', () => {
    expect(read('coA', 99.8, {}, patient({ sex: 'male', ageYears: 30 }))).toMatchObject({ status: 'normal', normBasis: 'matched', normText: '99.8 ± 6 mm' });
    expect(read('coA', 99.8, {}, patient({ sex: 'female', ageYears: 30 }))).toMatchObject({ status: 'high', normText: '91 ± 4.3 mm' });
    expect(read('coGn', 134.3, {}, patient({ sex: 'male', ageYears: 18 }))).toMatchObject({ normText: '134.3 ± 6.8 mm', status: 'normal' });
    expect(read('coGn', 120.2, {}, patient({ sex: 'female', ageYears: 40 }))).toMatchObject({ normText: '120.2 ± 5.3 mm', status: 'normal' });
    expect(norm('lafhMm', patient({ sex: 'male', ageYears: 25 }))).toBe('74.6 ± 5 mm');
    expect(norm('lafhMm', patient({ sex: 'female', ageYears: 25 }))).toBe('66.7 ± 4.1 mm');
    expect(norm('aNperp', patient({ sex: 'male', ageYears: 25 }))).toBe('1.1 ± 2.7 mm');
    expect(norm('aNperp', patient({ sex: 'female', ageYears: 25 }))).toBe('0.4 ± 2.3 mm');
    expect(norm('pogNperp', patient({ sex: 'male', ageYears: 25 }))).toBe('-0.3 ± 3.8 mm');
    expect(norm('pogNperp', patient({ sex: 'female', ageYears: 25 }))).toBe('-1.8 ± 4.5 mm');
  });

  it('the nasion-perpendicular distances keep the general norm under 18 or with the sex or age missing', () => {
    for (const p of [patient({ sex: 'male', ageYears: 17.9 }), patient({ sex: 'male' }), patient({ ageYears: 30 }), patient({}), {}]) {
      expect(read('aNperp', 1, {}, p)).toMatchObject({ normBasis: 'general', normText: '0.8 ± 2.7 mm' });
    }
  });

  it('the four adult lengths (Co–A, Co–Gn, the differential, LAFH mm) are NOT graded under 18 or with no age: no norm, band, flag or chip', () => {
    const values: Record<string, number> = { coA: 80, coGn: 100, mmDiff: 20, lafhMm: 55 }; // far outside the adult norms
    for (const p of [patient({ sex: 'male', ageYears: 17.9 }), patient({ sex: 'female', ageYears: 12 }), patient({ sex: 'male' }), patient({}), {}]) {
      for (const key of Object.keys(values)) {
        const r = read(key, values[key], {}, p);
        expect(r, `${key}`).toMatchObject({ filled: true, status: 'none', value: values[key] });
        expect(r.normText).toBeUndefined();
        expect(r.normBasis).toBeUndefined();
        expect(r.direction).toBeUndefined();
        expect(r.suggest).toEqual([]);
        expect(r.interpretation).toBeUndefined();
      }
    }
    const young = patient({ sex: 'male', ageYears: 12 });
    expect(suggestions(CEPH_SCHEMA, { coA: 99.8, coGn: 100, _sets: ALL }, 'ortho', young)).toEqual([]); // a growing mandible would have read "Class II skeletal"
    expect(suggestions(CEPH_SCHEMA, { coA: 99.8, coGn: 100, _sets: ALL }, 'ortho')).toEqual([]); // no age on the case
    expect(suggestions(CEPH_SCHEMA, { coA: 99.8, coGn: 100, _sets: ALL }, 'ortho', patient({ sex: 'male', ageYears: 30 })).map((s) => s.text)).toEqual(['Class II skeletal']);
  });

  it('an adult with no sex on the case keeps the general norm and it is labelled as such', () => {
    expect(read('coA', 95, {}, patient({ ageYears: 30 }))).toMatchObject({ normBasis: 'general', normText: '95.4 ± 6 mm' });
    expect(read('mmDiff', 20, {}, patient({ ageYears: 30 }))).toMatchObject({ normBasis: 'general', status: 'low' });
  });

  it('chips: a maxilla or chin behind or in front of the nasion perpendicular', () => {
    const male = patient({ sex: 'male', ageYears: 30 });
    const texts = (key: string, v: number) => suggestions(CEPH_SCHEMA, { [key]: v, _sets: ALL }, 'ortho', male).map((s) => s.text);
    expect(texts('aNperp', -3)).toEqual(['Maxillary deficiency']);
    expect(texts('aNperp', 5)).toEqual(['Maxillary prognathism']);
    expect(texts('aNperp', 1)).toEqual([]);
    expect(texts('pogNperp', -5)).toEqual(['Mandibular retrognathia']);
    expect(texts('pogNperp', 5)).toEqual(['Mandibular prognathism']);
  });

  it('the maxillomandibular differential is Co–Gn minus Co–A unless typed', () => {
    const male = patient({ sex: 'male', ageYears: 30 });
    expect(read('mmDiff', undefined, { coA: 99.8, coGn: 134.3 }, male)).toMatchObject({ value: 34.5, derived: true, status: 'normal' });
    expect(read('mmDiff', undefined, { coA: 90, coGn: 134.3 }, male)).toMatchObject({ value: 44.3, status: 'high' });
    expect(read('mmDiff', undefined, { coA: 100, coGn: 120 }, male)).toMatchObject({ value: 20, status: 'low' });
    expect(read('mmDiff', 30, { coA: 99.8, coGn: 134.3 }, male)).toMatchObject({ value: 30, derived: undefined });
    expect(read('mmDiff', undefined, { coA: 99.8 }, male).filled).toBe(false);
  });

  it('a quiet note tells that the length norms are adult values when the patient is under 18 (or has no age) and a McNamara length is there', () => {
    const young = patient({ sex: 'male', ageYears: 12 });
    const noteOf = (data: Record<string, unknown>, ctx?: ReadContext) => interpret(CEPH_SCHEMA, data, ctx).notes.map((n) => n.key);
    expect(noteOf({ _sets: ALL, coA: 85 }, young)).toEqual(['mcnamaraAdult']);
    expect(noteOf({ _sets: ALL, coA: 85 }, patient({ sex: 'male', ageYears: 30 }))).toEqual([]);
    expect(noteOf({ _sets: ALL }, young)).toEqual([]); // nothing from McNamara entered
    expect(noteOf({ _sets: ['steiner'], coA: 85 }, young)).toEqual([]); // the set is not in use
    expect(noteOf({ _sets: ALL, coA: 85 })).toEqual(['mcnamaraAdult']); // age unknown: not graded, so the note says so
    expect(noteOf({ _sets: ALL, aNperp: 1 }, young)).toEqual([]); // the nasion-perpendicular distances are not part of it
    expect(cephReview(parseWidgetData(CEPH_SCHEMA, { _sets: ALL, coA: 85 }), young)).toHaveLength(1);
  });
});

describe('Ricketts: facial depth and convexity follow the age', () => {
  const norm = (key: string, ageYears?: number) => read(key, key === 'convexityMm' ? 1 : 88, {}, patient({ ageYears })).normText;

  it('facial depth: 87° at 9 years, plus 0.33° each year, from 18 years the age-18 value', () => {
    expect(norm('facialDepth', 9)).toBe('87 ± 3°');
    expect(norm('facialDepth', 9.9)).toBe('87 ± 3°');
    expect(norm('facialDepth', 10)).toBe('87.3 ± 3°');
    expect(norm('facialDepth', 12.5)).toBe('88 ± 3°');
    expect(norm('facialDepth', 17.9)).toBe('89.6 ± 3°');
    expect(norm('facialDepth', 18)).toBe('90 ± 3°');
    expect(norm('facialDepth', 45)).toBe('90 ± 3°');
  });

  it('convexity: 2 mm at 9 years, minus 0.2 mm each year', () => {
    expect(norm('convexityMm', 9)).toBe('2 ± 2 mm');
    expect(norm('convexityMm', 14)).toBe('1 ± 2 mm');
    expect(norm('convexityMm', 18)).toBe('0.2 ± 2 mm');
  });

  it('under 9 years, or an age that is not on the case, uses the age-9 norm as the general norm', () => {
    expect(read('facialDepth', 88, {}, patient({ ageYears: 7 }))).toMatchObject({ normBasis: 'general', normText: '87 ± 3°' });
    expect(read('facialDepth', 88, {}, patient({}))).toMatchObject({ normBasis: 'general', normText: '87 ± 3°' });
  });

  it('the reading follows the norm: the same angle is normal at 9 and low at 15', () => {
    expect(read('facialDepth', 85, {}, patient({ ageYears: 9 })).status).toBe('normal');
    expect(read('facialDepth', 84, {}, patient({ ageYears: 9 })).status).toBe('normal');
    expect(read('facialDepth', 83.9, {}, patient({ ageYears: 9 }))).toMatchObject({ status: 'low' });
    expect(read('facialDepth', 85.9, {}, patient({ ageYears: 15 }))).toMatchObject({ status: 'low' });
    expect(read('facialDepth', 86, {}, patient({ ageYears: 15 })).status).toBe('normal');
  });

  it('chips: the chin', () => {
    expect(suggestions(CEPH_SCHEMA, { facialDepth: 95, _sets: ALL }, 'ortho').map((s) => s.text)).toEqual(['Mandibular prognathism']);
    expect(suggestions(CEPH_SCHEMA, { facialDepth: 80, _sets: ALL }, 'ortho').map((s) => s.text)).toEqual(['Mandibular retrognathia']);
  });
});

describe('Jarabak: the sum of the angles and the face height ratio', () => {
  it('the sum is saddle + articular + gonial unless typed, and needs all three', () => {
    expect(read('jarabakSum', undefined, { saddle: 123, articular: 143, gonial: 130 })).toMatchObject({ value: 396, derived: true, status: 'normal' });
    expect(read('jarabakSum', undefined, { saddle: 125, articular: 148, gonial: 135 })).toMatchObject({ value: 408, status: 'high' });
    expect(read('jarabakSum', undefined, { saddle: 125, articular: 148, gonial: 135 }).interpretation?.en).toBe('Clockwise (vertical) growth tendency');
    expect(read('jarabakSum', undefined, { saddle: 118, articular: 138, gonial: 125 })).toMatchObject({ value: 381, status: 'low' });
    expect(read('jarabakSum', undefined, { saddle: 118, articular: 138, gonial: 125 }).interpretation?.en).toBe('Counter-clockwise (horizontal) growth tendency');
    expect(read('jarabakSum', undefined, { saddle: 123, articular: 143 }).filled).toBe(false);
    expect(read('jarabakSum', 400, { saddle: 123, articular: 143, gonial: 130 })).toMatchObject({ value: 400, derived: undefined });
  });

  it('the sum: 390° and 402° are still normal', () => {
    for (const [v, status] of [[389.9, 'low'], [390, 'normal'], [402, 'normal'], [402.1, 'high']] as const) expect(read('jarabakSum', v)).toMatchObject({ status });
  });

  it('the ratio is S–Go ÷ N–Me in per cent: 62 to 65 is the straight downward type', () => {
    expect(read('jarabakRatio', undefined, { sGo: 80, nMe: 125 })).toMatchObject({ value: 64, derived: true, status: 'normal' });
    expect(read('jarabakRatio', undefined, { sGo: 74, nMe: 125 })).toMatchObject({ value: 59.2, status: 'low' });
    expect(read('jarabakRatio', undefined, { sGo: 74, nMe: 125 }).interpretation?.en).toBe('Vertical growth tendency (ratio below 62 %)');
    expect(read('jarabakRatio', undefined, { sGo: 85, nMe: 125 })).toMatchObject({ value: 68, status: 'high' });
    expect(read('jarabakRatio', undefined, { sGo: 85, nMe: 125 }).interpretation?.en).toBe('Horizontal growth tendency (ratio above 65 %)');
    for (const [v, status] of [[61.9, 'low'], [62, 'normal'], [65, 'normal'], [65.1, 'high']] as const) expect(read('jarabakRatio', v)).toMatchObject({ status });
    expect(read('jarabakRatio', undefined, { sGo: 80 }).filled).toBe(false);
  });
});

describe('growth stage (CVM)', () => {
  it('has the six stages with their interpretation, in English and in Arabic', () => {
    const f = CEPH_SCHEMA.sections.flatMap((s) => [...s.fields]).find((x) => x.key === 'cvm');
    expect(f?.kind).toBe('select');
    if (f?.kind !== 'select') return;
    expect(f.options.map((o) => o.value)).toEqual(['CS1', 'CS2', 'CS3', 'CS4', 'CS5', 'CS6']);
    expect(f.options.map((o) => o.label.en.split(' — ')[1].split(':')[0])).toEqual(['pre-pubertal', 'pre-pubertal', 'pubertal', 'pubertal', 'post-pubertal', 'post-pubertal']);
    for (const o of f.options) expect(o.label.ar).toMatch(/^CS\d — /);
  });

  it('is read like a choice and printed with its meaning, without a flag', () => {
    expect(read('cvm', 'CS3')).toMatchObject({ filled: true, value: 'CS3', status: 'none' });
    const t = toTable(CEPH_SCHEMA, { cvm: 'CS4' }, 'en');
    expect(t.rows).toEqual([['Growth stage (cervical vertebral maturation)', { text: 'CS4 — pubertal: peak growth passed in the last 1–2 years', flag: false }, { text: '', flag: false }]]);
    expect(toTable(CEPH_SCHEMA, { cvm: 'CS4' }, 'ar').rows[0][1]).toEqual({ text: 'CS4 — البلوغ: ذروة النمو مرّت قبل 1–2 سنة', flag: false });
  });

  it('a stage that does not exist is kept but not used', () => {
    const data = parseWidgetData(CEPH_SCHEMA, { cvm: 'CS7' });
    expect(data.cvm).toBeUndefined();
    expect(data._flagged).toEqual({ cvm: 'CS7' });
  });
});

describe('skeletal class: the app proposes, the dentist confirms', () => {
  const proposal = (data: Record<string, unknown>) => interpret(CEPH_SCHEMA, { _sets: ALL, ...data }).fields.skeletalClass;

  it('proposes from ANB: Class I from 0° to 4°, II above 4°, III below 0°', () => {
    for (const [anb, value] of [[-0.1, 'III'], [0, 'I'], [4, 'I'], [4.1, 'II']] as const) expect(skeletalClassProposal({ anb })?.value, `ANB ${anb}`).toBe(value);
    expect(skeletalClassProposal({})).toBeUndefined();
  });

  it('says which angle it used, and when Wits points the other way', () => {
    expect(skeletalClassProposal({ anb: 6 })?.reason.en).toBe('ANB 6° (Class I is 0° to 4°)');
    expect(skeletalClassProposal({ anb: 2, wits: 5 })?.reason.en).toBe('ANB 2° (Class I is 0° to 4°); Wits points to Class II, please check');
    expect(skeletalClassProposal({ anb: 2, wits: 1 })?.reason.en).toBe('ANB 2° (Class I is 0° to 4°)');
    expect(skeletalClassProposal({ anb: 2, wits: -3 })?.reason.ar).toContain('Wits يشير إلى Class III');
  });

  it('shows the suggestion from the ANB the form worked out (SNA − SNB), and stores only what the dentist chose', () => {
    const r = proposal({ sna: 86, snb: 79 });
    expect(r.proposal?.suggested).toMatchObject({ value: 'II', label: { en: 'Skeletal Class II' } });
    expect(r.filled).toBe(false); // nothing is stored by itself
    expect(r.suggest).toEqual([]); // and no chip until the dentist chooses
    const chosen = proposal({ sna: 86, snb: 79, skeletalClass: { value: 'II', decision: 'accepted', suggested: 'II' } });
    expect(chosen).toMatchObject({ filled: true, value: 'II', status: 'flag' });
    expect(chosen.suggest.map((s) => s.text)).toEqual(['Class II skeletal', 'Class II']);
    const other = proposal({ sna: 86, snb: 79, skeletalClass: { value: 'I', decision: 'overridden', suggested: 'II' } });
    expect(other).toMatchObject({ value: 'I', status: 'normal', proposal: { differs: true, decision: 'overridden' } });
  });

  it('without ANB nothing is proposed and the missing input is named', () => {
    const r = proposal({});
    expect(r.proposal?.suggested).toBeUndefined();
    expect(r.missing?.map((m) => m.en)).toEqual(['ANB']);
  });

  it('the printed value is the dentist’s choice only', () => {
    const t = toTable(CEPH_SCHEMA, { sna: 86, snb: 79, skeletalClass: { value: 'III', decision: 'overridden', suggested: 'II' } }, 'en');
    const row = t.rows.find((r) => r[0] === 'Skeletal class (confirmed by the dentist)')!;
    expect(row[1]).toMatchObject({ text: 'Skeletal Class III', flag: true });
    expect(JSON.stringify(t.rows)).not.toContain('Class II ');
  });
});

describe('analysis sets', () => {
  it('Steiner, Tweed and the other measurements are on by default and cover the 13 measurements the table always had', () => {
    expect(activeSetIds(CEPH_SCHEMA, {})).toEqual(['steiner', 'tweed', 'extras']);
    const on = activeKeys(CEPH_SCHEMA, {})!;
    for (const k of ['sna', 'snb', 'anb', 'wits', 'fma', 'snmp', 'lafh', 'u1sn', 'impa', 'interincisal', 'nla', 'eUpper', 'eLower']) expect(on.has(k), k).toBe(true);
    for (const k of ['aNperp', 'coA', 'facialAxis', 'convexityAngle', 'saddle', 'jarabakSum']) expect(on.has(k), k).toBe(false);
  });

  it('Steiner is complete: SNA, SNB, ANB, SND, U1–NA, L1–NB, occlusal plane to SN, GoGn–SN, interincisal', () => {
    const steiner = CEPH_SETS.find((s) => s.id === 'steiner')!;
    for (const k of ['sna', 'snb', 'anb', 'snd', 'u1na', 'u1naMm', 'l1nb', 'l1nbMm', 'occSn', 'snmp', 'interincisal']) expect(steiner.fields, k).toContain(k);
    expect(CEPH_SETS.find((s) => s.id === 'tweed')!.fields).toEqual(['fma', 'fmia', 'impa']);
  });

  it('a measurement in several analyses keeps ONE key and one value', () => {
    const owners = (key: string) => CEPH_SETS.filter((s) => s.fields.includes(key)).map((s) => s.id);
    expect(owners('impa')).toEqual(['tweed', 'downs']);
    expect(owners('fma')).toEqual(['tweed', 'ricketts', 'downs']);
    expect(owners('facialDepth')).toEqual(['ricketts', 'downs']);
    expect(owners('interincisal')).toEqual(['steiner', 'downs']);
    expect(owners('eLower')).toEqual(['extras', 'ricketts']);
    const keys = CEPH_SCHEMA.sections.flatMap((s) => s.fields.map((f) => f.key));
    expect(new Set(keys).size).toBe(keys.length);
    // IMPA typed once shows in every set that holds it
    const withTweed = interpret(CEPH_SCHEMA, { impa: 97, _sets: ['tweed'] });
    const withDowns = interpret(CEPH_SCHEMA, { impa: 97, _sets: ['downs'] });
    expect(withTweed.fields.impa.value).toBe(97);
    expect(withTweed.fields.impa.hidden).toBeUndefined();
    expect(withDowns.fields.impa.value).toBe(97);
    expect(withDowns.fields.impa.hidden).toBeUndefined();
  });

  it('values of a set that is off are kept, hidden and left out of the table', () => {
    const data = { sna: 85, coA: 99, _sets: ['steiner'] };
    expect(parseWidgetData(CEPH_SCHEMA, data).coA).toBe(99);
    expect(interpret(CEPH_SCHEMA, data).fields.coA).toMatchObject({ value: 99, hidden: true });
    const rows = toTable(CEPH_SCHEMA, data, 'en').rows.map((r) => r[0]);
    expect(rows).toContain('SNA — maxilla to cranial base');
    expect(rows.join('|')).not.toContain('Effective maxillary length');
    const on = toTable(CEPH_SCHEMA, { ...data, _sets: ['steiner', 'mcnamara'] }, 'en').rows.map((r) => r[0]);
    expect(on.join('|')).toContain('Effective maxillary length');
  });

  it('the table of a case saved before the sets existed reads as it always did', () => {
    const old = { formatVersion: 1, sna: 86, snb: 79, fma: 31, impa: 98, nla: 90 };
    const rows = toTable(CEPH_SCHEMA, old, 'en').rows.map((r) => r[0]);
    expect(rows).toEqual([
      'SNA — maxilla to cranial base',
      'SNB — mandible to cranial base',
      'ANB — jaw relationship (calculated)',
      'FMA — Frankfort–mandibular plane angle',
      'IMPA (L1–MP) — lower incisor inclination',
      'FMIA — lower incisor to Frankfort plane (calculated)',
      'Nasolabial angle',
    ]);
  });

  it('setsToShow names the sets a read value needs and nothing for one that is already shown', () => {
    expect(setsToShow(['sna', 'wits'], ['steiner', 'tweed', 'extras'])).toEqual([]);
    expect(setsToShow(['coA', 'coGn', 'lafhMm'], ['steiner'])).toEqual(['mcnamara']);
    expect(setsToShow(['saddle', 'facialDepth'], ['steiner'])).toEqual(['jarabak', 'ricketts']);
    expect(setsToShow(['impa'], ['downs'])).toEqual([]); // shown by Downs already
    expect(setsToShow(['impa'], [])).toEqual(['tweed']);
    expect(setsToShow(['cvm', 'nonsense'], [])).toEqual([]); // not in any set (always shown) or unknown
  });
});

describe('slides and web cards', () => {
  const ctx = (widgets: Record<string, unknown>, patientInfo: { gender?: string; age?: string } = {}, lang: 'en' | 'ar' = 'en'): DeckContext =>
    ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '', ...patientInfo }, widgets, output: { lang } } }) as unknown as DeckContext;

  it('a case of today looks the same: one slide with the same rows', () => {
    const pages = widgetPages(ctx({ ceph: { sna: 86, snb: 79, fma: 31, impa: 98, nla: 90 } }), 'ceph');
    expect(pages).toHaveLength(1);
    expect(pages[0].suffix).toBeUndefined();
    expect(pages[0].table.head).toEqual(['Measure', 'Value', 'Norm', 'Interpretation']);
    // the rows themselves: every measure of today's case, in the order of the form, with its value and norm (the wording of the readings is tested elsewhere)
    const cell = (c: unknown) => (typeof c === 'string' ? c : (c as { text: string }).text);
    const rows = pages[0].table.rows.map((r) => [cell(r[0]).split(' — ')[0].replace(/ (calculated)$/, ''), cell(r[1]), cell(r[2])]);
    expect(rows).toEqual([
      ['SNA', '86°', '82 ± 2°'],
      ['SNB', '79°', '80 ± 2°'],
      ['ANB', '7°', '2 ± 2°'],
      ['FMA', '31°', '25 ± 3°'],
      ['IMPA (L1–MP)', '98°', '90 ± 5°'],
      ['FMIA', '51°', '65 ± 5°'],
      ['Nasolabial angle', '90°', '102 ± 8°'],
    ]);
    expect(pages[0].table.rows.every((r) => cell(r[3]).length > 0)).toBe(true); // each reading says what it means
  });

  it('every analysis in use after the main ones gets a slide of its own, titled with its name', () => {
    const data = { sna: 86, snb: 79, impa: 98, coA: 91, coGn: 120, facialAxis: 85, saddle: 125, articular: 145, gonial: 131, _sets: ['steiner', 'tweed', 'mcnamara', 'ricketts', 'jarabak'] };
    const pages = widgetPages(ctx({ ceph: data }, { gender: 'female', age: '30' }), 'ceph');
    expect(pages.map((p) => p.suffix)).toEqual([undefined, 'McNamara', 'Ricketts', 'Jarabak (Björk polygon)']);
    const labels = pages.map((p) => p.table.rows.map((r) => (r[0] as string).split(' — ')[0].split(' (')[0]));
    expect(labels[0]).toEqual(['SNA', 'SNB', 'ANB', 'IMPA']);
    expect(labels[1]).toEqual(['Effective maxillary length', 'Effective mandibular length', 'Maxillomandibular differential']);
    expect(labels[2]).toEqual(['Facial axis']);
    expect(labels[3]).toEqual(['Saddle angle', 'Articular angle', 'Gonial angle', 'Sum of the three angles']);
    // the sex norm is printed with who it was taken for
    expect(pages[1].table.rows[0][2]).toBe('91 ± 4.3 mm (female, 18+ years)');
    // a measurement shown on a slide is not repeated on a later one
    const flat = pages.flatMap((p) => p.table.rows.map((r) => r[0]));
    expect(new Set(flat).size).toBe(flat.length);
  });

  it('an analysis in use with nothing entered makes no slide; Arabic titles and labels', () => {
    const none = widgetPages(ctx({ ceph: { sna: 86, _sets: ['steiner', 'jarabak'] } }), 'ceph');
    expect(none).toHaveLength(1);
    const ar = widgetPages(ctx({ ceph: { sna: 86, saddle: 125, _sets: ['steiner', 'jarabak'] } }, {}, 'ar'), 'ceph');
    expect(ar.map((p) => p.suffix)).toEqual([undefined, 'جاراباك (Jarabak)']);
    expect(ar[1].table.rows[0][0]).toBe('زاوية السرج (N–S–Ar)');
    expect(ar[1].table.head[0]).toBe('القياس');
  });

  it('the McNamara note for a growing patient is quiet: on the form, not on the slide', () => {
    const pages = widgetPages(ctx({ ceph: { coA: 85, _sets: ['mcnamara'] } }, { gender: 'male', age: '12' }), 'ceph');
    expect(JSON.stringify(pages)).not.toContain('growth tables');
  });

  it('is the page function of the tool, and the whole table still works for other callers', () => {
    expect(WIDGET_DEFS.ceph.pages).toBeTypeOf('function');
    expect(cephPages(CEPH_SCHEMA, { sna: 86 }, 'en')).toHaveLength(1);
    expect(WIDGET_DEFS.ceph.toTable!({ sna: 86, snb: 79 }, ctx({}) as never).rows.length).toBe(3);
  });
});

describe('chips of the new measurements find their column in the ortho specialty', () => {
  const ortho = getSpecialty('ortho');
  const c = blankCase(ortho);

  it('Steiner incisors: the same chips as the other incisor readings, so they merge', () => {
    const chips = suggestions(CEPH_SCHEMA, { u1na: 27, l1nb: 30, impa: 98, u1sn: 112 }, 'ortho');
    expect(chips.map((s) => s.text).sort()).toEqual(['Proclined lower incisors', 'Proclined upper incisors']);
    expect(chips.find((s) => s.text === 'Proclined lower incisors')!.from).toEqual(['l1nb', 'impa']);
    expect(chips.find((s) => s.text === 'Proclined upper incisors')!.from).toEqual(['u1sn', 'u1na']);
    for (const s of chips) expect(placementOf(c, ortho, s)?.where).toBe('Dental');
  });

  it('every chip any new reading can suggest has a place in the ortho specialty', () => {
    const lost: string[] = [];
    const fields = CEPH_SCHEMA.sections.flatMap((s) => [...s.fields]);
    for (const f of fields) {
      if (f.kind !== 'number' && f.kind !== 'computed') continue;
      for (let i = 0; i < 40; i++) {
        const v = f.min + ((f.max - f.min) * i) / 39;
        for (const s of suggestions(CEPH_SCHEMA, { [f.key]: v, _sets: ALL }, 'ortho', patient({ sex: 'male', ageYears: 30 }))) if (s.target !== 'findings' && !placementOf(c, ortho, s)) lost.push(`${f.key}: ${s.id}`);
      }
    }
    expect([...new Set(lost)]).toEqual([]);
  });

  it('the readings built from other readings work through the tool registry as well', () => {
    const rc = readContextFor({ patient: { gender: 'Male', age: '30' } as never, widgets: { ceph: { coA: 99.8, coGn: 134.3, _sets: ['mcnamara'] } } }, new Date('2026-10-03T12:00:00Z'));
    expect(interpret(CEPH_SCHEMA, { coA: 99.8, coGn: 134.3, _sets: ['mcnamara'] }, rc).fields.mmDiff).toMatchObject({ value: 34.5, normBasis: 'matched' });
  });
});
