import type { CaseRecord } from '@/domain/types';
import { hasPointPhotos } from '@/features/cases/pointPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import type { PointWords } from '../pointLinks';

/**
 * The words of each diagnosis point of the lead's case, for the shared copy (see pointLinks.ts): the same list the Diagnose screen shows, worked out from the lead's own case with
 * the tooth options the lead's app uses. A case with no photo links costs nothing here (no download, no work): `undefined`.
 *
 * The diagnosis engine and the tooth options are part of the tooth chart's own download, so they load only when a case really has links. If that download fails
 * this THROWS: a publish that went out without the links would take them off every colleague's page until the next one, so the pass stops (it is tried again by
 * the next trigger) instead.
 */
export async function pointWordsOf(c: CaseRecord, sp: Specialty): Promise<PointWords | undefined> {
  if (!hasPointPhotos(c)) return undefined;
  const [{ diagnosisPoints }, { treeFor }] = await Promise.all([import('@/features/cases/diagnosisPoints'), import('@/features/specialties/widgets/teeth/options.store')]);
  return new Map(diagnosisPoints(c, sp, treeFor(c)).map((p) => [p.key, p.text]));
}
