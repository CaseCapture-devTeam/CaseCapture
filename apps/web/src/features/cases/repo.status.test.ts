// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase, caseHasProgress } from './repo';

describe('case status helpers', () => {
  it('a brand-new blank case has no progress', () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.ortho!);
    expect(caseHasProgress(c)).toBe(false);
  });

  it('a case with findings has progress', () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.endo!);
    c.findings = [{ text: 'Tender to percussion', flag: false }];
    expect(caseHasProgress(c)).toBe(true);
  });

  it('a case with a planned treatment has progress', () => {
    const c = blankCase(BUILT_IN_SPECIALTIES.ortho!);
    c.plan[0]!.values = ['16', '17'];
    expect(caseHasProgress(c)).toBe(true);
  });
});
