import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { ORTHO_GROUPS } from '@/features/specialties/widgets/teeth/orthoMouthCatalog';
import { buildMouthPicks, mouthArabic } from '@/features/specialties/widgets/teeth/mouthItems';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { buildAppWords, localizeCase, NO_APP_WORDS } from './appWords';

const item = (id: string) => ORTHO_GROUPS.flatMap((g) => g.items).find((i) => i.id === id)!;

describe('whole-mouth treatments of orthodontics print in Arabic, and are stored in English', () => {
  it('knows the Arabic name from the stored plan-row words (the plan-row value, or the English name)', () => {
    expect(mouthArabic('MBT')).toBe(item('mbt').ar);
    expect(mouthArabic('Roth')).toBe(item('roth').ar);
    expect(mouthArabic('roth')).toBe(item('roth').ar);
    expect(mouthArabic('Clear aligners')).toBe(item('aligners').ar);
    expect(mouthArabic('Conventional brackets (MBT)')).toBe(item('mbt').ar);
    expect(mouthArabic('something the dentist typed')).toBeUndefined();
    expect(mouthArabic(item('roth').ar)).toBeUndefined();
  });

  it('says a preset chip or a plan line in Arabic without changing what is stored', () => {
    const words = buildAppWords({ plan: [{ values: ['Roth', 'Typed by hand'] }] }, BUILTIN_TREE);
    expect(words.say('Roth', 'ar')).toBe(item('roth').ar);
    expect(words.say('Roth', 'en')).toBe('Roth');
    expect(words.get('Roth')).toEqual({ en: 'Roth', ar: item('roth').ar });
    expect(words.say('Typed by hand', 'ar')).toBe('Typed by hand');
    // a preset the case does not hold yet is said the same way
    expect(words.say('Damon', 'ar')).toBe(item('damon').ar);
    expect(NO_APP_WORDS.say('Damon', 'ar')).toBe(item('damon').ar);
    expect(NO_APP_WORDS.say('Damon', 'en')).toBe('Damon');
  });

  it('an Arabic export keeps nothing English where the catalogue has the Arabic, and the case itself is not touched', () => {
    const c = { ...blankCase(getSpecialty('ortho')), plan: [{ id: 'r1', label: 'Appliance', values: ['Roth'] }] };
    const out = localizeCase(c, BUILTIN_TREE, 'ar');
    expect(out.plan[0]!.values).toEqual([item('roth').ar]);
    expect(c.plan[0]!.values).toEqual(['Roth']);
    expect(localizeCase(c, BUILTIN_TREE, 'en').plan[0]!.values).toEqual(['Roth']);
  });

  it('a pick no tile stands for (held under another row name) is named in Arabic from the catalogue', () => {
    const picks = buildMouthPicks({ plan: [{ label: 'Appliance', presets: [] }], own: [], extra: [{ row: 'Brackets', value: 'Roth' }, { row: 'Brackets', value: 'Typed' }] });
    const roth = picks.idOf({ row: 'Brackets', value: 'Roth' });
    const typed = picks.idOf({ row: 'Brackets', value: 'Typed' });
    expect(picks.labels[roth]!.ar).toBe(item('roth').ar);
    expect(picks.labels[roth]!.en).toBe('Roth');
    expect(picks.labels[typed]!.ar).toBe('Typed');
  });
});
