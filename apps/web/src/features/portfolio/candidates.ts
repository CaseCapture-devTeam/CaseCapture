import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { ensureSyncId } from '@/features/sync/syncId';
import { editedOf } from '@/domain/edited';
import { portfolioEligibility, type Eligibility } from './eligibility';

/** One case of the picker: ready (tickable) or not (greyed, with the reason). */
export interface Candidate {
  c: CaseRecord;
  syncId: string;
  title: string;
  /** `YYYY-MM-DD` of the last change, shown as month and year. */
  at: number;
  eligibility: Eligibility;
  /** The pictures shown in the row: the before and the after when there are some, else the first two. */
  thumbIds: string[];
  /** Already on the page. */
  added: boolean;
}

/** The cases of this device that could be on the page, finished ones first, newest first. `added` are the sync ids already on the page. */
export async function loadCandidates(added: ReadonlySet<string>, titleOf: (c: CaseRecord) => string): Promise<Candidate[]> {
  const cases = (await db.cases.toArray()).filter((c) => c.deletedAt === null && c.status !== 'draft');
  const out: Candidate[] = [];
  for (const c of cases) {
    const photos: PhotoRecord[] = await db.photos.where('caseId').equals(c.id).toArray();
    const sp = getSpecialty(c.specialty);
    const eligibility = portfolioEligibility(c, sp, treeFor(c), photos);
    const syncId = await ensureSyncId(c);
    const thumbIds = eligibility.ready ? [eligibility.before, eligibility.after] : photos.slice().sort((a, b) => a.order - b.order).slice(0, 2).map((p) => p.id);
    out.push({ c, syncId, title: titleOf(c), at: editedOf(c), eligibility, thumbIds, added: added.has(syncId) });
  }
  return out.sort((a, b) => Number(b.eligibility.ready) - Number(a.eligibility.ready) || b.at - a.at);
}
