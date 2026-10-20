import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { PERMANENT_FDI } from '@/features/specialties/widgets/teeth/numbering';
import { pointKeyOfItem } from '../pointPhotos';
import { deriveDiagnosis } from './autoDiagnosis';
import { chartOf, chartPerTooth } from './cycle.testkit';

const caseOf = (widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('endo'));
  c.widgets = widgets;
  c.output = { ...c.output, lang };
  return c;
};
const derive = (c: ReturnType<typeof caseOf>, lang: 'en' | 'ar' = 'en') => deriveDiagnosis(c, getSpecialty(c.specialty), BUILTIN_TREE, lang, { taught: {} });
const PULP = 'caries.deep';

describe('one row for the teeth chosen together', () => {
  it('teeth chosen in one go are ONE row, with the id every older version gave the option', () => {
    const items = derive(caseOf({ teeth: chartOf({ '16': [PULP], '46': [PULP] }) }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: PULP, option: PULP, teeth: ['16', '46'], text: 'Caries · deep: 16, 46' });
    expect(items[0]!.merged).toBeUndefined();
    expect(pointKeyOfItem(items[0]!)).toBe(`i:teeth|${PULP}`);
  });

  it('teeth chosen one by one are one row for each tooth, with its own words, key and teeth', () => {
    const items = derive(caseOf({ teeth: chartPerTooth({ '16': [PULP], '46': [PULP] }) }));
    expect(items.map((i) => [i.id, i.text, i.teeth])).toEqual([
      [`${PULP}@16`, 'Caries · deep: 16', ['16']],
      [`${PULP}@46`, 'Caries · deep: 46', ['46']],
    ]);
    expect(items.map(pointKeyOfItem)).toEqual([`i:teeth|${PULP}@16`, `i:teeth|${PULP}@46`]);
    // each says what the option was called while it was ONE row, so a chip written that way is the same problem (an older case, an older device)
    expect(items[0]).toMatchObject({ from: PULP, merged: ['Caries · deep: 16, 46'], legacy: expect.arrayContaining(['Caries · deep: 16, 46']) });
    expect(items[1]!.from).toBe(PULP);
  });

  it('two groups of one option are two rows; a tooth left out of any group is a row of its own; each has the same rank and teach key', () => {
    const c = caseOf({ teeth: chartOf({ '16': [PULP], '26': [PULP], '46': [PULP], '36': [PULP], '11': [PULP] }, { _groups: { [PULP]: [['16', '26'], ['46', '36']] } }) });
    const items = derive(c);
    expect(items.map((i) => [i.id, i.teeth])).toEqual([
      [`${PULP}@16,26`, ['16', '26']],
      [`${PULP}@11`, ['11']],
      [`${PULP}@46,36`, ['46', '36']],
    ]);
    expect(items.map((i) => i.text)).toEqual(['Caries · deep: 16, 26', 'Caries · deep: 11', 'Caries · deep: 46, 36']);
    expect(new Set(items.map((i) => i.teachKey)).size).toBe(1);
    expect(items.map((i) => i.order)).toEqual([0, 1, 2]);
  });

  it('a whole mouth, an arch or a quarter stays one row, chosen together or not', () => {
    const mouth = Object.fromEntries(PERMANENT_FDI.map((f) => [f, ['periodontal.calculus']]));
    for (const chart of [chartOf(mouth), chartPerTooth(mouth)]) {
      const items = derive(caseOf({ teeth: chart }));
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ id: 'periodontal.calculus', text: 'Calculus: full mouth' });
    }
    // an arch chosen together with one more tooth chosen alone: the arch is one row, the tooth another
    const upper = Object.fromEntries(PERMANENT_FDI.slice(0, 16).map((f) => [f, ['wear']]));
    const items = derive(caseOf({ teeth: chartOf({ ...upper, '46': ['wear'] }, { _groups: { wear: [PERMANENT_FDI.slice(0, 16)] } }) }));
    expect(items.map((i) => i.text)).toEqual(['Wear: upper arch', 'Wear: 46']);
  });

  it('a big group is one row with a short id that still names the same teeth', () => {
    const teeth = Object.fromEntries(['18', '17', '16', '15', '14', '13', '12', '11', '21', '22'].map((f) => [f, ['wear']]));
    const ten = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22'];
    const items = derive(caseOf({ teeth: chartOf({ ...teeth, '46': ['wear'] }, { _groups: { wear: [ten] } }) }));
    expect(items.map((i) => i.text)).toEqual(['Wear: 10 teeth', 'Wear: 46']);
    expect(items[0]!.id).toMatch(/^wear@m[0-9a-f]{13}$/);
    expect(items[1]!.id).toBe('wear@46');
  });

  it('is worded in the language of the case', () => {
    const items = derive(caseOf({ teeth: chartPerTooth({ '16': [PULP], '46': [PULP] }) }, 'ar'), 'ar');
    expect(items).toHaveLength(2);
    expect(items[0]!.text).toMatch(/: 16$/);
    expect(items[1]!.text).toMatch(/: 46$/);
    expect(items[0]!.text.split(':')[0]).toBe(items[1]!.text.split(':')[0]);
  });

  it('the rows of different options do not mix', () => {
    const items = derive(caseOf({ teeth: chartPerTooth({ '16': [PULP, 'missing'], '46': ['missing'] }) }));
    expect(items.map((i) => i.id).sort()).toEqual(['missing@16', 'missing@46', PULP].sort());
  });
});
