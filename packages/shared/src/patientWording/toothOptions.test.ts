import { describe, expect, it } from 'vitest';
import { plainToothOption, TOOTH_OPTION_WORDING_IDS } from './index.js';

const ANY_LATIN = /[A-Za-z]/;

describe('plainToothOption (the friendly line of a built-in root)', () => {
  const sides = ['findings', 'plan'] as const;

  it('has 24 findings and 30 planned items', () => {
    expect(TOOTH_OPTION_WORDING_IDS.findings).toHaveLength(24);
    expect(TOOTH_OPTION_WORDING_IDS.plan).toHaveLength(30);
  });

  it.each(sides)('every %s line is short, plain and written in both languages', (side) => {
    for (const id of TOOTH_OPTION_WORDING_IDS[side]) {
      for (const lang of ['en', 'ar'] as const) {
        const text = plainToothOption(side, id, lang);
        expect(text, `${side}/${id}/${lang}`).toBeTruthy();
        expect(text!.length, `${side}/${id}/${lang}`).toBeLessThanOrEqual(60);
        expect(text, `${side}/${id}/${lang}`).toBe(text!.trim());
        expect(text, `${side}/${id}/${lang} has no full stop`).not.toMatch(/[.。]$/);
      }
      expect(plainToothOption(side, id, 'ar')!, `${side}/${id}`).not.toMatch(ANY_LATIN);
      expect(plainToothOption(side, id, 'ar')!, `${side}/${id}`).toMatch(/\p{Script=Arabic}/u);
    }
  });

  it('never frightens or promises (no "pain", "cure", "guarantee" and the like)', () => {
    const banned = /\b(pain|painful|cure|guarantee|guaranteed|permanent|forever|dead|rot|rotten|infect|infection|decay|danger|serious|disease)\b/i;
    for (const side of sides) for (const id of TOOTH_OPTION_WORDING_IDS[side]) expect(plainToothOption(side, id, 'en'), `${side}/${id}`).not.toMatch(banned);
  });

  it('answers null for a branch, an unknown id and the names every object has', () => {
    expect(plainToothOption('plan', 'extraction.surgical', 'en')).toBeNull();
    expect(plainToothOption('plan', 'madeByMe', 'ar')).toBeNull();
    expect(plainToothOption('findings', 'constructor', 'en')).toBeNull();
    expect(plainToothOption('findings', '__proto__', 'en')).toBeNull();
    expect(plainToothOption('plan', '', 'en')).toBeNull();
  });

  it('the same id means something different on each side (a planned crown is not a found crown)', () => {
    expect(plainToothOption('plan', 'crown', 'en')).not.toBe(plainToothOption('findings', 'crown', 'en'));
    expect(plainToothOption('plan', 'rct', 'en')).toBe('Root canal treatment to save the tooth');
  });
});
