import type { PhotoRecord } from '@/domain/types';
import type { CaseCaptureDB, PhotoSyncRow } from './db';
import { photoStamp } from './merge';

/**
 * What a photo remembers about its copy in Google Drive (`driveFileId`, `driveSyncedAt`, `driveSig`) lives in the `photoSync` table, not in the photo's own row, so stamping a photo that
 * was just sent never rewrites its row with the picture files (on some tablets every stored Blob is a separate file, and rewriting rows is the slowest thing the device does).
 *
 * THE RULES (every reader and writer of those three values follows them):
 *  1. A photo that has a row in `photoSync` is described by it, whatever its own row says. A photo without one is described by the values in its own row (a photo created by a
 *     restore carries them from the start; a brand-new photo has none: it was never sent). Nothing else decides.
 *  2. The backup engine writes only `photoSync` (stamp, file, "forget everything"). It never touches a photo row for this.
 *  3. Anything that writes a WHOLE photo row for an existing photo and cares about these values (a restore, a downloaded full picture, an edited picture) writes the photo's `photoSync`
 *     row in the same transaction (`putPhotos`, `forgetSync`), so the two never disagree.
 *  4. A reader that needs the values loads the photos with `withSync` / `photosOfCase` (the overlay below), so the code that reads `p.driveFileId` is unchanged.
 */

export const syncRowOf = (p: Pick<PhotoRecord, 'id' | 'driveFileId' | 'driveSyncedAt' | 'driveSig'>): PhotoSyncRow => ({
  id: p.id,
  driveFileId: p.driveFileId ?? null,
  driveSyncedAt: p.driveSyncedAt ?? null,
  driveSig: p.driveSig ?? null,
});

const nothingSent = (id: string): PhotoSyncRow => ({ id, driveFileId: null, driveSyncedAt: null, driveSig: null });

/** The photos with their Drive values taken from `photoSync` where it has a row (rule 1). The rows given are not changed. */
export function overlaySync<T extends PhotoRecord>(rows: readonly T[], syncs: ReadonlyMap<string, PhotoSyncRow>): T[] {
  return rows.map((p) => {
    const s = syncs.get(p.id);
    return s ? { ...p, driveFileId: s.driveFileId, driveSyncedAt: s.driveSyncedAt, driveSig: s.driveSig } : p;
  });
}

export async function syncRowsOf(db: CaseCaptureDB, ids: readonly string[]): Promise<Map<string, PhotoSyncRow>> {
  const got = ids.length ? await db.photoSync.bulkGet([...ids]) : [];
  return new Map(got.filter((r): r is PhotoSyncRow => !!r).map((r) => [r.id, r]));
}

export async function withSync<T extends PhotoRecord>(db: CaseCaptureDB, rows: readonly T[]): Promise<T[]> {
  return overlaySync(rows, await syncRowsOf(db, rows.map((p) => p.id)));
}

/** A case's photos as the backup sees them (rows plus their Drive values). */
export async function photosOfCase(db: CaseCaptureDB, caseId: string): Promise<PhotoRecord[]> {
  return withSync(db, await db.photos.where('caseId').equals(caseId).toArray());
}

/** One photo with its Drive values (rule 1). */
export async function photoWithSync(db: CaseCaptureDB, id: string): Promise<PhotoRecord | undefined> {
  const row = await db.photos.get(id);
  return row ? (await withSync(db, [row]))[0] : undefined;
}

/** Writes the Drive values of these photos (rule 2). */
export async function setSync(db: CaseCaptureDB, rows: readonly PhotoSyncRow[]): Promise<void> {
  if (rows.length) await db.photoSync.bulkPut([...rows]);
}

/** Writes whole photo rows AND their `photoSync` rows (rule 3). Must run where both tables are in the transaction (or outside one). */
export async function putPhotos(db: CaseCaptureDB, rows: readonly PhotoRecord[]): Promise<void> {
  if (!rows.length) return;
  await db.transaction('rw', db.photos, db.photoSync, async () => {
    await db.photos.bulkPut([...rows]);
    await db.photoSync.bulkPut(rows.map(syncRowOf));
  });
}

