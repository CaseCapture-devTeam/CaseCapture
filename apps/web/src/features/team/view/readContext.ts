import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { readContextForSpecialty } from '@/features/specialties/widgets/effective';
import type { ReadContext } from '@/features/specialties/widgets/schema';

/**
 * What a colleague's read-only tool views read from the shared case: through the schemas of the LEAD'S specialty (the snapshot of the shared body), never the
 * colleague’s own template. The lead’s edited norms travel in the shared copy (`normRanges`, see body.ts) and `specialtyOf(body)` turns them into the specialty’s clinical
 * section, so this reads them; a copy from an older lead app has none and reads the standard norms.
 */
export function viewReadContext(body: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>, sp: Pick<Specialty, 'clinical'>): ReadContext {
  return readContextForSpecialty(body, sp);
}
