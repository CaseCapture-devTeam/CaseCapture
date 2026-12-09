import { describe, expect, it } from 'vitest';
import en from '@/i18n/en';
import ar from '@/i18n/ar';
import { mouthRows } from './mouthMap';
import { ARCH_ORDER, teethOf, type Dentition } from './numbering';
import { GROUP_IDS, groupIdOf, groupInRows, groupOfId, groupTeeth, groupTextOf, groupWordingsOf, groupWords, groupedTeeth, scopeOf, scopeTeeth, teethListText, toothGroupOf } from './toothGroups';

const DENTITIONS: Dentition[] = ['permanent', 'primary', 'mixed'];
const without = (teeth: readonly string[], drop: string) => teeth.filter((f) => f !== drop);

describe('what is a group of teeth', () => {
  it.each(DENTITIONS)('the whole mouth of a %s chart is the full mouth, in any order', (d) => {
    const all = teethOf(d);
    expect(toothGroupOf(all, d)).toEqual({ kind: 'whole' });
    expect(toothGroupOf([...all].reverse(), d)).toEqual({ kind: 'whole' });
    expect(toothGroupOf(new Set(all), d)).toEqual({ kind: 'whole' });
  });

  it('is the upper or the lower arch of the chart that is drawn (permanent, primary, mixed)', () => {
    expect(toothGroupOf(ARCH_ORDER.permanent.upper, 'permanent')).toEqual({ kind: 'upper' });
    expect(toothGroupOf(ARCH_ORDER.permanent.lower, 'permanent')).toEqual({ kind: 'lower' });
    expect(toothGroupOf(ARCH_ORDER.primary.upper, 'primary')).toEqual({ kind: 'upper' });
    expect(toothGroupOf(ARCH_ORDER.primary.lower, 'primary')).toEqual({ kind: 'lower' });
    // in a mixed chart the upper arch holds the permanent AND the primary upper teeth
    expect(toothGroupOf([...ARCH_ORDER.permanent.upper, ...ARCH_ORDER.primary.upper], 'mixed')).toEqual({ kind: 'upper' });
    expect(toothGroupOf([...ARCH_ORDER.permanent.lower, ...ARCH_ORDER.primary.lower], 'mixed')).toEqual({ kind: 'lower' });
  });

  it('is one quarter of the chart: eight permanent teeth, five primary ones, thirteen in a mixed chart', () => {
    expect(toothGroupOf(['11', '12', '13', '14', '15', '16', '17', '18'], 'permanent')).toEqual({ kind: 'quadrant', quadrant: 'UR' });
    expect(toothGroupOf(['21', '22', '23', '24', '25', '26', '27', '28'], 'permanent')).toEqual({ kind: 'quadrant', quadrant: 'UL' });
    expect(toothGroupOf(['31', '32', '33', '34', '35', '36', '37', '38'], 'permanent')).toEqual({ kind: 'quadrant', quadrant: 'LL' });
    expect(toothGroupOf(['41', '42', '43', '44', '45', '46', '47', '48'], 'permanent')).toEqual({ kind: 'quadrant', quadrant: 'LR' });
    expect(toothGroupOf(['81', '82', '83', '84', '85'], 'primary')).toEqual({ kind: 'quadrant', quadrant: 'LR' });
    expect(toothGroupOf(['11', '12', '13', '14', '15', '16', '17', '18', '51', '52', '53', '54', '55'], 'mixed')).toEqual({ kind: 'quadrant', quadrant: 'UR' });
  });

  it('is nothing for a near miss, an empty set, or teeth the chart does not draw', () => {
    for (const d of DENTITIONS) {
      const all = teethOf(d);
      expect(toothGroupOf(without(all, all[5]!), d)).toBeNull(); // all but one
      expect(toothGroupOf([...all, '99'], d)).toBeNull();
    }
    expect(toothGroupOf([], 'permanent')).toBeNull();
    expect(toothGroupOf(without(ARCH_ORDER.permanent.upper, '16'), 'permanent')).toBeNull();
    expect(toothGroupOf([...ARCH_ORDER.permanent.upper, '36'], 'permanent')).toBeNull();
    expect(toothGroupOf(['11', '12', '13', '14', '15', '16', '17'], 'permanent')).toBeNull(); // a quarter without the wisdom tooth
    expect(toothGroupOf(['16'], 'permanent')).toBeNull();
    // 32 permanent teeth are the full mouth of a permanent chart, but not of a mixed one (which also draws the primary teeth)
    expect(toothGroupOf(teethOf('permanent'), 'mixed')).toBeNull();
    expect(toothGroupOf(teethOf('permanent'), 'primary')).toBeNull();
    // the permanent quarter is not the quarter of a mixed chart
    expect(toothGroupOf(['11', '12', '13', '14', '15', '16', '17', '18'], 'mixed')).toBeNull();
  });

  it('agrees with the quick-select buttons and the quarter buttons of the chart (one definition)', () => {
    for (const d of DENTITIONS) {
      const rows = mouthRows(d);
      expect(scopeOf(rows, new Set(scopeTeeth(rows, 'whole')))).toBe('whole');
      expect(groupInRows(rows, new Set(scopeTeeth(rows, 'upper')))).toEqual({ kind: 'upper' });
      expect(groupInRows(rows, new Set(scopeTeeth(rows, 'lower')))).toEqual({ kind: 'lower' });
    }
  });
});

