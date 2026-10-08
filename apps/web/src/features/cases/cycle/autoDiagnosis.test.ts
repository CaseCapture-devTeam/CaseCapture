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
    const wear = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12', '11'].map((f) => [f, ['wear.erosion']]));
    expect(derive(caseOf('prostho', { teeth: chartOf(wear) }))[0].text).toBe('Wear · erosion: 8 teeth');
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
