import type { CaseCaptureDB } from '@/storage/db';
import { photoStamp } from '@/storage/merge';
import { overlaySync, readPhotoIndex } from '@/storage/photoSync';
import { isSample } from '@/features/sample/flag';
import { dirtyOf } from '@/storage/dirty';

/** Photos that MAY be waiting, judged by the indexes and the side table alone (a photo with no Drive row, no file, or a newer stamp; a photo whose stamp is unknown is looked at). */
async function maybeWaiting(db: CaseCaptureDB) {
  const { stampOf, caseOf, syncs, noStamp } = await readPhotoIndex(db);
  const unstamped = new Set(noStamp);
  const maybe: string[] = [];
  for (const [id] of caseOf) {
    const s = syncs.get(id);
    if (!s || !s.driveFileId || unstamped.has(id) || (stampOf.get(id) ?? 0) > (s.driveSyncedAt ?? 0)) maybe.push(id);
  }
  return { caseOf, syncs, maybe };
}

/**
 * What is waiting to go to the backup, worked out from the data itself (no queue). The one rule, used by the upload step AND by the "Sync details" screen:
 *  - a case is waiting while `updatedAt > (driveSyncedAt ?? 0)`, unless a newer copy from another device waits for the editor to close (`held`: sending it would
 *    overwrite that copy);
 *  - a photo is waiting while its stamp is newer than `driveSyncedAt` or it has no `driveFileId` (a photo whose full image is not on this device yet, `pending`,
 *    is never sent: only the real image is). A photo can be waiting while its case is not (e.g. restored from a file): that case is worked on too.
 *
 * HOW IT IS FOUND, WITHOUT READING EVERYTHING. Cases: the `dirty` index (kept by hooks, `storage/dirty.ts`). Photos: from the `updatedAt` and `caseId` indexes and the small `photoSync`
 * table (`storage/photoSync.ts`), which are answered without opening a single picture row; only the few photos that look as if they wait are then read, to apply the exact rule above.
 * When nothing changed, no photo row is read at all.
 */
export async function readUnsent(db: CaseCaptureDB, held: ReadonlySet<string>): Promise<{ caseIds: string[]; photoIds: string[]; textCaseIds: string[] }> {
  // The made-up sample case is never backed up: neither it nor its pictures wait for anything (features/sample).
  const marked = await db.cases.where('dirty').equals(1).toArray();
  // Self-healing guard: a case whose mark says "waiting" while the rule says it is not (a ghost: it would be counted for ever) is put right here, and never counted.
  const ghosts = marked.filter((c) => dirtyOf(c) !== 1).map((c) => c.id);
  if (ghosts.length > 0) {
    try {
      await db.cases.where('id').anyOf(ghosts).modify((c) => {
        c.dirty = dirtyOf(c);
      });
    } catch {
      /* the database may be closing; the next look does it */
    }
  }
  const dirtyCases = marked.filter((c) => dirtyOf(c) === 1);
  const ids = new Set(dirtyCases.filter((c) => !isSample(c) && !held.has(c.id)).map((c) => c.id));
  /** The cases whose TEXT (links, ticks, plan, steps) is not in Drive yet; the others in `caseIds` wait only for their pictures. */
  const textCaseIds = [...ids];

  const { caseOf, syncs, maybe } = await maybeWaiting(db);
  if (maybe.length === 0) return { caseIds: [...ids], photoIds: [], textCaseIds };

  // Only photos of cases that are here, real and not held count; the cases are read for that (just those cases).
  const caseIdsOfMaybe = [...new Set(maybe.map((id) => caseOf.get(id)!))];
  const known = new Set((await db.cases.bulkGet(caseIdsOfMaybe)).filter((c): c is NonNullable<typeof c> => !!c && !isSample(c)).map((c) => c.id));
  const toRead = maybe.filter((id) => known.has(caseOf.get(id)!) && !held.has(caseOf.get(id)!));
  const rows = overlaySync((await db.photos.bulkGet(toRead)).filter((p): p is NonNullable<typeof p> => !!p), syncs);
  const photoIds: string[] = [];
  for (const p of rows) {
    if (p.pending) continue;
    if (photoStamp(p) > (p.driveSyncedAt ?? 0) || !p.driveFileId) {
      ids.add(p.caseId);
      photoIds.push(p.id);
    }
  }
  return { caseIds: [...ids], photoIds, textCaseIds };
}


/**
 * A cheap fingerprint of "what may be waiting" (the dirty cases and the photos that may wait, by id; keys and the small side table only, no row is opened). The "Sync details" screen
 * looks at it every few seconds and reads the waiting cases and photos in full (`readUnsent`) only when it has changed.
 */
export async function unsentSignature(db: CaseCaptureDB, held: ReadonlySet<string>): Promise<string> {
  const dirty = ((await db.cases.where('dirty').equals(1).primaryKeys()) as string[]).filter((id) => !held.has(id)).sort();
  const { maybe } = await maybeWaiting(db);
  return `${dirty.join(',')}|${[...maybe].sort().join(',')}`;
}
