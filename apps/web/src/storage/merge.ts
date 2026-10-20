import type { CustomTemplate, KV, LearnedItem, PairItem, PhotoCorrection } from './db';
import type { CasePatientPageCharge, CaseRecord, CaseTrashAct, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { mergeTeam, mergeTeamCharge } from '@/features/team/model';
import { mergeVideoCharge, mergeVideoStudio } from '@/features/caseVideo/model';
import { effectiveWidgets, sanitizeClinicalRow } from '@/features/specialties/widgets/clinicalConfig';
import { MY_TOOTH_OPTIONS_KEY, hasMyToothOptions, parseMyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';
import { WEEKS_KEY, mergeWeekLists } from '@/features/engagement/weekStreak';
import { mergeStoredFlag } from '@/features/prefs/flagRules';

/**
 * The rules for combining a copy of the data that came from somewhere else (a `.ccbackup` file today, Google Drive later)
 * with what is on this device. Pure functions: no database, no clock, no random numbers of their own, so every rule can be
 * tested on its own. Every `merge*` function answers with the record to write, or `null` when what is on the device stays.
 */

/** Time a photo last changed; photos from before the v5 upgrade only know when they were added. */
export const photoStamp = (p: Pick<PhotoRecord, 'updatedAt' | 'createdAt'>): number => p.updatedAt ?? p.createdAt;

/**
 * The memory that a case's patient page was charged: it is never lost, from whichever copy has it. Both have it: the later confirmation (the first copy wins a tie).
 * A copy that only says "made before pages cost a case" (`legacy`) gives way to one that has the confirmation.
 */
export function mergePatientPageCharge(a: CasePatientPageCharge | undefined, b: CasePatientPageCharge | undefined): CasePatientPageCharge | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.chargedAt && b.chargedAt) return b.chargedAt > a.chargedAt ? b : a;
  return b.chargedAt ? b : a;
}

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
  const videoCharge = mergeVideoCharge(existing?.videoCharge, incoming.videoCharge);
  if (videoCharge) merged.videoCharge = videoCharge;
  const videoCleanCharge = mergeVideoCharge(existing?.videoCleanCharge, incoming.videoCleanCharge);
  if (videoCleanCharge) merged.videoCleanCharge = videoCleanCharge;
  const videoStudio = mergeVideoStudio(existing?.videoStudio, incoming.videoStudio);
  if (videoStudio) merged.videoStudio = videoStudio;
  // The memory that the patient page was paid for is never lost either.
  const pageCharge = mergePatientPageCharge(existing?.patientPageCharge, incoming.patientPageCharge);
  if (pageCharge) merged.patientPageCharge = pageCharge;
  // The memory that the dentist brought the case back from a file only moves forward too.
  const revivedAt = Math.max(existing?.revivedAt ?? 0, incoming.revivedAt ?? 0);
  if (revivedAt > 0) merged.revivedAt = revivedAt;
  if (!existing) return merged;
  return incoming.updatedAt > existing.updatedAt ? merged : null;
}

/**
 * A photo. A photo that is not on the device yet is added. For one that is: a copy with a newer `updatedAt` replaces its details
 * (name, category, order, cover, and where it sits in the treatment: phase, visit, camera date), and a missing fingerprint is filled in; the full image on the device is never replaced by a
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
    // the "not sorted yet" mark follows the newer copy (a choice made on another device clears it here too)
    if (incoming.unsure) next.unsure = true;
    else delete next.unsure;
    if (incoming.embed && !next.embed) next.embed = incoming.embed;
    // Where the photo sits in the treatment travels with its other details. A copy that says nothing about it (an older app version never writes it) leaves the answer as it is;
    // a copy that places the photo replaces the whole answer (a photo moved from a visit to the final records has no visit any more).
    if (incoming.phase) {
      next.phase = incoming.phase;
      if (incoming.visit) next.visit = incoming.visit;
      else delete next.visit;
    }
    if (typeof incoming.takenAt === 'number') next.takenAt = incoming.takenAt;
    next.updatedAt = photoStamp(incoming);
    changed = true;
  }
  if (existing.pending && !incoming.pending) {
    next.blob = incoming.blob;
    next.thumb = incoming.thumb;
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
 * App settings (key/value) are add-if-missing too, with three exceptions:
 *  - the dentist's own tooth-chart options are a whole that is kept up to date on purpose, so the copy with the newer `updatedAt` wins as a whole (a tie, or an
 *    unreadable incoming copy, keeps the device's);
 *  - the weekly streak (`engage.weeks`) is the UNION of both copies' weeks, so a dentist who exported on two devices keeps every week;
 *  - the "seen / dismissed" memories that travel in a backup (the story version and parts seen, the checklist and summary, the phone card) merge like they do through
 *    the account (the larger number, the later time, the union of a list), so a restore never un-sees anything (`mergeStoredFlag`).
 */
