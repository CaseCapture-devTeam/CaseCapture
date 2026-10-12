import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { deriveDiagnosis } from './autoDiagnosis';
import { chartOf } from './cycle.testkit';

const caseOf = (specialty: string, widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty(specialty));
  c.widgets = widgets;
  c.output = { ...c.output, lang };
  return c;
};
const derive = (c: ReturnType<typeof caseOf>, lang: 'en' | 'ar' = 'en') => deriveDiagnosis(c, getSpecialty(c.specialty), BUILTIN_TREE, lang, { taught: {} });

/** The 32 permanent teeth, as a chart draws them. */
const PERMANENT = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];

describe('the diagnosis the tooth chart implies', () => {
  it('writes one item per recorded option, grouped over the teeth, worded like the plan chips', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'], '46': ['missing'] }) });
    const items = derive(c);
    expect(items.map((i) => i.text)).toEqual(['Missing: 46, 36', 'Caries · deep: 16, 26']);
    expect(items[0]).toMatchObject({ id: 'missing', tool: 'teeth', kind: 'tooth', option: 'missing', root: 'missing', teeth: ['46', '36'] });
    expect(items[1].teeth).toEqual(['16', '26']);
  });

  it('writes a count instead of a long list of teeth (more than six)', () => {
    const many = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12'].map((f) => [f, ['missing']]));
    const items = derive(caseOf('prostho', { teeth: chartOf(many) }));
    expect(items.map((i) => i.text)).toEqual(['Missing teeth: 7']);
    const six = Object.fromEntries(['18', '17', '16', '15', '14', '13'].map((f) => [f, ['caries']]));
    expect(derive(caseOf('prostho', { teeth: chartOf(six) }))[0].text).toBe('Caries: 18, 17, 16, 15, 14, 13');
    const wear = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12', '21'].map((f) => [f, ['wear.erosion']]));
    expect(derive(caseOf('prostho', { teeth: chartOf(wear) }))[0].text).toBe('Wear · erosion: 8 teeth');
  });

  it('names teeth that are exactly a group by its words, in the language of the case, before any count', () => {
    const on = (ids: string[], status: string) => chartOf(Object.fromEntries(ids.map((f) => [f, [status]])));
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT, 'wear.erosion') }))[0].text).toBe('Wear · erosion: full mouth');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT, 'missing') }))[0].text).toBe('Missing: full mouth');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT, 'wear') }, 'ar'), 'ar')[0].text).toBe('تآكل: الفم كامل');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT.slice(0, 16), 'wear') }))[0].text).toBe('Wear: upper arch');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT.slice(16), 'wear') }))[0].text).toBe('Wear: lower arch');
    expect(derive(caseOf('prostho', { teeth: on(['18', '17', '16', '15', '14', '13', '12', '11'], 'caries') }))[0].text).toBe('Caries: upper right');
  });

  it('keeps the count for a long list that is no group, and numbers for a short one (a near miss is not a group)', () => {
    const on = (ids: string[], status: string) => chartOf(Object.fromEntries(ids.map((f) => [f, [status]])));
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT.slice(0, 15), 'wear') }))[0].text).toBe('Wear: 15 teeth');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT.slice(0, 7), 'caries') }))[0].text).toBe('Caries: 7 teeth');
    expect(derive(caseOf('prostho', { teeth: on(PERMANENT.slice(0, 7), 'caries') }, 'ar'), 'ar')[0].text).toBe('تسوس: 7 أسنان');
  });

  it('follows the dentition of the chart: a primary mouth is 20 teeth, a permanent mouth of a mixed chart is no group', () => {
    const primary = Object.fromEntries(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65', '85', '84', '83', '82', '81', '71', '72', '73', '74', '75'].map((f) => [f, ['caries']]));
    expect(derive(caseOf('pedo', { teeth: chartOf(primary, { dentition: 'primary' }) }))[0].text).toBe('Caries: full mouth');
    const mixed = Object.fromEntries([...PERMANENT, '55'].map((f) => [f, ['caries']]));
    expect(derive(caseOf('pedo', { teeth: chartOf(mixed, { dentition: 'mixed' }) }))[0].text).toBe('Caries: 33 teeth');
  });

  it('numbers the teeth the way the chart does', () => {
    const items = derive(caseOf('prostho', { teeth: chartOf({ '16': ['caries'] }, { system: 'Universal' }) }));
    expect(items[0].text).toBe('Caries: 3');
  });

  it('writes in the language of the case (Arabic)', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '16': ['caries.deep'], '36': ['missing'] }) }, 'ar');
    expect(derive(c, 'ar').map((i) => i.text)).toEqual(['مفقود: 36', 'تسوس · عميق: 16']);
    const many = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12'].map((f) => [f, ['missing']]));
    expect(derive(caseOf('prostho', { teeth: chartOf(many) }, 'ar'), 'ar')[0].text).toBe('مفقود: 7 أسنان');
  });

  it('does not write the "other (note)" option', () => {
    const items = derive(caseOf('prostho', { teeth: chartOf({ '16': ['other'] }) }));
    expect(items).toEqual([]);
  });

  it('puts each item in the column of its specialty, and says which', () => {
    const c = caseOf('prostho', { teeth: chartOf({ '36': ['missing'], '16': ['caries'] }) });
    const items = derive(c);
    expect(items.find((i) => i.option === 'missing')!.problem).toEqual({ slot: '0', column: 'Missing / failing teeth' });
    expect(items.find((i) => i.option === 'caries')!.problem).toEqual({ slot: '2', column: 'Findings' });
  });

  it('gives a case with no records, or a specialty with no tooth chart, no items', () => {
    expect(derive(caseOf('prostho', {}))).toEqual([]);
    expect(derive(caseOf('tmd', {}))).toEqual([]);
  });
});

describe('the plain names in the diagnosis', () => {
  it('writes an option the way a dentist says it, and remembers the older path wording of the same record', () => {
    const items = derive(caseOf('perio', { teeth: chartOf({ '16': ['periodontal.calculus'], '26': ['periodontal.calculus'], '11': ['discoloured.stain'] }) }));
    expect(items.map((i) => i.text)).toEqual(['Calculus: 16, 26', 'Stains: 11']);
    expect(items.map((i) => i.legacy)).toEqual([['Pocket · calculus: 16, 26'], ['Discoloured · surface stain: 11']]);
    expect(derive(caseOf('perio', { teeth: chartOf({ '16': ['periodontal.calculus'] }) }), 'ar')[0].text).toBe('جير: 16');
  });

  it('has no older wording for an option whose plain name is its path', () => {
    const [item] = derive(caseOf('prostho', { teeth: chartOf({ '16': ['caries.deep'] }) }));
    expect(item.text).toBe('Caries · deep: 16');
    expect(item.legacy).toBeUndefined();
  });
});
