import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { interpret, suggestions, toTable, type GroupReading } from '../schema';
import { placementOf } from '../suggest';
import { widgetPages } from '../slides';
import { PEDERSON_SCORES, ROOD_SIGNS, THIRD_MOLAR_SCHEMA, pedersonScore, thirdMolarReview } from './thirdMolar.tool';

const mol = (values: Record<string, unknown>): GroupReading => interpret(THIRD_MOLAR_SCHEMA, { molars: [{ id: 'a', ...values }] }).groups.molars[0];

describe('Pederson index', () => {
  it('adds angulation (1 to 4), depth (1 to 3) and ramus class (1 to 3)', () => {
    expect(PEDERSON_SCORES.winter).toEqual({ mesioangular: 1, horizontal: 2, vertical: 3, distoangular: 4 });
    expect(PEDERSON_SCORES.depth).toEqual({ A: 1, B: 2, C: 3 });
    expect(PEDERSON_SCORES.ramus).toEqual({ I: 1, II: 2, III: 3 });
    expect(pedersonScore('mesioangular', 'I', 'A')).toBe(3);
    expect(pedersonScore('distoangular', 'III', 'C')).toBe(10);
    expect(pedersonScore('horizontal', 'II', 'B')).toBe(6);
    expect(pedersonScore('vertical', 'I', 'C')).toBe(7);
    // every combination is between 3 and 10
    let n = 0;
    for (const w of Object.keys(PEDERSON_SCORES.winter)) for (const r of Object.keys(PEDERSON_SCORES.ramus)) for (const d of Object.keys(PEDERSON_SCORES.depth)) {
      const s = pedersonScore(w, r, d)!;
      expect(s).toBeGreaterThanOrEqual(3);
      expect(s).toBeLessThanOrEqual(10);
      n++;
    }
    expect(n).toBe(36);
  });

  it('is not scored for buccoangular, linguoangular, inverted or a missing entry', () => {
    for (const w of ['buccoangular', 'linguoangular', 'inverted', undefined, 'x']) expect(pedersonScore(w, 'I', 'A'), String(w)).toBeUndefined();
    expect(pedersonScore('vertical', undefined, 'A')).toBeUndefined();
    expect(pedersonScore('vertical', 'I', undefined)).toBeUndefined();
  });

  it('bands: 3 to 4 slight, 5 to 6 moderate, 7 to 10 very difficult (each limit on both sides)', () => {
    const at = (winter: string, pgClass: string, pgPosition: string) => mol({ winter, pgClass, pgPosition }).fields.pederson;
    expect(at('mesioangular', 'I', 'A')).toMatchObject({ value: 3, status: 'normal', interpretation: { en: 'Slight difficulty (score 3 to 4)' } });
    expect(at('mesioangular', 'II', 'A')).toMatchObject({ value: 4, status: 'normal' });
    expect(at('mesioangular', 'II', 'B')).toMatchObject({ value: 5, status: 'high', interpretation: { en: 'Moderate difficulty (score 5 to 6)' } });
    expect(at('horizontal', 'II', 'B')).toMatchObject({ value: 6, status: 'high' });
    expect(at('vertical', 'II', 'B')).toMatchObject({ value: 7, status: 'flag', interpretation: { en: 'Very difficult (score 7 to 10)' } });
    expect(at('distoangular', 'III', 'C')).toMatchObject({ value: 10, status: 'flag' });
    expect(at('mesioangular', 'I', 'A').derived).toBeUndefined();
    expect(mol({ winter: 'mesioangular', pgClass: 'I' }).fields.pederson.filled).toBe(false);
  });

  it('proposes the difficulty from the score with a reason, and says what is missing', () => {
    const d = (v: Record<string, unknown>) => mol(v).fields.difficulty;
    expect(d({ winter: 'mesioangular', pgClass: 'I', pgPosition: 'A' }).proposal?.suggested).toMatchObject({ value: 'slight', reason: { en: 'Pederson score 3', ar: 'درجة Pederson 3' } });
    expect(d({ winter: 'mesioangular', pgClass: 'II', pgPosition: 'B' }).proposal?.suggested?.value).toBe('moderate');
    expect(d({ winter: 'horizontal', pgClass: 'II', pgPosition: 'B' }).proposal?.suggested?.value).toBe('moderate');
    expect(d({ winter: 'vertical', pgClass: 'II', pgPosition: 'B' }).proposal?.suggested?.value).toBe('very');
    expect(d({ winter: 'mesioangular', pgClass: 'II', pgPosition: 'A' }).proposal?.suggested?.value).toBe('slight');
    const none = d({ winter: 'inverted', pgClass: 'II', pgPosition: 'A' });
    expect(none.proposal?.suggested).toBeUndefined();
    expect(none.missing?.[0].en).toContain('Pederson score');
    expect(d({}).filled).toBe(false);
  });

  it('prints the dentist’s choice only', () => {
    const data = { molars: [{ id: 'a', tooth: ['38'], winter: 'mesioangular', pgClass: 'II', pgPosition: 'B', difficulty: { value: 'very', decision: 'overridden', suggested: 'moderate' } }] };
    const rows = toTable(THIRD_MOLAR_SCHEMA, data, 'en').rows.map((r) => (typeof r[1] === 'string' ? r[1] : r[1].text));
    expect(rows).toContain('Very difficult');
    expect(rows).not.toContain('Moderate difficulty');
  });
});

