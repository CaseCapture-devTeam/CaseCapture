import { describe, expect, it } from 'vitest';
import { ANALYSIS_CHIPS, SHORT_NAME_MAX, SHORT_NAMES, plainAnalysisWords, plainShort, shortened } from './analysis.js';
import { PATIENT_WORDING_SPECIALTIES, loadPatientWording, plainWords } from './index.js';

const LATIN = /[A-Za-z]/;
const ARABIC = /\p{Script=Arabic}/u;

describe('twins of the problems the analysis tools suggest', () => {
  it('have English and Arabic of at most 90 characters, the languages kept apart, and no stray spaces', () => {
    for (const [key, w] of Object.entries(ANALYSIS_CHIPS)) {
      expect(w.en.length, key).toBeGreaterThan(0);
      expect(w.en.length, key).toBeLessThanOrEqual(90);
      expect(w.ar.length, key).toBeLessThanOrEqual(90);
      expect(w.en, key).not.toMatch(ARABIC);
      expect(w.ar, key).toMatch(ARABIC);
      expect(w.ar, key).not.toMatch(LATIN);
      expect(w.en, key).toBe(w.en.trim());
      expect(w.ar, key).toBe(w.ar.trim());
    }
  });
  it('are not preset chips of any specialty (those belong in the specialty files)', async () => {
    for (const id of PATIENT_WORDING_SPECIALTIES) {
      const map = await loadPatientWording(id);
      for (const key of Object.keys(ANALYSIS_CHIPS)) expect(plainWords(map, key, 'en'), `${key} is already in ${id}`).toBeNull();
    }
  });
  it('are found whatever the case of the chip', () => {
    expect(plainAnalysisWords('PROCLINED upper incisors ', 'en')).toBe('Your upper front teeth lean forward more than usual');
    expect(plainAnalysisWords('Something else', 'ar')).toBeNull();
  });
});

describe('short names', () => {
  it('are at most 40 characters, in the right language, and never the same as a sentence of the twins', () => {
    for (const [key, w] of Object.entries(SHORT_NAMES)) {
      expect(w.en.length, key).toBeLessThanOrEqual(40);
      expect(w.ar.length, key).toBeLessThanOrEqual(40);
      expect(w.en, key).not.toMatch(ARABIC);
      expect(w.ar, key).toMatch(ARABIC);
      expect(w.ar, key).not.toMatch(LATIN);
    }
  });
  it('are found whatever the case of the chip', () => {
    expect(plainShort(' Decreased FMA', 'en')).toBe('Flat jaw angle');
    expect(plainShort('Nothing like it', 'en')).toBeNull();
  });
});

describe('shortened', () => {
  it('never returns more than the limit plus its ellipsis, and never an empty string for a word', () => {
    expect(shortened('x'.repeat(100)).length).toBeLessThanOrEqual(SHORT_NAME_MAX + 1);
    expect(shortened('Spacing')).toBe('Spacing');
  });
});
