import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { implantPages } from '../repeatPages';
import { interpret, suggestions, toTable, type GroupReading } from '../schema';
import { placementOf } from '../suggest';
import { widgetPages } from '../slides';
import { ABUTMENT_NORMS, ABUTMENT_SCHEMA, abutmentGrade } from './abutmentEval.tool';

const grp = (values: Record<string, unknown>): GroupReading => interpret(ABUTMENT_SCHEMA, { abutments: [{ id: 'a', ...values }] }).groups.abutments[0];

describe('abutment evaluation: every limit, both sides', () => {
  it('crown-root ratio = crown ÷ root: 0.67 (2:3) or better is ideal, up to 1 is the minimum, above 1 is poor', () => {
    const ratio = (c: number, r: number) => grp({ crownLength: c, rootLength: r }).fields.ratio;
    expect(ratio(8, 12)).toMatchObject({ value: 0.67, status: 'normal', interpretation: { en: 'About 2:3 or better: the ideal ratio' } });
    expect(ratio(8.5, 12).value).toBe(0.71);
    expect(ratio(8.5, 12)).toMatchObject({ status: 'none', interpretation: { en: 'Between 2:3 and 1:1: acceptable at the minimum' } });
    expect(ratio(10, 10)).toMatchObject({ value: 1, status: 'none' });
    expect(ratio(10.5, 10)).toMatchObject({ value: 1.05, status: 'flag', interpretation: { en: 'Worse than 1:1: a poor ratio for an abutment' } });
    expect(ratio(6, 12)).toMatchObject({ value: 0.5, status: 'normal' });
    expect(ABUTMENT_NORMS.ratio).toEqual({ ideal: 0.67, minimum: 1 });
  });

  it('the ratio is worked out, never typed, and needs both lengths', () => {
    expect(grp({ crownLength: 8 }).fields.ratio.filled).toBe(false);
    expect(grp({ crownLength: 8, rootLength: 12 }).fields.ratio.derived).toBeUndefined();
    expect(interpret(ABUTMENT_SCHEMA, { abutments: [{ id: 'a', ratio: 5, crownLength: 8, rootLength: 12 }] }).groups.abutments[0].fields.ratio.value).toBe(0.67);
  });

  it('probing depth: 3 mm or less healthy, deeper than 3 high, 5 mm or more deep (with the chip)', () => {
    const probe = (v: number) => grp({ probing: v }).fields.probing;
    expect(probe(3)).toMatchObject({ status: 'normal', interpretation: { en: 'Within the healthy range (3 mm or less)' } });
    expect(probe(3.5)).toMatchObject({ status: 'high', interpretation: { en: 'Deeper than 3 mm' } });
    expect(probe(4.5)).toMatchObject({ status: 'high', interpretation: { en: 'Deeper than 3 mm' } });
    expect(probe(5)).toMatchObject({ status: 'high', interpretation: { en: '5 mm or more: periodontal treatment comes first' } });
    expect(probe(4.5).suggest).toEqual([]);
    expect(probe(5).suggest.map((s) => s.text)).toEqual(['Periodontally involved']);
  });

  it('ferrule: under 1.5 mm is low, 1.5 mm or more is fine', () => {
    expect(grp({ ferrule: 1 }).fields.ferrule).toMatchObject({ status: 'low', interpretation: { en: 'Less than 1.5 mm: crown lengthening or extrusion is often considered' } });
    expect(grp({ ferrule: 1.4 }).fields.ferrule.status).toBe('low');
    expect(grp({ ferrule: 1.5 }).fields.ferrule).toMatchObject({ status: 'normal', interpretation: { en: '1.5 mm or more of ferrule' } });
  });

  it('mobility grade 3 is flagged, grade 0 is normal', () => {
    expect(grp({ mobility: '3' }).fields.mobility.status).toBe('flag');
    expect(grp({ mobility: '0' }).fields.mobility.status).toBe('normal');
    expect(grp({ mobility: '2' }).fields.mobility.status).toBe('none');
  });
});

