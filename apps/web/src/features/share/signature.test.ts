import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { caseSignature } from './signature';

describe('shared-page content signature', () => {
  it('does not mark a link stale when only the case agreement is recorded', () => {
    const c = blankCase(getSpecialty('ortho'), {});
    const before = caseSignature(c, []);
    expect(caseSignature({ ...c, patientConsent: { at: 1, sig: 'abc' } }, [])).toBe(before);
  });
});
