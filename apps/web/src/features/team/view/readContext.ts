import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { readContextForSpecialty } from '@/features/specialties/widgets/effective';
import type { ReadContext } from '@/features/specialties/widgets/schema';

/**
 * What a colleague's read-only tool views read from the shared case: through the schemas of the LEAD'S specialty (the snapshot of the shared body), never the
 * colleague's own template. Today the snapshot carries no `clinical` section (see `pickSnapshot` in ../body.ts), so the lead's edited norms are not in the shared copy
 * and this reads the standard norms; the moment the snapshot carries them, this follows them.
 */
export function viewReadContext(body: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>, sp: Pick<Specialty, 'clinical'>): ReadContext {
  return readContextForSpecialty(body, sp);
}
