import { create } from 'zustand';
import { db, type TeamCaseRow, type TeamOutboxRow, type TeamPhotoRow } from '@/storage/db';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { canRead } from '@/features/photos/health/probe';
import { deviceKnownStuck, requestHealthCheck } from '@/features/photos/health/signal';
import { TEAM_KEY_PREFIX, TEAM_LINK_PREFIX, forgetImportedKeys } from './keys';

/**
 * What THIS device keeps about the team cases it opened: the decrypted cases and their rosters (`teamCases`), the decrypted full pictures (`teamPhotos`),
 * and the sealed entries waiting for the network (`teamOutbox`, see outbox.ts). Device only: none of the three is in a `.ccbackup` or the Drive backup
 * (those list their tables explicitly), and a case that is missing from a SUCCESSFUL list from the server is wiped here with everything that belongs to it.
 */

export const getCaseRow = (id: string): Promise<TeamCaseRow | undefined> => db.teamCases.get(id);
export const putCaseRow = async (row: TeamCaseRow): Promise<void> => void (await db.teamCases.put(row));
export const listCaseRows = (): Promise<TeamCaseRow[]> => db.teamCases.toArray();
/**
 * Change some fields of a case's row and keep every other field as it is NOW, in one step. Several writers keep one row (the pull, the lead's engine, a
 * colleague's export): each one names only its own fields, so none can undo what another has just saved (a paid export's memory, for one).
 */
export async function patchCaseRow(id: string, patch: Partial<Omit<TeamCaseRow, 'id'>>): Promise<void> {
  await db.transaction('rw', db.teamCases, async () => {
    const prev = await db.teamCases.get(id);
    await db.teamCases.put({ ...(prev ?? { id }), ...patch, id });
  });
}

export const photoRowId = (teamCaseId: string, photoId: string): string => `${teamCaseId}:${photoId}`;
export const getPhotoRow = (teamCaseId: string, photoId: string): Promise<TeamPhotoRow | undefined> => db.teamPhotos.get(photoRowId(teamCaseId, photoId));
export const putPhotoRow = async (teamCaseId: string, photoId: string, blob: Blob, at: number): Promise<void> =>
  void (await db.teamPhotos.put({ id: photoRowId(teamCaseId, photoId), teamCaseId, blob, at }));

/**
 * The cached full picture, but only when its bytes can be read. A cached copy that cannot be read while this device is known to be unable to open its
 * pictures is left alone and reported (`PicturesUnreadableError`: nothing is lost, it reads again once the device does). Otherwise it is a lost copy: it is
 * deleted and `null` is returned, so the caller downloads it again (a team picture is always on the server).
 */
export async function readableCachedPhoto(teamCaseId: string, photoId: string): Promise<Blob | null> {
  const row = await getPhotoRow(teamCaseId, photoId);
  if (!row?.blob) return null;
  if (await canRead(row.blob)) return row.blob;
  requestHealthCheck('team-cache');
  if (deviceKnownStuck()) throw new PicturesUnreadableError([photoId]);
  await db.teamPhotos.delete(photoRowId(teamCaseId, photoId));
  return null;
}

/** Everything this device holds about one team case: the case, its pictures, its waiting entries and (for a member) its key. */
export async function wipeTeamCase(teamCaseId: string): Promise<void> {
  await db.transaction('rw', db.teamCases, db.teamPhotos, db.teamOutbox, db.kv, async () => {
    await db.teamCases.delete(teamCaseId);
    await db.teamPhotos.where('teamCaseId').equals(teamCaseId).delete();
    await db.teamOutbox.where('teamCaseId').equals(teamCaseId).delete();
    await db.kv.delete(`${TEAM_KEY_PREFIX}${teamCaseId}`);
    await db.kv.delete(`${TEAM_LINK_PREFIX}${teamCaseId}`);
  });
}

/**
 * Cached cases that are not in what the server just said. ONLY after a SUCCESSFUL list (never after a failed or offline one): a case the server no longer
 * lists is one this person was removed from, left, or that was stopped or expired, and nothing about it may stay on the device. Returns the ids wiped.
 */
export async function wipeMissing(listed: ReadonlySet<string>): Promise<string[]> {
  const ids = (await db.teamCases.toCollection().primaryKeys()) as string[];
  const stale = ids.filter((id) => !listed.has(id));
  for (const id of stale) await wipeTeamCase(id);
  return stale;
}

/** Sign-out: the three tables and every member key are emptied (the lead's keys are inside the cases, which stay). */
export async function dropAllTeam(): Promise<void> {
  try {
    await db.transaction('rw', db.teamCases, db.teamPhotos, db.teamOutbox, db.kv, async () => {
      await db.teamCases.clear();
      await db.teamPhotos.clear();
      await db.teamOutbox.clear();
      await db.kv.where('key').startsWith(TEAM_KEY_PREFIX).delete();
      await db.kv.where('key').startsWith(TEAM_LINK_PREFIX).delete();
    });
  } finally {
    forgetImportedKeys();
  }
}

export const listOutboxRows = (teamCaseId?: string): Promise<TeamOutboxRow[]> => (teamCaseId ? db.teamOutbox.where('teamCaseId').equals(teamCaseId).toArray() : db.teamOutbox.toArray());

/* ------------------------------ a nudge for the screens ------------------------------ */

/**
 * A counter the screens' hooks watch to reload: it moves when the pulse's `team` fingerprint changes, when the app comes back online, when an invite was
 * accepted or a key was just stored, and when a flushed outbox changed what the server holds.
 */
export const useTeamNudge = create<{ n: number }>(() => ({ n: 0 }));
export const nudgeTeam = (): void => useTeamNudge.setState((s) => ({ n: s.n + 1 }));
