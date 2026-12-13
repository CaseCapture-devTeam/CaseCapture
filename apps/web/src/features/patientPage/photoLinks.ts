import type { CaseRecord } from '@/domain/types';
import { deriveJourney } from '@/features/cases/journey';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import type { Specialty } from '@/features/specialties/catalog';

/**
 * WHERE a photo shows on the patient's page besides the general group at the top (which holds only the photos linked to nothing): under the problem it was linked to in Diagnose, and under
 * the step it was put on in Track. Read from those links, so what the dialog says is what the dentist did with the camera buttons. Pure; the words are made by the caller (they need the language and the
 * tooth numbering of the app).
 */

export type PhotoLink =
  /** On a step of the journey, with what it shows there. */
  | { kind: 'step'; step: string; role: 'before' | 'during' | 'after' }
  /** On a problem of the diagnosis. `text` is the problem as the list prints it (its teeth are in it); `tooth` is the tooth the photo was taken for, only when the problem's words do not already say that one tooth. */
  | { kind: 'finding'; text: string; tooth?: string };

/** The links of every photo in `ids` (photos with no link are not in the map), steps first, then problems in the order of the diagnosis. */
export function photoLinks(c: CaseRecord, sp: Specialty, ids: ReadonlySet<string>, untitled: (n: number) => string): Map<string, PhotoLink[]> {
  const out = new Map<string, PhotoLink[]>();
  const add = (id: string, link: PhotoLink) => out.set(id, [...(out.get(id) ?? []), link]);
  const view = deriveJourney(c, sp, { untitled, photoIds: ids });
  for (const stage of view.stages) {
    for (const step of stage.steps) for (const ph of step.photos) if (step.status !== 'skipped' && ids.has(ph.id)) add(ph.id, { kind: 'step', step: step.text, role: ph.role });
  }
  if (c.pointPhotos) {
    for (const point of diagnosisPoints(c, sp, treeFor(c), undefined, { photoIds: ids })) {
      for (const ph of point.photos) add(ph.id, { kind: 'finding', text: point.text, ...(ph.t && !(point.teeth.length === 1 && point.teeth[0] === ph.t) ? { tooth: ph.t } : {}) });
    }
  }
  return out;
}
