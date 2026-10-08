import type { CustomTemplate, KV, LearnedItem, PairItem, PhotoCorrection } from './db';
import type { CaseRecord, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { clearTiny } from '@/features/photos/tiny';
import { mergeTeam, mergeTeamCharge } from '@/features/team/model';
import { effectiveWidgets, sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import { MY_TOOTH_OPTIONS_KEY, hasMyToothOptions, parseMyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';

/**
 * The rules for combining a copy of the data that came from somewhere else (a `.ccbackup` file today, Google Drive later)
 * with what is on this device. Pure functions: no database, no clock, no random numbers of their own, so every rule can be
 * tested on its own. Every `merge*` function answers with the record to write, or `null` when what is on the device stays.
 */

/** Time a photo last changed; photos from before the v5 upgrade only know when they were added. */
export const photoStamp = (p: Pick<PhotoRecord, 'updatedAt' | 'createdAt'>): number => p.updatedAt ?? p.createdAt;

/**
 * A case. The copy with the newer `updatedAt` wins; on a tie the one on the device stays. Whichever copy wins, the anonymous
 * sync id and the "already counted" stamp are never lost (an old backup has none: keep the device's, else create one with
 * `newId`), and the newest paid-export memory (`charge`) is kept.
 */
export function mergeCase(existing: CaseRecord | undefined, incoming: CaseRecord, newId: () => string = () => crypto.randomUUID()): CaseRecord | null {
  const merged: CaseRecord = {
    ...incoming,
    syncId: incoming.syncId ?? existing?.syncId ?? newId(),
    countedAt: incoming.countedAt ?? existing?.countedAt ?? null,
    charge: newerCharge(existing?.charge, incoming.charge),
  };
  // The team sharing (its key is the only copy on the lead's side) and the memory that it was paid for are never lost either; the journal position only moves forward.
  const team = mergeTeam(existing?.team, incoming.team);
  if (team) merged.team = team;
  const teamCharge = mergeTeamCharge(existing?.teamCharge, incoming.teamCharge);
  if (teamCharge) merged.teamCharge = teamCharge;
  if (!existing) return merged;
  return incoming.updatedAt > existing.updatedAt ? merged : null;
}

/**
 * A photo. A photo that is not on the device yet is added. For one that is: a copy with a newer `updatedAt` replaces its details
 * (name, category, order, cover), and a missing fingerprint is filled in; the full image on the device is never replaced by a
 * `pending` copy (one whose full image has not been downloaded), while a full image does replace a `pending` one.
 */
export function mergePhoto(existing: PhotoRecord | undefined, incoming: PhotoRecord): PhotoRecord | null {
  if (!existing) return incoming;
  const next: PhotoRecord = { ...existing };
  let changed = false;

  if (photoStamp(incoming) > photoStamp(existing)) {
    next.name = incoming.name;
    next.category = incoming.category;
    next.order = incoming.order;
    next.cover = incoming.cover;
    next.updatedAt = photoStamp(incoming);
    changed = true;
  }
  if (existing.pending && !incoming.pending) {
    next.blob = incoming.blob;
    next.thumb = incoming.thumb;
    clearTiny(next); // the device-only copy belongs to the thumbnail that was just replaced
    next.w = incoming.w;
    next.h = incoming.h;
    next.mime = incoming.mime;
    next.pending = false;
    // The full picture comes with how it was edited (and its untouched original); a copy without them is a plain picture.
    if (incoming.orig) next.orig = incoming.orig;
    else delete next.orig;
    if (incoming.edit) next.edit = incoming.edit;
    else delete next.edit;
    if (incoming.composite) next.composite = incoming.composite;
    else delete next.composite;
    changed = true;
  }
  if (!existing.hash && incoming.hash) {
    next.hash = incoming.hash;
    changed = true;
  }
  return changed ? next : null;
}

/** A saved version of a case: add-if-missing (a version never changes once saved). */
export const mergeSnapshot = (existing: Snapshot | undefined, incoming: Snapshot): Snapshot | null => (existing ? null : incoming);

/**
 * How recent a row's clinical section is, for merging. A row that says when it was changed on purpose (`clinicalAt`, also for a reset)
 * says it; a row with a section but no stamp (written before the stamp existed) counts as 0; a row with neither never touched the
 * section (another device, or a device still on an older version of the app): -1, so it can never wipe a section out.
 */
const clinicalStamp = (t: CustomTemplate): number => (typeof t.clinicalAt === 'number' ? t.clinicalAt : t.clinical ? 0 : -1);

/**
 * The dentist's own specialty template. The row with the newer `updatedAt` wins; on a tie the one on the device stays. The clinical section
 * is merged on its own: the newer clinical change wins whichever row carries it, so a newer row that simply has no section (written by a
 * device that does not know it) keeps the section the other row has; a deliberate reset (`clinicalAt` without a section) does win.
 * Both rows are read through `parseClinical` first, so a malformed section from a backup or a Drive file never gets in.
 */
export function mergeTemplate(existing: CustomTemplate | undefined, incoming: CustomTemplate): CustomTemplate | null {
  const inc = sanitizeClinicalRow(incoming);
  if (!existing) return inc;
  const ex = sanitizeClinicalRow(existing);
  const winner = inc.updatedAt > ex.updatedAt ? inc : ex;
  const a = clinicalStamp(ex);
  const b = clinicalStamp(inc);
  // on a tie of stamps the row that has a section (then the one on the device) keeps it
  const source = b > a || (b === a && !ex.clinical && !!inc.clinical) ? inc : ex;
  const { clinical: _c, clinicalAt: _at, ...rest } = winner;
  const merged: CustomTemplate = {
    ...rest,
    ...(source.clinical ? { clinical: source.clinical, widgets: effectiveWidgets(source.clinical) } : {}),
    ...(typeof source.clinicalAt === 'number' ? { clinicalAt: source.clinicalAt } : {}),
  };
  return stable(merged) === stable(existing) ? null : merged;
}

/** JSON with the keys in order, so two rows with the same content compare equal whatever order their keys were written in. */
function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

/** Learned values are add-if-missing: never overwrite what the dentist built up on this device. */
export const mergeLearned = (existing: LearnedItem | undefined, incoming: LearnedItem): LearnedItem | null => (existing ? null : incoming);

/**
 * App settings (key/value) are add-if-missing too, with one exception: the dentist's own tooth-chart options are a whole that is kept up
 * to date on purpose, so the copy with the newer `updatedAt` wins as a whole (a tie, or an unreadable incoming copy, keeps the device's).
 */
export function mergeKv(existing: KV | undefined, incoming: KV): KV | null {
  if (incoming.key !== MY_TOOTH_OPTIONS_KEY) return existing ? null : incoming;
  const theirs = parseMyToothOptions(incoming.value);
  if (!hasMyToothOptions(theirs)) return null;
  const mine = existing ? parseMyToothOptions(existing.value) : null;
  return !hasMyToothOptions(mine) || theirs.updatedAt > mine.updatedAt ? { key: incoming.key, value: theirs } : null;
}

/** How often two values were used together: the higher count wins. */
export function mergePair(existing: PairItem | undefined, incoming: PairItem): PairItem | null {
  if (!existing) return incoming;
  return incoming.count > existing.count ? incoming : null;
}

/** What makes two photo corrections "the same one": restoring the same file twice must not add them twice. */
export const correctionKey = (c: Pick<PhotoCorrection, 'specialty' | 'features' | 'from' | 'to' | 'at'>): string =>
  JSON.stringify([c.specialty, c.features ?? [], c.from, c.to, c.at]);

/** The incoming corrections that are not on the device yet (and not repeated inside the file itself), without their old row numbers. */
export function newCorrections(existing: readonly PhotoCorrection[], incoming: readonly PhotoCorrection[]): Omit<PhotoCorrection, 'id'>[] {
  const seen = new Set(existing.map(correctionKey));
  const out: Omit<PhotoCorrection, 'id'>[] = [];
  for (const { id: _id, ...rest } of incoming) {
    const key = correctionKey(rest);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rest);
  }
  return out;
}

/* ------------------------------ deletions ------------------------------ */

/**
 * A case against a note that it was deleted for good. A tombstone strictly newer than the case's last change wins (the case
 * stays deleted); a case edited or restored after the tombstone wins (and so does a tie: when in doubt keep the patient's data).
 */
export function caseVsTombstone(caseRec: Pick<CaseRecord, 'updatedAt'>, tombstone: Pick<Tombstone, 'at'> | undefined): 'case' | 'tombstone' {
  return tombstone && tombstone.at > caseRec.updatedAt ? 'tombstone' : 'case';
}

/** The same for a photo (its last change is `updatedAt`, or `createdAt` for a photo from before v5). */
export function photoVsTombstone(photo: Pick<PhotoRecord, 'updatedAt' | 'createdAt'>, tombstone: Pick<Tombstone, 'at'> | undefined): 'photo' | 'tombstone' {
  return tombstone && tombstone.at > photoStamp(photo) ? 'tombstone' : 'photo';
}

/** Two notes about the same deletion: the later one is kept; on a tie the one on the device stays. */
export const mergeTombstone = (existing: Tombstone | undefined, incoming: Tombstone): Tombstone | null => (!existing || incoming.at > existing.at ? incoming : null);

/* ------------------------------ a case listed by Google Drive ------------------------------ */

/**
 * What to do about ONE case the backup place lists, given what the device has. Only times are compared (the list does not carry the
 * case itself), so this is cheap enough to run over every case on each check.
 *  - `skip`: nothing to do (same version, the device's copy is newer and the remote one is nothing new, or the case stays deleted here);
 *  - `restore`: the remote copy is newer and nothing changed here since the last copy: bring it in (or add it);
 *  - `restore_conflict`: the remote copy is newer BUT this device changed the case too since it last matched: the newer one wins,
 *    and the device's version is saved as a version (nothing is lost);
 *  - `keep_local_conflict`: both changed and the device's copy is newer: it stays (and is uploaded), the remote one is saved as a version;
 *  - `delete_local`: the remote copy is a deletion note newer than the case here: remove it here too (and remember the note);
 *  - `record_deletion`: the remote copy is a deletion note and the case is not here: just remember the note;
 *  - `keep_local_reupload`: the remote copy is a deletion note but the case here was edited after it (or at the same moment): it stays and
 *    must go back to Drive.
 * `driveSyncedAt` is the case's `updatedAt` when this device last matched Drive; "changed here" means `updatedAt` is newer than that.
 */
export type RemoteCaseDecision = 'skip' | 'restore' | 'restore_conflict' | 'keep_local_conflict' | 'delete_local' | 'record_deletion' | 'keep_local_reupload';

export function decideRemoteCase(
  local: Pick<CaseRecord, 'updatedAt' | 'driveSyncedAt'> | undefined,
  tombstone: Pick<Tombstone, 'at'> | undefined,
  remote: { updatedAt: number; deleted: boolean },
): RemoteCaseDecision {
  if (remote.deleted) {
    if (!local) return tombstone && tombstone.at >= remote.updatedAt ? 'skip' : 'record_deletion';
    return caseVsTombstone(local, { at: remote.updatedAt }) === 'tombstone' ? 'delete_local' : 'keep_local_reupload';
  }
  if (!local) return caseVsTombstone({ updatedAt: remote.updatedAt }, tombstone) === 'tombstone' ? 'skip' : 'restore';
  if (remote.updatedAt === local.updatedAt) return 'skip';
  const synced = local.driveSyncedAt ?? 0;
  const changedHere = local.updatedAt > synced;
  if (remote.updatedAt > local.updatedAt) return changedHere ? 'restore_conflict' : 'restore';
  // The device's copy is the newer one: only a remote change since the last match is worth looking at.
  return changedHere && remote.updatedAt > synced ? 'keep_local_conflict' : 'skip';
}