describe('the words of a group', () => {
  it('are sentence case on their own and a small letter inside a line (English only)', () => {
    expect(groupWords({ kind: 'whole' }, 'en')).toBe('Full mouth');
    expect(groupWords({ kind: 'whole' }, 'en', true)).toBe('full mouth');
    expect(groupWords({ kind: 'upper' }, 'en')).toBe('Upper jaw');
    expect(groupWords({ kind: 'lower' }, 'en', true)).toBe('lower jaw');
    expect(groupWords({ kind: 'quadrant', quadrant: 'UR' }, 'en')).toBe('Upper right');
    expect(groupWords({ kind: 'quadrant', quadrant: 'LL' }, 'en', true)).toBe('lower left');
    expect(groupWords({ kind: 'whole' }, 'ar')).toBe('الفم كامل');
    expect(groupWords({ kind: 'whole' }, 'ar', true)).toBe('الفم كامل');
    expect(groupWords({ kind: 'lower' }, 'ar')).toBe('الفك السفلي');
  });

  it('are the same words as the buttons of the chart', () => {
    for (const [lang, res] of [['en', en], ['ar', ar]] as const) {
      const widgets = (res as { widgets: { teeth: { quick: { whole: string }; quadrant: Record<string, string> } } }).widgets.teeth;
      expect(groupWords({ kind: 'whole' }, lang)).toBe(widgets.quick.whole);
      for (const q of ['UR', 'UL', 'LR', 'LL'] as const) expect(groupWords({ kind: 'quadrant', quadrant: q }, lang)).toBe(widgets.quadrant[q]);
    }
  });

  it('write a group by its words and anything else as the numbers of the case, as before', () => {
    const opts = { system: 'FDI', dentition: 'permanent', lang: 'en' } as const;
    expect(teethListText(teethOf('permanent'), opts)).toBe('Full mouth');
    expect(teethListText(teethOf('permanent'), { ...opts, inline: true })).toBe('full mouth');
    expect(teethListText(teethOf('permanent'), { ...opts, lang: 'ar' })).toBe('الفم كامل');
    expect(teethListText(['16', '26'], opts)).toBe('16, 26');
    expect(teethListText(['16', '26'], { ...opts, system: 'Universal' })).toBe('3, 14');
    expect(teethListText(without(teethOf('permanent'), '18'), opts).split(', ')).toHaveLength(31);
    expect(groupTextOf(['11', '12', '13', '14', '15', '16', '17', '18'], 'permanent', 'en')).toBe('Upper right');
    expect(groupTextOf(['16'], 'permanent', 'en')).toBeNull();
  });

  it('can be recognised in a text written earlier, in either language, whatever the dentition was', () => {
    const words = groupWordingsOf(teethOf('permanent'));
    expect(words).toEqual(expect.arrayContaining(['Full mouth', 'full mouth', 'الفم كامل']));
    expect(groupWordingsOf(['16', '26'])).toEqual([]);
    expect(groupWordingsOf(teethOf('mixed'))).toContain('full mouth');
  });

  it('still recognises the old "arch" wording used in stored cases before the rename to "jaw"', () => {
    expect(groupWordingsOf(ARCH_ORDER.permanent.upper)).toEqual(expect.arrayContaining(['upper arch', 'Upper jaw', 'upper jaw']));
    expect(groupWordingsOf(ARCH_ORDER.permanent.lower)).toContain('lower arch');
  });
});

describe('a list of teeth as the fewest chips', () => {
  it('is the group for exactly a group, in every dentition', () => {
    for (const d of DENTITIONS) {
      expect(groupedTeeth(teethOf(d), d)).toEqual({ groups: [{ kind: 'whole' }], rest: [] });
    }
    expect(groupedTeeth(ARCH_ORDER.permanent.upper, 'permanent')).toEqual({ groups: [{ kind: 'upper' }], rest: [] });
    expect(groupedTeeth(['21', '22', '23', '24', '25', '26', '27', '28'], 'permanent')).toEqual({ groups: [{ kind: 'quadrant', quadrant: 'UL' }], rest: [] });
  });

  it('keeps the group and the single teeth when the teeth contain a whole group and more', () => {
    expect(groupedTeeth([...ARCH_ORDER.permanent.upper, '36', '46'], 'permanent')).toEqual({ groups: [{ kind: 'upper' }], rest: ['36', '46'] });
    // a quarter inside the lower arch, and a tooth of the upper arch
    expect(groupedTeeth(['31', '32', '33', '34', '35', '36', '37', '38', '16'], 'permanent')).toEqual({ groups: [{ kind: 'quadrant', quadrant: 'LL' }], rest: ['16'] });
    // both arches are the whole mouth; the arches and quarters inside it add nothing
    expect(groupedTeeth(teethOf('permanent'), 'permanent').groups).toHaveLength(1);
    // two arches in a mixed chart that is missing a primary tooth are the arches, not the whole
    const mixed = without(teethOf('mixed'), '55');
    expect(groupedTeeth(mixed, 'mixed').groups.map((g) => g.kind)).not.toContain('whole');
  });

  it('leaves a near miss as single teeth', () => {
    const near = without(teethOf('permanent'), '48');
    const { groups, rest } = groupedTeeth(near, 'permanent');
    expect(groups.map((g) => (g.kind === 'quadrant' ? g.quadrant : g.kind))).toEqual(['upper', 'LL']);
    expect([...rest].sort()).toEqual(['41', '42', '43', '44', '45', '46', '47']);
    expect(groupedTeeth(['16', '26'], 'permanent')).toEqual({ groups: [], rest: ['16', '26'] });
  });

  it('names its groups', () => {
    expect(GROUP_IDS[0]).toBe('whole');
    expect(groupTeeth(groupOfId('UR'), 'permanent')).toEqual(['18', '17', '16', '15', '14', '13', '12', '11']);
    expect(groupIdOf(groupOfId('LL'))).toBe('LL');
  });
});
