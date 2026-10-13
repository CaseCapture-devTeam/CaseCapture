import type { CaseCaptureDB } from '@/storage/db';
import { photoStamp } from '@/storage/merge';
import { isSample } from '@/features/sample/flag';

/**
 * What is waiting to go to the backup, worked out from the data itself (no queue). The one rule, used by the upload step AND by the "Sync details" screen:
 *  - a case is waiting while `updatedAt > (driveSyncedAt ?? 0)`, unless a newer copy from another device waits for the editor to close (`held`: sending it would
 *    overwrite that copy);
 *  - a photo is waiting while its stamp is newer than `driveSyncedAt` or it has no `driveFileId` (a photo whose full image is not on this device yet, `pending`,
 *    is never sent: only the real image is). A photo can be waiting while its case is not (e.g. restored from a file): that case is worked on too.
 */
export async function readUnsent(db: CaseCaptureDB, held: ReadonlySet<string>): Promise<{ caseIds: string[]; photoIds: string[] }> {
  // The made-up sample case is never backed up: neither it nor its pictures wait for anything (features/sample).
  const cases = (await db.cases.toArray()).filter((c) => !isSample(c));
  const ids = new Set(cases.filter((c) => c.updatedAt > (c.driveSyncedAt ?? 0) && !held.has(c.id)).map((c) => c.id));
  const known = new Set(cases.map((c) => c.id));
  const photoIds: string[] = [];
  await db.photos.each((p) => {
    if (p.pending || !known.has(p.caseId) || held.has(p.caseId)) return;
    if (photoStamp(p) > (p.driveSyncedAt ?? 0) || !p.driveFileId) {
      ids.add(p.caseId);
      photoIds.push(p.id);
    }
  });
  return { caseIds: [...ids], photoIds };
}