describe('abutment grade: proposed, the dentist confirms', () => {
  const base = { ratio: 0.5, mobility: '0' };
  it('poor: mobility 3 or a ratio worse than 1:1 (on either side of the limit)', () => {
    expect(abutmentGrade({ ...base, mobility: '3' }).grade).toBe('poor');
    expect(abutmentGrade({ ...base, ratio: 1.01 }).grade).toBe('poor');
    expect(abutmentGrade({ ...base, ratio: 1.004 }).grade).toBe('questionable'); // rounds to 1: the same rounding as the ratio line
    expect(abutmentGrade({ ...base, ratio: 1 }).grade).toBe('questionable');
  });

  it('questionable: each doubtful factor on its own, on both sides of its limit', () => {
    expect(abutmentGrade({ ...base, mobility: '1' }).grade).toBe('favourable');
    expect(abutmentGrade({ ...base, mobility: '2' }).grade).toBe('questionable');
    expect(abutmentGrade({ ...base, ratio: 0.67 }).grade).toBe('favourable');
    expect(abutmentGrade({ ...base, ratio: 0.68 }).grade).toBe('questionable');
    expect(abutmentGrade({ ...base, probing: 4.5 }).grade).toBe('favourable');
    expect(abutmentGrade({ ...base, probing: 5 }).grade).toBe('questionable');
    expect(abutmentGrade({ ...base, ferrule: 1.5 }).grade).toBe('favourable');
    expect(abutmentGrade({ ...base, ferrule: 1.4 }).grade).toBe('questionable');
    for (const endo of ['vital', 'treatedSound']) expect(abutmentGrade({ ...base, endo }).grade, endo).toBe('favourable');
    for (const endo of ['treatedFaulty', 'needsTreatment']) expect(abutmentGrade({ ...base, endo }).grade, endo).toBe('questionable');
    for (const remaining of ['walls3', 'walls2']) expect(abutmentGrade({ ...base, remaining }).grade, remaining).toBe('favourable');
    for (const remaining of ['walls1', 'none']) expect(abutmentGrade({ ...base, remaining }).grade, remaining).toBe('questionable');
  });

  it('poor wins over questionable; the reasons say what decided', () => {
    const r = abutmentGrade({ ratio: 1.2, mobility: '2', probing: 6 });
    expect(r.grade).toBe('poor');
    expect(r.reasons.map((x) => x.en)).toEqual(['crown-root ratio 1.2 (worse than 1:1)']);
    const q = abutmentGrade({ ratio: 0.8, mobility: '2', ferrule: 1 });
    expect(q.reasons.map((x) => x.en)).toEqual(['mobility grade 2', 'crown-root ratio 0.8 (between 2:3 and 1:1)', 'ferrule 1 mm']);
    expect(q.reasons[0].ar).toBe('حركة من الدرجة 2');
  });

  it('is proposed in the form from the entries, and names what is missing', () => {
    const g = grp({ crownLength: 8, rootLength: 12, mobility: '1', ferrule: 2 }).fields.grade;
    expect(g.proposal?.suggested).toMatchObject({ value: 'favourable', reason: { en: 'no limiting factor among the entries' } });
    expect(g.filled).toBe(false);
    const q = grp({ crownLength: 8, rootLength: 6, mobility: '2' }).fields.grade;
    expect(q.proposal?.suggested).toMatchObject({ value: 'poor' });
    const none = grp({ mobility: '1' }).fields.grade;
    expect(none.proposal?.suggested).toBeUndefined();
    expect(none.missing?.map((m) => m.en)).toEqual(['Crown-root ratio (enter the crown and the root lengths)']);
    expect(grp({ crownLength: 8, rootLength: 12 }).fields.grade.missing?.map((m) => m.en)).toEqual(['Mobility']);
  });

  it('prints the dentist’s choice only', () => {
    const data = { abutments: [{ id: 'a', tooth: ['14'], crownLength: 8, rootLength: 12, mobility: '1', grade: { value: 'questionable', decision: 'overridden', suggested: 'favourable' } }] };
    const rows = toTable(ABUTMENT_SCHEMA, data, 'en').rows.map((r) => (typeof r[1] === 'string' ? r[1] : r[1].text));
    expect(rows).toContain('Questionable abutment');
    expect(JSON.stringify(toTable(ABUTMENT_SCHEMA, data, 'en'))).not.toContain('no limiting factor');
  });
});

describe('abutment chips land in the prosthodontic columns', () => {
  const sp = BUILT_IN_SPECIALTIES.prostho;
  it('every chip is a preset of a column of the specialty', () => {
    const data = { abutments: [{ id: 'a', tooth: ['14'], probing: 6, endo: 'treatedSound', remaining: 'walls1' }] };
    const s = suggestions(ABUTMENT_SCHEMA, data, 'prostho');
    expect(s.map((x) => x.text).sort()).toEqual(['Endodontically treated', 'Insufficient tooth structure', 'Periodontally involved']);
    const c = blankCase(sp);
    for (const x of s) {
      const p = placementOf(c, sp, x);
      expect(p?.where, x.text).toBe('Findings');
      expect(p?.presets, x.text).toContain(x.text);
    }
  });
});

describe('the slide', () => {
  const ctx = (widgets: unknown, lang: 'en' | 'ar' = 'en') => ({ c: { patient: {}, widgets: { abutmentEval: widgets }, output: { lang } } }) as unknown as DeckContext;
  it('one slide per abutment tooth, empty ones skipped, in English and Arabic', () => {
    const data = { abutments: [{ id: 'a', tooth: ['14'], crownLength: 12, rootLength: 10, mobility: '3' }, { id: 'e' }, { id: 'b', tooth: ['16'], mobility: '0' }] };
    const en = widgetPages(ctx(data), 'abutmentEval');
    expect(en).toHaveLength(2);
    expect(en[0].suffix).toBe('Abutment: tooth 14');
    const flat = en[0].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(flat.map((r) => r[0])).toEqual(['Clinical crown (from the bone crest to the tip of the crown)', 'Root held by bone (from the bone crest to the apex)', 'Crown-root ratio (crown ÷ root)', 'Mobility (Miller)']);
    expect(flat[3][1]).toBe('Grade 3: severe, or the tooth moves up and down');
    expect(en[0].table.rows[2][1]).toMatchObject({ text: '1.2', flag: true });
    const ar = widgetPages(ctx(data, 'ar'), 'abutmentEval');
    expect(ar[0].suffix).toBe('دعامة: السن 14');
    expect(implantPages(ABUTMENT_SCHEMA, undefined, 'en')).toEqual([]);
  });
});
