import type { CaseCaptureDB } from '@/storage/db';
import { forgetAllSync } from '@/storage/photoSync';
import type { IdCache } from './google';

/**
 * What this device remembers about its copy in Google Drive, all in the per-user `kv` table under keys that start with
 * `drive.` (these keys never go into a backup file or the Drive library: see `isDeviceOnlyKey`).
 */
export const KV = {
  auth: 'drive.auth',
  /** Email of the Google account the stamps below belong to. */
  account: 'drive.account',
  /** Deletion notes at or before this time have been pushed to Drive. */
  lastTombstoneAt: 'drive.lastTombstoneAt',
  /** Where a pass stopped in the middle of the deletion notes that share one time (see `tombstoneMarker.ts`): `{ at, rank }`. */
  tombstoneCursor: 'drive.tombstoneCursor',
  /** The deletion-note marker as it was when this device connected (or the Drive was reset): it is never rewound below this. */
  tombstoneFloor: 'drive.tombstoneFloor',
  /** Hash of the library as last uploaded. */
  libraryHash: 'drive.libraryHash',
  lastBackupAt: 'drive.lastBackupAt',
  /** The usage event "connected Drive" was queued once. */
  tracked: 'drive.tracked',
  /** The Home "Protect your cases" card was dismissed at this time. */
  protectDismissedAt: 'drive.protectDismissedAt',
  /** The last time a check of what is in Drive (and bringing in what is new) finished. */
  lastRestoreAt: 'drive.lastRestoreAt',
  /** Ids of cases restored with a stand-in for a thumbnail that was missing in Drive: fetched again on a later pass. */
  restoreRetry: 'drive.restoreRetry',
  /** When each case in that list was last tried and how many tries failed: `{ [caseId]: { at, tries } }` (the repair backs off: at once, 10 min, 1 h, 12 h). */
  restoreRetryAt: 'drive.restoreRetryAt',
  /** The "CaseCapture exports" folder (its id and link), once a file was saved there. */
  exportsRoot: 'drive.exportsRoot',
  /** Where the tidy-up of an older Drive folder stands on this device: { done, total, finished, at }. */
  tidy: 'drive.tidy',
} as const;
export const ID_PREFIX = 'drive.id.';
/** What this device remembers about the files it saved to Drive for one case: `drive.export.<caseId>` (see `exports.ts`). */
export const EXPORT_PREFIX = 'drive.export.';
export const exportKey = (caseId: string): string => EXPORT_PREFIX + caseId;
/** Exported files kept for a moment while the dentist goes to Google to connect Drive: `drive.exportStash.<caseId>`. */
export const STASH_PREFIX = 'drive.exportStash.';

/** Drive ids remembered in the per-user kv table, one row each (so remembering one id writes one small row). */
export function createKvIdCache(db: CaseCaptureDB): IdCache {
  return {
    get: async (key) => ((await db.kv.get(ID_PREFIX + key))?.value as string | undefined) ?? undefined,
    set: async (key, id) => void (await db.kv.put({ key: ID_PREFIX + key, value: id })),
    delete: async (key) => db.kv.delete(ID_PREFIX + key),
    clear: async () => void (await db.kv.where('key').startsWith(ID_PREFIX).delete()),
  };
}

/**
 * Forget everything that says "this is already in Drive" (the Drive account changed, or the backup folder was deleted): the next
 * pass uploads everything again. Deletion notes from before now are not pushed (a new Drive has nothing to delete).
 */
export async function resetDriveBookkeeping(db: CaseCaptureDB, now: number): Promise<void> {
  await db.transaction('rw', db.kv, db.cases, db.photos, db.photoSync, async () => {
    await db.kv.where('key').startsWith(ID_PREFIX).delete();
    // The files saved for exports belong to the old Drive account too (the ids and links mean nothing in a new one).
    await db.kv.where('key').startsWith(EXPORT_PREFIX).delete();
    await db.kv.delete(KV.exportsRoot);
    await db.kv.delete(KV.tidy);
    await db.kv.delete(KV.libraryHash);
    await db.kv.put({ key: KV.lastTombstoneAt, value: now });
    await db.kv.delete(KV.tombstoneCursor);
    await db.kv.put({ key: KV.tombstoneFloor, value: now });
    await db.cases.toCollection().modify((c) => {
      c.driveFolderId = null;
      c.driveSyncedAt = null;
    });
    await forgetAllSync(db);
  });
}

/**
 * Called right after a successful connection. A different Google account than before means the old stamps are wrong; the very
 * first connection starts the deletion notes from now.
 */
export async function prepareAccount(db: CaseCaptureDB, email: string | null, now: number): Promise<{ reset: boolean }> {
  const previous = (await db.kv.get(KV.account))?.value as string | undefined;
  let reset = false;
  if (email && previous && previous.toLowerCase() !== email.toLowerCase()) {
    await resetDriveBookkeeping(db, now);
    reset = true;
  }
  if (email) await db.kv.put({ key: KV.account, value: email });
  if ((await db.kv.get(KV.lastTombstoneAt)) === undefined) {
    await db.kv.put({ key: KV.lastTombstoneAt, value: now });
    await db.kv.delete(KV.tombstoneCursor);
    await db.kv.put({ key: KV.tombstoneFloor, value: now });
  }
  return { reset };
}