describe('Winter, Pell & Gregory, root form', () => {
  it('records the Winter angulations, the class I to III and the position A to C, in both languages', () => {
    const g = mol({ winter: 'distoangular', pgClass: 'III', pgPosition: 'C', rootForm: 'curved' });
    expect(g.fields.winter.display).toEqual({ en: 'Distoangular: leaning away from the second molar', ar: 'Distoangular: مائل بعيدًا عن الضرس الثاني' });
    expect(g.fields.pgClass.display.en).toBe('Class III: the tooth lies wholly or mostly in the ramus');
    expect(g.fields.pgPosition.display.en).toBe('Position C: below the neck of the second molar');
    expect(g.fields.rootForm.display.en).toBe('Curved or hooked roots');
    const winter = THIRD_MOLAR_SCHEMA.sections[0].fields[0];
    if (winter.kind !== 'repeat') throw new Error('repeat expected');
    const opts = (k: string) => (winter.fields.find((f) => f.key === k) as unknown as { options: { value: string }[] }).options.map((o) => o.value);
    expect(opts('winter')).toEqual(['mesioangular', 'horizontal', 'vertical', 'distoangular', 'buccoangular', 'linguoangular', 'inverted']);
    expect(opts('pgClass')).toEqual(['I', 'II', 'III']);
    expect(opts('pgPosition')).toEqual(['A', 'B', 'C']);
  });
});