/** These photos are not in Drive as far as this device knows (the picture changed, or Drive lost it): they are sent again. Writes explicit empty rows, so a stale value in a photo's own row can never come back. */
export async function forgetSync(db: CaseCaptureDB, ids: readonly string[]): Promise<void> {
  if (ids.length) await db.photoSync.bulkPut(ids.map(nothingSent));
}

export async function forgetSyncOfCases(db: CaseCaptureDB, caseIds: readonly string[]): Promise<void> {
  if (!caseIds.length) return;
  await forgetSync(db, (await db.photos.where('caseId').anyOf([...caseIds]).primaryKeys()) as string[]);
}

/** Every photo is forgotten (the Drive account changed, or the backup folder was deleted). */
export async function forgetAllSync(db: CaseCaptureDB): Promise<void> {
  await forgetSync(db, (await db.photos.toCollection().primaryKeys()) as string[]);
}

/** Removes the rows of photos that no longer exist (a photo deleted for good leaves its row behind; rows are tiny, so this is housekeeping, never urgent). */
export async function prunePhotoSync(db: CaseCaptureDB): Promise<number> {
  const [have, keep] = await Promise.all([db.photoSync.toCollection().primaryKeys(), db.photos.toCollection().primaryKeys()]);
  const live = new Set(keep as string[]);
  const orphans = (have as string[]).filter((id) => !live.has(id));
  if (orphans.length) await db.photoSync.bulkDelete(orphans);
  return orphans.length;
}

/**
 * Which of these photos still have the stamp they had when they were read? Answered from the `updatedAt` index (no picture row is opened); a photo that has no `updatedAt`
 * (stamped by its `createdAt`) is the one case that reads its row.
 */
export async function unchangedSince(db: CaseCaptureDB, stamps: ReadonlyMap<string, number>): Promise<Set<string>> {
  const byStamp = new Map<number, string[]>();
  for (const [id, stamp] of stamps) byStamp.set(stamp, [...(byStamp.get(stamp) ?? []), id]);
  const same = new Set<string>();
  for (const [stamp, ids] of byStamp) {
    const hit = new Set((await db.photos.where('updatedAt').equals(stamp).primaryKeys()) as string[]);
    for (const id of ids) if (hit.has(id)) same.add(id);
  }
  const rest = [...stamps.keys()].filter((id) => !same.has(id));
  if (rest.length) {
    for (const row of await db.photos.bulkGet(rest)) if (row && row.updatedAt === undefined && photoStamp(row) === stamps.get(row.id)) same.add(row.id);
  }
  return same;
}

/** Every photo's `updatedAt`, case and Drive values, from indexes and the small side table only (no photo row is opened). Photos with no `updatedAt` are listed in `noStamp`. */
export async function readPhotoIndex(db: CaseCaptureDB): Promise<{ stampOf: Map<string, number>; caseOf: Map<string, string>; syncs: Map<string, PhotoSyncRow>; noStamp: string[] }> {
  return db.transaction('r', db.photos, db.photoSync, async () => {
    const [uKeys, uIds, cKeys, cIds, syncRows] = await Promise.all([
      db.photos.orderBy('updatedAt').keys(),
      db.photos.orderBy('updatedAt').primaryKeys(),
      db.photos.orderBy('caseId').keys(),
      db.photos.orderBy('caseId').primaryKeys(),
      db.photoSync.toArray(),
    ]);
    const stampOf = new Map<string, number>();
    uIds.forEach((id, i) => stampOf.set(id as string, uKeys[i] as number));
    const caseOf = new Map<string, string>();
    cIds.forEach((id, i) => caseOf.set(id as string, cKeys[i] as string));
    return { stampOf, caseOf, syncs: new Map(syncRows.map((r) => [r.id, r])), noStamp: [...caseOf.keys()].filter((id) => !stampOf.has(id)) };
  });
}
