import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { effectiveSchema } from '@/features/specialties/widgets/effective';
import { interpret } from '@/features/specialties/widgets/schema';
import { CEPH_SCHEMA } from '@/features/specialties/widgets/tools/ceph.tool';
import { ORTHO_SCHEMA } from '@/features/specialties/widgets/tools/orthoAnalysis.tool';
import { setNorm } from '@/features/templates/clinicalOps';
import { pickSnapshot, sharedNormsOf, specialtyOf, snapshotSpecialty, type SpecialtySnapshot } from '../body';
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

  it('the specialty snapshot itself still carries no template section; the lead’s norms travel beside it (`normRanges`) and a copy without them reads the standard norms', () => {
    const lead = { ...BUILT_IN_SPECIALTIES.ortho!, ...mine };
    const snap: SpecialtySnapshot = snapshotSpecialty(lead);
    expect('clinical' in snap).toBe(false);
    expect('clinical' in pickSnapshot({ ...snap, ...mine } as SpecialtySnapshot)).toBe(false);
    expect(verticalPattern(viewReadContext(c, specialtyOf({ specialty: snap })))).toBe('high');
    const norms = sharedNormsOf(lead, c.widgets);
    expect(norms).toEqual({ ceph: { fma: { norm: { mean: 32, sd: 3 } } } });
    expect(verticalPattern(viewReadContext(c, specialtyOf({ specialty: snap, normRanges: norms })))).toBe('average');
  });

  it('says the lead’s status word for a value that differs between the two norm sets (SNA 86: Normal with his 85 ± 2, High with the standard 82 ± 2)', () => {
    const lead = { ...BUILT_IN_SPECIALTIES.ortho!, clinical: setNorm(startClinical(BUILT_IN_SPECIALTIES.ortho!.widgets), 'ceph', 'sna', { mean: 85, sd: 2 }) };
    const widgets = { ceph: { formatVersion: 1, sna: 86 } };
    const norms = sharedNormsOf(lead, widgets);
    const status = (sp: Specialty) => interpret(effectiveSchema(sp, CEPH_SCHEMA), widgets.ceph, viewReadContext({ patient, widgets }, sp)).fields.sna!.status;
    const specialty = snapshotSpecialty(lead);
    expect(status(specialtyOf({ specialty, normRanges: norms }))).toBe('normal');
    expect(status(specialtyOf({ specialty }))).toBe('high');
  });
});
