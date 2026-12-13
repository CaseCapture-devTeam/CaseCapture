import { describe, expect, it } from 'vitest';
import { specialtyTerm } from './terms';

describe('specialtyTerm', () => {
  it('returns the English text unchanged when the language is not Arabic', () => {
    expect(specialtyTerm('Caries', 'en')).toBe('Caries');
    expect(specialtyTerm('Crowding', 'fr')).toBe('Crowding');
  });

  it('translates known findings and column labels to Arabic', () => {
    expect(specialtyTerm('Caries', 'ar')).toBe('تسوس');
    expect(specialtyTerm('Crowding', 'ar')).toBe('اكتظاظ');
    expect(specialtyTerm('Clinical findings', 'ar')).toBe('المعاينة السريرية');
  });

  it('falls back to the original text when no Arabic term is known', () => {
    expect(specialtyTerm('Custom dentist term', 'ar')).toBe('Custom dentist term');
  });

  it('returns an empty string for undefined input', () => {
    expect(specialtyTerm(undefined, 'ar')).toBe('');
  });
});
