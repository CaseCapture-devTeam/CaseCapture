import { describe, expect, it } from 'vitest';
import { ARCH_ORDER, teethOf } from '@/features/specialties/widgets/teeth/numbering';
import { progressChips } from './progress';

describe('progressChips (the lists beside "Progress in the mouth")', () => {
  it('is one chip for the full mouth, with the dentist’s words in each language', () => {
    expect(progressChips(teethOf('permanent'), 'permanent', 'FDI', 'en')).toEqual([{ key: 'group:whole', text: 'Full mouth', group: true }]);
    expect(progressChips(teethOf('primary'), 'primary', 'FDI', 'ar')).toEqual([{ key: 'group:whole', text: 'الفم كامل', group: true }]);
  });

  it('is the group first, then the single teeth in the case’s numbering, when the teeth contain a whole arch', () => {
    const chips = progressChips([...ARCH_ORDER.permanent.upper, '36'], 'permanent', 'Palmer', 'en');
    expect(chips.map((c) => [c.text, c.group])).toEqual([['Upper arch', true], ['LL6', false]]);
  });

  it('leaves a list that holds no whole group exactly as it was', () => {
    expect(progressChips(['16', '26', '36'], 'permanent', 'FDI', 'en').map((c) => c.text)).toEqual(['16', '26', '36']);
    expect(progressChips([], 'permanent', 'FDI', 'en')).toEqual([]);
  });

  it('keeps a near miss (all but one tooth) as numbers, never a group that is not true', () => {
    const chips = progressChips(teethOf('permanent').filter((f) => f !== '18'), 'permanent', 'FDI', 'en');
    expect(chips.map((c) => c.text)).not.toContain('Full mouth');
    expect(chips.map((c) => c.text)).not.toContain('Upper arch');
    expect(chips.some((c) => c.group)).toBe(true);
  });
});
