import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { readContextForSpecialty } from '../effective';
import type { ReadContext } from '../schema';

/**
 * What the periodontal chart reads from the rest of the case (the patient's age, the Medical risk record for the grade proposal): read through the schemas the
 * specialty's template shapes, so a value taken from another tool follows the same norms as that tool's own form. No patient yet = no context.
 */
export function perioReadContext(patient: CaseRecord['patient'] | undefined, widgets: CaseRecord['widgets'] | undefined, sp: Pick<Specialty, 'clinical'> | undefined): ReadContext | undefined {
  return patient ? readContextForSpecialty({ patient, ...(widgets ? { widgets } : {}) }, sp) : undefined;
}
