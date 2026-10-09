import { describe, expect, it } from 'vitest';
import { teethInName, teethWords } from './StepTeeth';

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];

describe('the teeth of a step, in words when they are a group', () => {
  it('teethInName: a step named by the numbers or by the group already says its teeth', () => {
    expect(teethInName('Extraction: 16, 26', ['16', '26'], 'FDI')).toBe(true);
    expect(teethInName('Crown: full mouth', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('Crown: Full mouth', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('تاج: الفم كامل', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('Crown: upper arch', MOUTH.slice(0, 16), 'FDI')).toBe(true);
    // the words of ANOTHER group, or no words, do not say these teeth
    expect(teethInName('Crown: upper arch', MOUTH, 'FDI')).toBe(false);
    expect(teethInName('Crown: full mouth', ['16', '26'], 'FDI')).toBe(false);
    expect(teethInName('Whitening', MOUTH, 'FDI')).toBe(false);
  });

  it('teethWords: the group words, else the numbers in the case numbering', () => {
    const opts = { system: 'FDI', dentition: 'permanent', lang: 'en' } as const;
    expect(teethWords(MOUTH, opts)).toEqual({ text: 'Full mouth', group: true });
    expect(teethWords(MOUTH.slice(16), { ...opts, lang: 'ar' })).toEqual({ text: 'الفك السفلي', group: true });
    expect(teethWords(['16', '26'], opts)).toEqual({ text: '16, 26', group: false });
    expect(teethWords(['16', '26'], { ...opts, system: 'Universal' })).toEqual({ text: '3, 14', group: false });
  });
});