describe('Rood & Shehab signs and the relation to the nerve canal', () => {
  it('has seven signs: four on the root, three on the canal', () => {
    expect(ROOD_SIGNS).toHaveLength(7);
    expect(ROOD_SIGNS.slice(0, 4).map((s) => s.en)).toEqual(['Darkening of the root', 'Deflection of the root', 'Narrowing of the root', 'Dark and bifid root tip']);
    expect(ROOD_SIGNS.slice(4).map((s) => s.en)).toEqual(['Break in the white line of the canal', 'Diversion of the canal', 'Narrowing of the canal']);
    for (const s of ROOD_SIGNS) expect(s.ar.length).toBeGreaterThan(3);
  });

  it('no sign: no note; one or more: a flagged note with the count and the IAN chip', () => {
    expect(thirdMolarReview({ tooth: ['38'] })).toEqual([]);
    expect(mol({ tooth: ['38'], ianSigns: [] }).notes).toEqual([]);
    const one = mol({ tooth: ['38'], ianSigns: ['canalDiverted'] });
    expect(one.notes).toHaveLength(1);
    expect(one.notes[0]).toMatchObject({ tone: 'flag', text: { en: '1 of the 7 radiographic signs of a close relation to the nerve canal is present: a CBCT is usually considered' } });
    const three = mol({ tooth: ['48'], ianSigns: ['rootDark', 'lineBroken', 'canalNarrow'] });
    expect(three.notes[0].text?.en).toBe('3 of the 7 radiographic signs of a close relation to the nerve canal are present: a CBCT is usually considered');
    expect(three.notes[0].text?.ar).toContain('3 من 7');
    expect(three.fields.ianSigns.display.en).toBe('Darkening of the root, Break in the white line of the canal, Narrowing of the canal');
  });

  it('the relation choices: separate is fine, the others are flagged or suggest the chip', () => {
    expect(mol({ ianRelation: 'separate' }).fields.ianRelation.status).toBe('normal');
    expect(mol({ ianRelation: 'overlap' }).fields.ianRelation.suggest.map((s) => s.text)).toEqual(['Proximity to IAN canal']);
    expect(mol({ ianRelation: 'cbctContact' })).toMatchObject({ fields: { ianRelation: { status: 'flag' } } });
    expect(mol({ ianRelation: 'cbctThrough' }).fields.ianRelation.status).toBe('flag');
  });

  it('quiet notes: a tooth that is not a third molar, and an upper third molar', () => {
    expect(thirdMolarReview({ tooth: ['36'] }).map((n) => n.key)).toEqual(['notThird']);
    expect(thirdMolarReview({ tooth: ['18'] }).map((n) => n.key)).toEqual(['upper']);
    expect(thirdMolarReview({ tooth: ['28'], ianSigns: ['rootDark'] }).map((n) => n.key)).toEqual(['upper', 'ianSigns']);
    expect(thirdMolarReview({ tooth: ['38'] })).toEqual([]);
    expect(thirdMolarReview({}).length).toBe(0);
  });

  it('the chip is a column of the surgery specialty', () => {
    const sp = BUILT_IN_SPECIALTIES.surgery;
    const s = suggestions(THIRD_MOLAR_SCHEMA, { molars: [{ id: 'a', tooth: ['38'], ianSigns: ['rootDark'], ianRelation: 'overlap' }] }, 'surgery');
    expect(s.map((x) => x.text)).toEqual(['Proximity to IAN canal']);
    const p = placementOf(blankCase(sp), sp, s[0]);
    expect(p?.where).toBe('Clinical / Radiographic');
    expect(p?.presets).toContain('Proximity to IAN canal');
  });
});

describe('the slides', () => {
  const ctx = (data: unknown, lang: 'en' | 'ar' = 'en') => ({ c: { patient: {}, widgets: { thirdMolar: data }, output: { lang } } }) as unknown as DeckContext;
  const data = { molars: [{ id: 'a', tooth: ['38'], winter: 'mesioangular', pgClass: 'II', pgPosition: 'B', ianSigns: ['rootDark'], difficulty: { value: 'moderate', decision: 'accepted', suggested: 'moderate' } }, { id: 'e' }, { id: 'b', tooth: ['48'], winter: 'vertical' }] };

  it('one slide per tooth, with the score, the dentist’s difficulty and the flagged canal note', () => {
    const en = widgetPages(ctx(data), 'thirdMolar');
    expect(en.map((p) => p.suffix)).toEqual(['Third molar: tooth 38', 'Third molar: tooth 48']);
    const rows = en[0].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows.map((r) => r[0])).toEqual(['Angulation (Winter)', 'Space behind the second molar (Pell & Gregory class)', 'Depth (Pell & Gregory position)', 'Pederson score', 'Expected difficulty', 'Signs on the radiograph of a close relation to the nerve canal (Rood & Shehab)', 'Check']);
    expect(rows[3][1]).toBe('5');
    expect(rows[4][1]).toBe('Moderate difficulty');
    expect(rows[5][1]).toBe('Darkening of the root');
    expect(en[0].table.rows.at(-1)![2]).toMatchObject({ flag: true });
    const ar = widgetPages(ctx(data, 'ar'), 'thirdMolar');
    expect(ar[0].suffix).toBe('ضرس العقل: السن 38');
    expect(ar[0].table.rows[4][1]).toMatchObject({ text: 'صعوبة متوسطة' });
  });
});
