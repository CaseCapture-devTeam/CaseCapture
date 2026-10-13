import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { interpret } from '@/features/specialties/widgets/schema';
import { ORTHO_SCHEMA } from '@/features/specialties/widgets/tools/orthoAnalysis.tool';
import { setNorm } from '@/features/templates/clinicalOps';
import { pickSnapshot, specialtyOf, snapshotSpecialty, type SpecialtySnapshot } from '../body';
import { viewReadContext } from './readContext';

const patient = { name: '', gender: '', age: '', dob: '' } as never;
// FMA 33 is "high" by the standard norm (25 ± 3) and "average" by a template that edited the norm to 32 ± 3.
const c = { patient, widgets: { ceph: { formatVersion: 1, fma: 33 } } };
const mine = { clinical: setNorm(startClinical(['teeth', 'ceph', 'orthoAnalysis']), 'ceph', 'fma', { mean: 32, sd: 3 }) };
const verticalPattern = (rc: ReturnType<typeof viewReadContext>) => interpret(ORTHO_SCHEMA, {}, rc).fields.verticalPattern!.value;

describe('what a colleague’s tool view reads from the shared case', () => {
  it('follows the norms of the specialty it is given (the lead’s), not the standard ones', () => {
    expect(verticalPattern(viewReadContext(c, {}))).toBe('high');
    expect(verticalPattern(viewReadContext(c, mine))).toBe('average');
  });

  it('today the shared copy’s specialty snapshot carries no template norms, so the colleague’s view reads the standard norms (pinned: it changes only when the snapshot does)', () => {
    const snap: SpecialtySnapshot = snapshotSpecialty({ ...BUILT_IN_SPECIALTIES.ortho!, ...mine });
    expect('clinical' in snap).toBe(false);
    expect('clinical' in pickSnapshot({ ...snap, ...mine } as SpecialtySnapshot)).toBe(false);
    expect(verticalPattern(viewReadContext(c, specialtyOf({ specialty: snap })))).toBe('high');
  });
});
