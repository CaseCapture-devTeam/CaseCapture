import { describe, expect, it } from 'vitest';
import { nameWithoutTeeth, teethInName, teethWords } from './StepTeeth';

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];

describe('the teeth of a step, in words when they are a group', () => {
  it('teethInName: a step named by the numbers or by the group already says its teeth', () => {
    expect(teethInName('Extraction: 16, 26', ['16', '26'], 'FDI')).toBe(true);
    expect(teethInName('Crown: full mouth', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('Crown: Full mouth', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('تاج: الفم كامل', MOUTH, 'FDI')).toBe(true);
    expect(teethInName('Crown: upper jaw', MOUTH.slice(0, 16), 'FDI')).toBe(true);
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

describe('Track: the badge says the teeth, so the name does not say them again', () => {
  it('drops the teeth at the end of the name, in any numbering, as a run or as the group words', () => {
    expect(nameWithoutTeeth('Exposure · bonding and traction: UR3', ['13'])).toBe('Exposure · bonding and traction');
    expect(nameWithoutTeeth('Exposure · bonding and traction: UR3, UL3', ['13', '23'])).toBe('Exposure · bonding and traction');
    expect(nameWithoutTeeth('Extraction: 16', ['16'])).toBe('Extraction');
    expect(nameWithoutTeeth('Tooth movement · space closure: 13, 12, 11', ['13', '12', '11'])).toBe('Tooth movement · space closure');
    expect(nameWithoutTeeth('Aligners: 16–26', ['16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26'])).toBe('Aligners');
    expect(nameWithoutTeeth('Pulpotomy: URD', ['54'])).toBe('Pulpotomy');
    expect(nameWithoutTeeth('Crown: full mouth', MOUTH)).toBe('Crown');
    expect(nameWithoutTeeth('تاج: الفم كامل', MOUTH)).toBe('تاج');
  });

  it('keeps a name whose end is not teeth, and a name with nothing before the colon', () => {
    expect(nameWithoutTeeth('Whitening', ['11'])).toBe('Whitening');
    expect(nameWithoutTeeth('Review: oral hygiene', ['11'])).toBe('Review: oral hygiene');
    expect(nameWithoutTeeth('Crown: full mouth', ['16', '26'])).toBe('Crown: full mouth');
    expect(nameWithoutTeeth(': 16', ['16'])).toBe(': 16');
    expect(nameWithoutTeeth('Recall: 3', ['17'])).toBe('Recall: 3');
    expect(nameWithoutTeeth('Recall: 3', ['16'])).toBe('Recall');
  });
});
