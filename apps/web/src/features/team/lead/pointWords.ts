import type { CaseRecord } from '@/domain/types';
import { hasPointPhotos } from '@/features/cases/pointPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import { withRows, type PointWords } from '../pointLinks';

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
  const [{ diagnosisPoints }, { treeFor }, { deriveDiagnosis, diagnosisLang }, { rowRefsOf }] = await Promise.all([
    import('@/features/cases/diagnosisPoints'),
    import('@/features/specialties/widgets/teeth/options.store'),
    import('@/features/cases/cycle/autoDiagnosis'),
    import('@/features/cases/rowLinks'),
  ]);
  const tree = treeFor(c);
  const items = deriveDiagnosis(c, sp, tree, diagnosisLang(c));
  return withRows(new Map(diagnosisPoints(c, sp, tree, undefined, { items }).map((p) => [p.key, p.text])), rowRefsOf(items));
}

/**
 * The words of the diagnosis points that are FINDINGS (not problems), as the lead's Diagnose list decides them (his flips, else the app's guess), for the shared copy: a colleague sees
 * the same split. Undefined when there is none. THROWS when the diagnosis engine cannot be loaded; the caller then keeps the words of the copy already published (see lead/engine.ts),
 * so a failed download never turns a colleague's findings back into problems.
 */
export async function findingWordsOf(c: CaseRecord, sp: Specialty): Promise<string[] | undefined> {
  const [{ diagnosisPoints }, { treeFor }] = await Promise.all([import('@/features/cases/diagnosisPoints'), import('@/features/specialties/widgets/teeth/options.store')]);
  // a point the case does not say (a chip or a key finding) is not part of the copy, so it names nothing
  const words = diagnosisPoints(c, sp, treeFor(c))
    .filter((p) => p.kind === 'finding' && (p.column !== undefined || p.isKey))
    .map((p) => p.text);
  return words.length ? words : undefined;
}
