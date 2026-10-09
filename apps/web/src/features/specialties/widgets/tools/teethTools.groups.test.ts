import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { tool as teeth } from './teeth.tool';
import { tool as teethPlan } from './teethPlan.tool';

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const chart = (status: Record<string, string[]>, extra: Record<string, unknown> = {}) => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(status).map(([f, s]) => [f, { status: s }])), ...extra });
const plan = (items: Record<string, string[]>) => ({ formatVersion: 1, teeth: Object.fromEntries(Object.entries(items).map(([f, p]) => [f, { plan: p }])) });
const on = (list: string[], value: string[]) => Object.fromEntries(list.map((f) => [f, value]));
const ctxOf = (widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('prostho'));
  c.widgets = widgets;
  c.output = { ...c.output, lang };
  return { c };
};
const findings = (data: unknown, widgets: Record<string, unknown> = {}, lang: 'en' | 'ar' = 'en') => teeth.def.toTable!(data, ctxOf({ teeth: data, ...widgets }, lang)).rows;
const planned = (data: unknown, widgets: Record<string, unknown> = {}, lang: 'en' | 'ar' = 'en') => teethPlan.def.toTable!(data, ctxOf({ teethPlan: data, ...widgets }, lang)).rows;

describe('the tooth chart table (slides, PDF, web page, team page) names a group by its words', () => {
  it('a finding on the full mouth, an arch or a quarter reads as that, in the language of the export', () => {
    expect(findings(chart(on(MOUTH, ['wear'])))).toEqual([['Wear', 'Full mouth']]);
    expect(findings(chart(on(MOUTH.slice(0, 16), ['wear'])))).toEqual([['Wear', 'Upper arch']]);
    expect(findings(chart(on(MOUTH.slice(16), ['wear'])))).toEqual([['Wear', 'Lower arch']]);
    expect(findings(chart(on(['48', '47', '46', '45', '44', '43', '42', '41'], ['caries'])))).toEqual([['Caries', 'Lower right']]);
    expect(findings(chart(on(MOUTH, ['wear'])), {}, 'ar')[0]![1]).toBe('الفم كامل');
  });

  it('a near miss, a short list and a different numbering stay a list of numbers, and each row is worded on its own', () => {
    const rows = findings(chart({ ...on(MOUTH.filter((f) => f !== '18'), ['wear']), '16': ['wear', 'caries'], '26': ['caries'] }));
    expect(rows).toHaveLength(2);
    const byName = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    expect(byName.Wear!.split(', ')).toHaveLength(30); // not 18, and 26 holds only caries
    expect(byName.Caries).toBe('16, 26');
    expect(findings(chart(on(MOUTH, ['missing']), { system: 'Universal' }))).toEqual([['Missing', 'Full mouth']]);
    expect(findings(chart({ '16': ['wear'] }, { system: 'Universal' }))).toEqual([['Wear', '3']]);
  });

  it('follows the dentition of the chart: a primary mouth is 20 teeth, and the 32 permanent teeth of a mixed chart are no group', () => {
    const primary = ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65', '85', '84', '83', '82', '81', '71', '72', '73', '74', '75'];
    expect(findings(chart(on(primary, ['caries']), { dentition: 'primary' }))).toEqual([['Caries', 'Full mouth']]);
    expect(findings(chart({ ...on(MOUTH, ['caries']), '55': ['caries'] }, { dentition: 'mixed' }))[0]![1]).not.toBe('Full mouth');
  });

  it('keeps the notes of "Other" (a list of teeth with their notes)', () => {
    const rows = findings(chart(on(MOUTH, ['other'])));
    expect(rows[0]![1]).toContain('18');
  });
});

describe('the treatment plan chart table names a group by its words', () => {
  it('a treatment planned on the full mouth, an arch or a quarter', () => {
    expect(planned(plan(on(MOUTH, ['crown'])))).toEqual([['Crown', 'Full mouth']]);
    expect(planned(plan(on(MOUTH.slice(0, 16), ['whitening'])))).toEqual([['Whitening', 'Upper arch']]);
    expect(planned(plan(on(['11', '12', '13', '14', '15', '16', '17', '18'], ['crown'])))).toEqual([['Crown', 'Upper right']]);
    expect(planned(plan(on(MOUTH, ['crown'])), {}, 'ar')[0]![1]).toBe('الفم كامل');
  });

  it('other treatments in the same table stay lists, each row on its own', () => {
    const rows = planned(plan({ ...on(MOUTH, ['crown']), '36': ['crown', 'rct'], '46': ['crown', 'rct'] }));
    const byName = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    expect(byName.Crown).toBe('Full mouth');
    expect(byName['Root canal']).toBe('46, 36');
  });

  it('follows the dentition and the numbering of the findings chart of the case', () => {
    const primary = ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65', '85', '84', '83', '82', '81', '71', '72', '73', '74', '75'];
    expect(planned(plan(on(primary, ['sealant'])), { teeth: chart({}, { dentition: 'primary', system: 'Universal' }) })).toEqual([['Sealant', 'Full mouth']]);
    expect(planned(plan({ '16': ['crown'] }), { teeth: chart({}, { system: 'Universal' }) })).toEqual([['Crown', '3']]);
  });
});