export function mergeKv(existing: KV | undefined, incoming: KV): KV | null {
  if (incoming.key === WEEKS_KEY) {
    const merged = mergeWeekLists(existing?.value, incoming.value);
    if (merged.length === 0) return null;
    return existing && JSON.stringify(merged) === JSON.stringify(mergeWeekLists(existing.value, [])) ? null : { key: incoming.key, value: merged };
  }
  if (incoming.key !== MY_TOOTH_OPTIONS_KEY) {
    if (!existing) return incoming;
    const flag = mergeStoredFlag(incoming.key, existing.value, incoming.value);
    return flag ? { key: incoming.key, value: flag.value } : null;
  }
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
 * A case against a note that it was deleted for good. The note wins over ANY copy of the case, whatever its `updatedAt` (a copy saved later by an
 * open editor, by the app itself, or by a clock that runs ahead must never bring a deleted case back). The one exception is a case the dentist
 * deliberately brought back from a file: its `revivedAt` is later than the note's time.
 */
export function caseVsTombstone(caseRec: { revivedAt?: number | null }, tombstone: Pick<Tombstone, 'at'> | undefined): 'case' | 'tombstone' {
  if (!tombstone) return 'case';
  return caseRec.revivedAt != null && caseRec.revivedAt > tombstone.at ? 'case' : 'tombstone';
}

/* ------------------------------ the trash, as its own fact ------------------------------ */

export type TrashState = Pick<CaseRecord, 'deletedAt'> & { trashAct?: CaseTrashAct | undefined };

/**
 * Which of two copies of a case decides whether it is in the trash: the one with the LATER trash action (`trashAct.at`). A copy without the stamp
 * counts as "never"; when neither has one, a trashed copy wins (that is what versions without the stamp wrote). On a tie the first (the device's
 * own) copy stays. Returns the winning copy's trash fields, ready to be written onto the result.
 */
export function mergeTrash(mine: TrashState, theirs: TrashState): { deletedAt: number | null; trashAct?: CaseTrashAct } {
  const a = mine.trashAct?.at;
  const b = theirs.trashAct?.at;
  let winner: TrashState;
  if (a === undefined && b === undefined) winner = mine.deletedAt ? mine : theirs.deletedAt ? theirs : mine;
  else if (a === undefined) winner = theirs;
  else if (b === undefined) winner = mine;
  else winner = b > a ? theirs : mine;
  return { deletedAt: winner.deletedAt ?? null, ...(winner.trashAct ? { trashAct: winner.trashAct } : {}) };
}

/** Do two copies disagree about the trash (in or out, or the action that put them there)? */
export const trashDiffers = (a: TrashState, b: TrashState): boolean => !!a.deletedAt !== !!b.deletedAt || (a.trashAct?.at ?? null) !== (b.trashAct?.at ?? null);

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
 *  - `delete_local`: the remote copy is a deletion note: remove the case here too (and remember the note), unless it was brought back from a file later;
 *  - `record_deletion`: the remote copy is a deletion note and the case is not here: just remember the note;
 *  - `keep_local_reupload`: the remote copy is a deletion note but the case here was deliberately brought back from a file after it: it stays and
 *    must go back to Drive;
 *  - `check_revival`: this device holds a deletion note and Drive lists a live copy of the case: only the case file says whether it was brought back
 *    from a file after the note (`revivedAt`), so it is read and decided again (see `remote.revivedAt`).
 * `driveSyncedAt` is the case's `updatedAt` when this device last matched Drive; "changed here" means `updatedAt` is newer than that.
 */
export type RemoteCaseDecision = 'skip' | 'restore' | 'restore_conflict' | 'keep_local_conflict' | 'delete_local' | 'record_deletion' | 'keep_local_reupload' | 'check_revival';

export function decideRemoteCase(
  local: Pick<CaseRecord, 'updatedAt' | 'driveSyncedAt' | 'revivedAt'> | undefined,
  tombstone: Pick<Tombstone, 'at'> | undefined,
  /** `revivedAt`: `undefined` = not known (only the listing was seen); `null` = the case file was read and holds none. */
  remote: { updatedAt: number; deleted: boolean; revivedAt?: number | null },
): RemoteCaseDecision {
  if (remote.deleted) {
    if (!local) return tombstone && tombstone.at >= remote.updatedAt ? 'skip' : 'record_deletion';
    return caseVsTombstone(local, { at: remote.updatedAt }) === 'tombstone' ? 'delete_local' : 'keep_local_reupload';
  }
  if (!local && tombstone) {
    if (remote.revivedAt === undefined) return 'check_revival';
    return caseVsTombstone({ revivedAt: remote.revivedAt }, tombstone) === 'tombstone' ? 'skip' : 'restore';
  }
  if (!local) return 'restore';
  if (remote.updatedAt === local.updatedAt) return 'skip';
  const synced = local.driveSyncedAt ?? 0;
  const changedHere = local.updatedAt > synced;
  if (remote.updatedAt > local.updatedAt) return changedHere ? 'restore_conflict' : 'restore';
  // The device's copy is the newer one: only a remote change since the last match is worth looking at.
  return changedHere && remote.updatedAt > synced ? 'keep_local_conflict' : 'skip';
}
