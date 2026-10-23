import { tombstoneId, type CaseRecord, type PhotoRecord, type Snapshot, type Tombstone } from '@/domain/types';
import { MAX_SNAPSHOTS } from '@/features/cases/repo';
import { mergeLibraryData } from '@/storage/backup';
import type { CaseCaptureDB } from '@/storage/db';
import {
  caseVsTombstone,
  decideRemoteCase,
  mergeCase,
  mergePhoto,
  mergeSnapshot,
  mergeTombstone,
  mergeTrash,
  photoStamp,
  photoVsTombstone,
  trashDiffers,
  type RemoteCaseDecision,
} from '@/storage/merge';
import { mergeCaseFields, sameCaseContent } from '@/storage/mergeFields';
import { editedOf, setEditedAt } from '@/domain/edited';
import { forgetSyncOfCases, photosOfCase, putPhotos } from '@/storage/photoSync';
import { KV } from './bookkeeping';
import { confirmMirrors, mirrorSentAt, noteMirrorApplied } from './mirrorBook';
import { isPermanent, mapLimit } from './pool';
import { wholeOrNull } from '@/features/photos/thumbCheck';
import { unreadableOf } from '@/features/photos/health/probe';
import { deviceKnownStuck, requestHealthCheck } from '@/features/photos/health/signal';
import { tombstoneFrontier } from './tombstoneMarker';
import { DriveError, type BackupProvider, type RemoteCaseEntry } from './provider';
import { parseCaseBackup, parseLibraryBackup, photoSignature, type BackupPhotoMeta, type CaseBackupFile } from './serialize';

/**
 * Bringing the dentist's cases back from Google Drive, and keeping a second device up to date. This is BACKUP + RESTORE, not live
 * two-way sync: a pass compares what Drive lists with what is on the device (times only, one cheap listing), then reads only the
 * cases that are new or newer. Safe to run again and again, and on a device that already has cases.
 *
 * Phase 1 (this file), per case: the case file and every thumbnail, written in ONE transaction, each photo `pending` with the
 * thumbnail standing in for the full image. A crash between cases (or between thumbnails) leaves nothing half-written.
 * Phase 2 (`fullPhotos.ts`): the full images, when they are needed.
 */

export const RESTORE_EVERY_MS = 30 * 60 * 1000;

export interface RestoreLabels {
  /** The saved version is the OTHER device's copy (this device's copy won). */
  fromOtherDevice: string;
  /** The saved version is THIS device's copy (a newer copy from another device replaced it). */
  replacedHere: string;
}

export interface RestoreDeps {
  db: CaseCaptureDB;
  provider: BackupProvider;
  now: () => number;
  /** Throws `Cancelled` when the work was stopped. */
  check: () => void;
  /** Is this case open in the editor right now? It is never replaced under the dentist's hands. */
  isOpen: (caseId: string) => boolean;
  /**
   * An open case that a newer copy is waiting for may still be replaced when this says so (see `RestoreHooks.mayReplaceOpen`). Without it an open case is
   * always held. It is asked again inside the write, so a moment that turned wrong while the pictures were coming holds the case back.
   */
  mayReplaceOpen?: (caseId: string, kind: 'newer' | 'conflict') => boolean;
  /** Change notes: a version the notice names that this device already holds is not downloaded again (see `RestoreHooks.skipKnownVersion`). */
  skipKnownVersion?: () => boolean;
  /** Called right after an open case was replaced (before anything else is done), so the editor can load the new copy at once. */
  onReplacedOpen?: (caseId: string, opts?: { quiet?: boolean }) => void;
  /**
   * Called right after an OPEN case was removed here because another device deleted it for good (`'deleted'`) or moved it to the trash (`'trashed'`): the editor
   * must let go of it without saving, and the dentist is told. Unlike a newer copy, a removal is never held back for an open case.
   */
  onOpenGone?: (caseId: string, why: 'deleted' | 'trashed') => void;
  labels: () => RestoreLabels;
  /** A neutral picture for a thumbnail that is missing in Drive. */
  placeholder: () => Blob;
  newId?: () => string;
  /** Called with the number of cases to bring in as it becomes known, then after each one. */
  onProgress: (p: { done: number; total: number }) => void;
  /** Called once Drive has been looked at (the list of cases and the library are read): from here on the cases that are new or newer come in. For the log of the pass. */
  onListed?: (remote: ReadonlyMap<string, RemoteCaseEntry>) => void | Promise<void>;
  /** Called just before the repair of thumbnails that were missing runs, and only when some case is due (the log of the pass shows it as its own step). */
  onRepair?: () => void;
  thumbConcurrency?: number;
}

export interface RestoreRequest {
  /** The dentist said yes (or pressed "Restore from Google Drive"): an empty device is restored without asking. */
  confirmed: boolean;
  /** The dentist said "Not now" to the question for an empty device: leave it alone. */
  declined: boolean;
}

export interface RestoreOutcome {
  /** Cases written to this device (new ones, or replaced by a newer copy). */
  restored: number;
  /** Of those, how many were not on this device at all. */
  added: number;
  /** Cases removed because they were deleted for good on another device. */
  removed: number;
  /** Times both sides had changed: the older version was saved as a version of the case. */
  conflicts: number;
  /** Case files that could not be read (damaged, from a newer app version, missing): skipped, the rest went on. */
  unreadable: number;
  /** Cases whose newer copy could not be written here because this device cannot open its pictures (nothing was changed; the next pass tries again). */
  blocked: number;
  /** Cases not touched because they are open in the editor; they are brought in once it is closed. */
  held: string[];
  /** Of those held, the ones that were changed on both devices (the others only have a newer copy in Drive). */
  heldConflict: string[];
  /**
   * Of those held, the ones whose newer copy is only the app's own bookkeeping (a page brought up to date, a charge memory ...: nothing the dentist edited, see domain/edited.ts). They are brought in
   * the same way, but the dentist is not told about them: no "newer version" bar, no count.
   */
  heldQuiet: string[];
  /** Of `restored`, the cases that came in only with the app's own bookkeeping (see `heldQuiet`): they do not count as news ("N cases arrived", "Updated from your other device"). */
  quiet: number;
  /** An empty device and Drive has cases: how many, waiting for the dentist's yes. */
  offered: number | null;
  /** Empty device, Drive has cases, and the dentist said "Not now". */
  declined: boolean;
  /** The Drive library file added something to this device. */
  libraryChanged: boolean;
  /** What Drive listed (the upload step uses it so it does not repeat a deletion note that is already there). */
  remote: Map<string, RemoteCaseEntry>;
  /** The time (`updatedAt`, set by the device that saved it) of the newest version of a case that was written to this device now; null when none was. For "how long did it take". */
  newestArrival: number | null;
}

/** A case file we cannot use: skipped and counted, never a reason to stop. */
class Unreadable extends Error {}

/** A 1x1 neutral picture: stands in for a thumbnail that is missing in Drive. */
export function neutralPlaceholder(): Blob {
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

/* ------------------------------ photo rules ------------------------------ */

/** The image of this device's photo was changed here since it last matched Drive (or never did): it must not be replaced by another one. */
const localImageEdited = (p: PhotoRecord): boolean => !p.pending && (!p.driveSig || photoSignature(p) !== p.driveSig);

/** Did the image itself (not just its details) change in Drive since this device's copy? Compared by signature; older files without one only by size and type. */
function imageChangedRemotely(local: PhotoRecord, remote: BackupPhotoMeta): boolean {
  const localSig = local.pending ? (local.driveSig ?? undefined) : photoSignature(local);
  if (remote.sig && localSig) return remote.sig !== localSig;
  return photoStamp(remote) > photoStamp(local) && (remote.w !== local.w || remote.h !== local.h || remote.mime !== local.mime);
}

/** A photo as the device holds it right after a restore: the thumbnail stands in for the full image. */
function restoredPhoto(caseId: string, m: BackupPhotoMeta, thumb: Blob | null, placeholder: () => Blob): PhotoRecord {
  const { sig, ...meta } = m;
  const stand = thumb ?? placeholder();
  return {
    ...meta,
    caseId, // a photo always belongs to the case whose file lists it
    blob: stand,
    thumb: stand,
    pending: true,
    ...(thumb ? {} : { thumbPlaceholder: true }),
    updatedAt: photoStamp(m),
    // Drive already holds exactly this: the upload engine has nothing to send for it.
    driveFileId: null,
    driveSyncedAt: photoStamp(m),
    driveSig: sig ?? null,
  };
}

/* ------------------------------ the pass ------------------------------ */

const emptyOutcome = (): RestoreOutcome => ({ restored: 0, added: 0, removed: 0, conflicts: 0, unreadable: 0, blocked: 0, held: [], heldConflict: [], heldQuiet: [], quiet: 0, offered: null, declined: false, libraryChanged: false, remote: new Map(), newestArrival: null });

export async function runRestore(deps: RestoreDeps, req: RestoreRequest): Promise<RestoreOutcome> {
  const { db, provider } = deps;
  const out = emptyOutcome();

  for await (const entry of provider.listCases()) {
    deps.check();
    out.remote.set(entry.caseId, entry);
  }

  out.libraryChanged = await restoreLibrary(deps);
  deps.check();
  await deps.onListed?.(out.remote);
  // A version that came in through the instant mirror and that Drive now lists is confirmed (see mirrorBook.ts).
  await confirmMirrors(db, [...out.remote.values()].filter((e) => !e.deleted).map((e): [string, number] => [e.caseId, e.updatedAt]));

  const locals = new Map((await db.cases.toArray()).map((c) => [c.id, c]));
  const notes = new Map((await db.tombstones.where('kind').equals('case').toArray()).map((t) => [t.refId, t]));
  let jobs: { entry: RemoteCaseEntry; decision: RemoteCaseDecision }[] = [];
  for (const entry of out.remote.values()) {
    const decision = decideRemoteCase(locals.get(entry.caseId), notes.get(entry.caseId), entry);
    if (decision !== 'skip') jobs.push({ entry, decision });
  }

  // An empty device (a new phone, a fresh install): the dentist is asked before dozens of cases are copied in.
  const arriving = jobs.filter((j) => j.decision === 'restore' || j.decision === 'restore_conflict').length;
  if (locals.size === 0 && arriving > 0 && !req.confirmed) {
    if (req.declined) out.declined = true;
    else out.offered = arriving;
    return out;
  }

  // What is open in the editor keeps its content (a newer copy comes in when the editor is closed), unless the app says it may be replaced now. A removal
  // (deleted for good, or in the trash) is never held back: a deletion is applied below whatever is open, and whether a newer copy trashes the case is only
  // known from its file, so that is checked in `restoreCase` (and a copy already seen not to is not read again until something changes).
  jobs = jobs.filter((j) => {
    const replaces = j.decision === 'restore' || j.decision === 'restore_conflict' || j.decision === 'keep_local_conflict';
    if (replaces && deps.isOpen(j.entry.caseId) && !mayReplace(deps, j.entry.caseId, j.decision) && heldSeenKey(db, j.entry.caseId) === heldKey(j.entry.updatedAt, locals.get(j.entry.caseId))) {
      out.held.push(j.entry.caseId);
      if (j.decision !== 'restore') out.heldConflict.push(j.entry.caseId);
      if (heldWasQuiet(db, j.entry.caseId)) out.heldQuiet.push(j.entry.caseId);
      return false;
    }
    return true;
  });
  const rank: Record<RemoteCaseDecision, number> = { delete_local: 0, record_deletion: 0, keep_local_reupload: 1, check_revival: 1, restore: 2, restore_conflict: 2, keep_local_conflict: 3, skip: 9 };
  jobs.sort((a, b) => rank[a.decision] - rank[b.decision] || b.entry.updatedAt - a.entry.updatedAt);

  const total = jobs.length;
  let done = 0;
  if (total > 0) deps.onProgress({ done, total });
  for (const job of jobs) {
    deps.check();
    await processJob(deps, job, out);
    deps.onProgress({ done: ++done, total });
  }

  await repairThumbnails(deps);
  return out;
}

/** One case that is new or newer in Drive: what is to be done about it (`decideRemoteCase`), and its entry as the listing (or the case file itself) described it. */
interface RestoreJob {
  entry: RemoteCaseEntry;
  decision: RemoteCaseDecision;
}

/**
 * THE per-case work of a restore, for every way a case comes in: the full look (`runRestore`) and the targeted look (`runTargetedRestore`) both go through here, so a
 * case file found by either is judged and merged by exactly the same code. `file`: the case file when it has been read already (not read again then).
 */
async function processJob(deps: RestoreDeps, job: RestoreJob, out: RestoreOutcome, file?: CaseFileRead): Promise<void> {
  const { db } = deps;
  const { entry, decision } = job;
  try {
    switch (decision) {
      case 'delete_local':
      case 'record_deletion':
        if ((await removeForGood(deps, entry.caseId, entry.updatedAt)) === 'removed') out.removed++;
        break;
      case 'keep_local_reupload':
        await markForUpload(db, entry.caseId);
        break;
      default: {
        const r = await restoreCase(deps, entry, file);
        if (r.kind === 'restored') {
          out.restored++;
          if (r.added) out.added++;
          if (r.conflict) out.conflicts++;
          if (r.quiet) out.quiet++;
          out.newestArrival = Math.max(out.newestArrival ?? 0, r.savedAt);
        } else if (r.kind === 'kept') out.conflicts++;
        else if (r.kind === 'removed') out.removed++;
        else if (r.kind === 'held') {
          out.held.push(entry.caseId);
          if (r.conflict) out.heldConflict.push(entry.caseId);
          if (r.quiet) out.heldQuiet.push(entry.caseId);
        }
      }
    }
  } catch (e) {
    // A case file we cannot use, or one the provider refuses for good, must not stop the others; anything else (offline, sign-in,
    // quota, Google trouble) ends the pass and the next one carries on: what was written stays.
    if (e instanceof Unreadable || isPermanent(e)) out.unreadable++;
    // The device refused to write the case (its stored pictures cannot be opened, so putting them back fails): the whole case was left as it was
    // (one transaction), nothing was lost, and it comes in on a later pass. The others carry on.
    else if (!(e instanceof DriveError) && (await picturesTrouble(db, entry.caseId))) out.blocked++;
    else throw e;
  }
}

/* ------------------------------ a targeted look ------------------------------ */

/** A case another device said it just put into Drive. `file`: the case file when this device already holds it (see `keepHeldFile`): then nothing is fetched. */
export interface TargetItem {
  caseId: string;
  /** The time (`updatedAt`) of the version the other device announced. */
  at: number;
  file?: CaseFileRead;
}

/**
 * A look at just these cases (up to a handful the other device named, or an open case whose newer copy has been waiting for a calm moment), instead of listing every case.
 * Each case file is read by the id this device remembers from the last listing, and then goes through EXACTLY the same decision and merge as a case file found by a full look
 * (`processJob`). `ok: false` (nothing was written) when the quick way cannot answer for sure, and the caller then does the full look: a case this device does not have, a
 * remembered file that is gone or unreadable, a file older than what was announced (a stale twin, a slow index). The library file is read only when `library` says it changed.
 */
export async function runTargetedRestore(deps: RestoreDeps, items: readonly TargetItem[], opts: { library: boolean }): Promise<{ ok: boolean; out: RestoreOutcome }> {
  const { db, provider } = deps;
  const out = emptyOutcome();
  if (items.length === 0 && !opts.library) return { ok: true, out };

  // 0. Change notes: a version the notice names that this device already holds (the notes carried it here, stamped with the very same time) is not downloaded. Drive has shown it,
  // so the mirror book forgets it (nothing is handed back to the upload). Every other case is read as always.
  const known: [string, number][] = [];
  const skip = new Set<string>();
  if (deps.skipKnownVersion?.() === true) {
    const here = await db.cases.bulkGet(items.map((i) => i.caseId));
    items.forEach((item, i) => {
      const local = here[i];
      if (!item.file && local && local.updatedAt === item.at && item.at > 0) {
        skip.add(item.caseId);
        known.push([item.caseId, item.at]);
      }
    });
    if (known.length) await confirmMirrors(db, known);
    if (skip.size === items.length && !opts.library) return { ok: true, out };
  }

  // 1. Read every case file first: nothing is written unless all of them can be read.
  const read: { item: TargetItem; file: CaseFileRead }[] = [];
  for (const item of items) {
    if (skip.has(item.caseId)) continue;
    deps.check();
    let file = item.file;
    if (!file) {
      const raw = await provider.getCaseKnown?.(item.caseId);
      if (raw === undefined || raw === null) return { ok: false, out };
      try {
        file = interpretCaseFile(raw, item.caseId);
      } catch (e) {
        if (e instanceof Unreadable) return { ok: false, out };
        throw e;
      }
    }
    read.push({ item, file });
  }

  await confirmMirrors(db, read.flatMap(({ item, file }): [string, number][] => ('deletedAt' in file ? [] : [[item.caseId, file.case.updatedAt]])));

  // 2. Is each one what was announced (or is this device already as far)? A case this device does not have is a new case: the full look brings it.
  const locals = new Map((await db.cases.bulkGet(read.map((r) => r.item.caseId))).filter((c): c is CaseRecord => !!c).map((c) => [c.id, c]));
  const jobs: { job: RestoreJob; file: CaseFileRead }[] = [];
  const notes = new Map((await db.tombstones.where('kind').equals('case').toArray()).map((t) => [t.refId, t]));
  for (const { item, file } of read) {
    const local = locals.get(item.caseId);
    if (!local) return { ok: false, out };
    const gone = 'deletedAt' in file ? file : null;
    const live = 'deletedAt' in file ? null : file;
    const fileAt = gone ? gone.deletedAt : live!.case.updatedAt;
    if (fileAt < item.at && local.updatedAt < item.at) return { ok: false, out };
    const entry: RemoteCaseEntry = { caseId: item.caseId, updatedAt: fileAt, deleted: !!gone, fileId: '' };
    const decision = decideRemoteCase(local, notes.get(item.caseId), { updatedAt: fileAt, deleted: !!gone, revivedAt: live ? (live.case.revivedAt ?? null) : undefined });
    if (decision === 'skip') {
      dropHeldFile(db, item.caseId);
      continue;
    }
    jobs.push({ job: { entry, decision }, file });
  }

  // 3. The same work, case by case.
  for (const { job, file } of jobs) {
    deps.check();
    await processJob(deps, job, out, file);
  }
  if (opts.library) out.libraryChanged = await restoreLibrary(deps);
  return { ok: true, out };
}

/* ------------------------------ a copy that came through the instant mirror ------------------------------ */

/**
 * Case files that came through the INSTANT MIRROR (features/live/mirror.ts), by object. The mark travels with the file object itself, so a mirrored copy that is kept in
 * memory for an open case (`keepHeldFile`) and applied later through the targeted look is still treated as one. A mirrored copy is the very case file a device would have
 * read from Drive, minus the pictures: it goes through the same decision and merge (`processJob`), with ONE difference: it never touches pictures. It is used only while it
 * lists exactly the pictures this device has; otherwise nothing is written and Drive (which carries the pictures) is asked to bring the case.
 */
const mirrorFiles = new WeakMap<object, { concurrent: boolean }>();
/** `concurrent`: this device holds a version the sending device had not seen when it made the edit (see `mirrorDecision`). */
export const markMirrorFile = (file: CaseBackupFile, concurrent: boolean): CaseBackupFile => (mirrorFiles.set(file, { concurrent }), file);
const isMirrorFile = (file: CaseFileRead): boolean => !('deletedAt' in file) && mirrorFiles.has(file);

/**
 * A mirrored copy is the sending device's edit. When this device holds a version the sender had NOT seen when it made the edit (the sender says which Drive version it last
 * matched; see features/live/mirror.ts), the two are concurrent edits and the copy must never simply replace this device's: it would drop what only this device has, and the
 * Drive copy that merges both could look the same age. So a plain 'restore' becomes 'restore_conflict': the newer copy's typed words win and nothing this device DID is
 * dropped, exactly like a case changed on both devices that comes from Drive.
 */
function mirrorDecision(decision: RemoteCaseDecision, file: CaseFileRead, local: Pick<CaseRecord, 'updatedAt'> | undefined): RemoteCaseDecision {
  if (decision !== 'restore' || !local || !isMirrorFile(file)) return decision;
  return mirrorFiles.get(file as object)?.concurrent ? 'restore_conflict' : decision;
}

/** Does the mirrored copy list exactly the pictures this device holds, none of them with a changed image? (Their details, name / order / cover, may differ: those are text.) */
function mirrorPhotosAgree(file: CaseBackupFile, here: readonly PhotoRecord[]): boolean {
  if (file.photos.length !== here.length) return false;
  const mine = new Map(here.map((p) => [p.id, p]));
  if (mine.size !== here.length) return false;
  return file.photos.every((m) => {
    const p = mine.get(m.id);
    return !!p && !needsThumbnail(m, p, undefined);
  });
}

/** What happened to a mirrored copy: written (or merged in), kept for an open case, nothing to do (unknown case, not newer), or it lists other pictures than this device has. */
export type MirrorResult = 'applied' | 'held' | 'ignored' | 'needs_drive';

/**
 * A case file received through the instant mirror, judged and merged exactly like a case file found in Drive at that `updatedAt` (`processJob`: `decideRemoteCase`, then
 * `restoreCase` / `keepLocal`, with the open-case rules, `mergeCaseFields`, the trash rule). The bookkeeping is the one a Drive restore writes: the case is stamped as
 * matching Drive at that version (`driveSyncedAt = updatedAt`), so this device does not upload what it merely received and the later look at Drive finds the same
 * `updatedAt` and does nothing. A case this device does not have, or whose anonymous code differs, is ignored (Drive brings new cases with their pictures).
 */
export async function runMirrorRestore(deps: RestoreDeps, file: CaseBackupFile, concurrent = false): Promise<{ result: MirrorResult; out: RestoreOutcome }> {
  const { db } = deps;
  const out = emptyOutcome();
  const caseId = file.case.id;
  const remoteAt = file.case.updatedAt;
  const local = await db.cases.get(caseId);
  if (!local || !local.syncId || local.syncId !== file.case.syncId) return { result: 'ignored', out };
  const note = await db.tombstones.get(tombstoneId('case', caseId));
  markMirrorFile(file, concurrent);
  const decision = mirrorDecision(decideRemoteCase(local, note, { updatedAt: remoteAt, deleted: false, revivedAt: file.case.revivedAt ?? null }), file, local);
  // Older or the same version, a case that stays deleted, a removal: not the mirror's business (the removal signal and Drive carry those).
  if (decision !== 'restore' && decision !== 'restore_conflict' && decision !== 'keep_local_conflict') return { result: 'ignored', out };
  if (!mirrorPhotosAgree(file, await photosOfCase(db, caseId))) return { result: 'needs_drive', out };
  await processJob(deps, { entry: { caseId, updatedAt: remoteAt, deleted: false, fileId: '' }, decision }, out, file);
  if (out.held.length > 0) return { result: 'held', out };
  return { result: out.restored + out.conflicts + out.removed > 0 ? 'applied' : 'ignored', out };
}

/* ------------------------------ a newer copy waiting for an open case ------------------------------ */

/** How long a downloaded case file is kept in memory for an open case that could not take it yet. */
export const HELD_FILE_KEEP_MS = 10 * 60 * 1000;
const heldFiles = new WeakMap<CaseCaptureDB, Map<string, { file: CaseBackupFile; remoteAt: number; keptAt: number }>>();

/** The newer copy of an OPEN case was downloaded but the moment was not calm: kept in memory (this case, this version only) so it is not downloaded a second time. */
function keepHeldFile(db: CaseCaptureDB, caseId: string, file: CaseBackupFile, now: number): void {
  let m = heldFiles.get(db);
  if (!m) heldFiles.set(db, (m = new Map()));
  const have = m.get(caseId);
  // Only a newer version replaces a kept one.
  if (have && have.remoteAt > file.case.updatedAt) return;
  m.set(caseId, { file, remoteAt: file.case.updatedAt, keptAt: now });
}

/** Forget the kept file of a case (it was applied, a newer one came, the case was closed or went). */
export function dropHeldFile(db: CaseCaptureDB, caseId: string): void {
  heldFiles.get(db)?.delete(caseId);
}

/** The kept file of an open case, unless it is older than `HELD_FILE_KEEP_MS` (then it is dropped and null is returned). */
export function heldFileOf(db: CaseCaptureDB, caseId: string, now: number): CaseBackupFile | null {
  const have = heldFiles.get(db)?.get(caseId);
  if (!have) return null;
  if (now - have.keptAt >= HELD_FILE_KEEP_MS || now < have.keptAt) {
    dropHeldFile(db, caseId);
    return null;
  }
  return have.file;
}

/**
 * An open case whose newer copy was looked at and does not trash it: remembered with what it was compared with (Drive's time, and this device's copy), so the
 * next pass does not read the same file again. Anything that changes either side makes the key differ.
 */
const heldSeen = new WeakMap<CaseCaptureDB, Map<string, string>>();
const heldKey = (remoteAt: number, local: Pick<CaseRecord, 'updatedAt' | 'deletedAt' | 'trashAct'> | undefined): string => `${remoteAt}|${local?.updatedAt}|${local?.deletedAt ?? ''}|${local?.trashAct?.at ?? ''}`;
const heldSeenKey = (db: CaseCaptureDB, caseId: string): string | undefined => heldSeen.get(db)?.get(caseId);
/** The held cases whose newer copy is only the app's own bookkeeping (`quiet`, see `RestoreOutcome.heldQuiet`). */
const heldQuiet = new WeakMap<CaseCaptureDB, Set<string>>();
const heldWasQuiet = (db: CaseCaptureDB, caseId: string): boolean => heldQuiet.get(db)?.has(caseId) === true;
function rememberHeld(db: CaseCaptureDB, caseId: string, key: string | null, quiet = false): void {
  let m = heldSeen.get(db);
  if (!m) heldSeen.set(db, (m = new Map()));
  let q = heldQuiet.get(db);
  if (!q) heldQuiet.set(db, (q = new Set()));
  if (key === null) m.delete(caseId);
  else m.set(caseId, key);
  if (key !== null && quiet) q.add(caseId);
  else q.delete(caseId);
}

/**
 * Does a copy from another device hold nothing the dentist edited? Neither side has a REAL edit since the two last matched (`driveSyncedAt`): what is new on either side is the app's
 * own work (a page or link brought up to date, a charge memory, the team engine ...). Such a copy is brought in like any other (and merged the same way when both sides saved), but
 * without telling the dentist about it (domain/edited.ts): no bar, no notice, no count. A copy of an older app has no such memory and counts as edited at its own time, so it is news as before.
 */
function isQuietArrival(decision: RemoteCaseDecision, local: CaseRecord | undefined, remote: CaseRecord): boolean {
  if (!local || (decision !== 'restore' && decision !== 'restore_conflict' && decision !== 'keep_local_conflict')) return false;
  const synced = local.driveSyncedAt ?? 0;
  const mine = editedOf(local);
  return mine <= synced && editedOf(remote) <= Math.max(mine, synced);
}

/** An open case is replaced only for a newer copy (never a deletion) and only when the app says the moment is right (or the dentist said "Update now"). */
function mayReplace(deps: RestoreDeps, caseId: string, decision: RemoteCaseDecision): boolean {
  // (A conflict where this device's copy is the newer one changes the open case too: the other device's actions are merged into it.)
  if (decision !== 'restore' && decision !== 'restore_conflict' && decision !== 'keep_local_conflict') return false;
  return deps.mayReplaceOpen?.(caseId, decision === 'restore' ? 'newer' : 'conflict') === true;
}

/** Is a failed local write explained by pictures this device cannot open? (Asks for a health check when it is.) */
async function picturesTrouble(db: CaseCaptureDB, caseId: string): Promise<boolean> {
  try {
    const stuck = deviceKnownStuck() || (await unreadableOf(await db.photos.where('caseId').equals(caseId).toArray())).length > 0;
    if (stuck) requestHealthCheck('drive-restore');
    return stuck;
  } catch {
    return false;
  }
}

/* ------------------------------ the library ------------------------------ */

export async function restoreLibrary(deps: RestoreDeps): Promise<boolean> {
  let raw: unknown;
  try {
    raw = await deps.provider.getLibrary();
  } catch (e) {
    if (e instanceof SyntaxError) return false; // a damaged library file is skipped: the cases matter more
    throw e;
  }
  const lib = raw === null ? null : parseLibraryBackup(raw);
  if (!lib) return false;
  const { db } = deps;
  const written = await db.transaction('rw', [db.learned, db.pairs, db.corrections, db.kv, db.templates], () => mergeLibraryData(lib, db));
  return written > 0;
}

/* ------------------------------ deletions ------------------------------ */

/** A deletion note from Drive, applied; if the case was open in the editor, the editor lets go of it (nothing of it is saved) and the dentist is told. */
export async function removeForGood(deps: Pick<RestoreDeps, 'db' | 'isOpen' | 'onOpenGone'>, caseId: string, at: number): Promise<'removed' | 'recorded' | 'unchanged'> {
  const wasOpen = deps.isOpen(caseId);
  const r = await applyDeletion(deps, caseId, at);
  if (r === 'removed' && wasOpen) tellOpenGone(deps, caseId, 'deleted');
  if (r === 'removed') {
    rememberHeld(deps.db, caseId, null);
    dropHeldFile(deps.db, caseId);
  }
  return r;
}

function tellOpenGone(deps: Pick<RestoreDeps, 'onOpenGone'>, caseId: string, why: 'deleted' | 'trashed'): void {
  try {
    deps.onOpenGone?.(caseId, why);
  } catch (e) {
    console.warn('The open case could not be closed', e);
  }
}

async function applyDeletion(deps: Pick<RestoreDeps, 'db'>, caseId: string, at: number): Promise<'removed' | 'recorded' | 'unchanged'> {
  const { db } = deps;
  const note: Tombstone = { id: tombstoneId('case', caseId), kind: 'case', refId: caseId, caseId, at };
  return db.transaction('rw', [db.cases, db.photos, db.snapshots, db.tombstones], async () => {
    const local = await db.cases.get(caseId);
    if (local) {
      // Deleted for good somewhere else: it goes, however recently it was saved here. Only a case the dentist brought back from a file after that stays.
      if (caseVsTombstone(local, note) === 'case') return 'unchanged';
      await db.photos.where('caseId').equals(caseId).delete();
      await db.snapshots.where('caseId').equals(caseId).delete();
      await db.cases.delete(caseId);
    }
    const merged = mergeTombstone(await db.tombstones.get(note.id), note);
    if (merged) await db.tombstones.put(merged);
    return local ? 'removed' : 'recorded';
  });
}

/** The case stays on this device although Drive says it was deleted: make the next backup pass send all of it again. */
async function markForUpload(db: CaseCaptureDB, caseId: string): Promise<void> {
  await db.transaction('rw', db.cases, db.photos, db.photoSync, async () => {
    await db.cases.where('id').equals(caseId).modify((c) => {
      c.driveSyncedAt = null;
      c.driveFolderId = null;
    });
    await forgetSyncOfCases(db, [caseId]);
  });
}

/* ------------------------------ one case ------------------------------ */

type CaseResult = { kind: 'restored'; added: boolean; conflict: boolean; savedAt: number; quiet?: boolean } | { kind: 'kept' } | { kind: 'removed' } | { kind: 'held'; conflict: boolean; quiet?: boolean } | { kind: 'unchanged' };

/** A case file as read from the provider: the case with its photos, or the note of a case deleted for good. */
export type CaseFileRead = CaseBackupFile | { deletedAt: number };

async function readCaseFile(deps: RestoreDeps, caseId: string): Promise<CaseFileRead> {
  let raw: unknown;
  try {
    raw = await deps.provider.getCase(caseId);
  } catch (e) {
    if (e instanceof SyntaxError) throw new Unreadable('corrupt');
    throw e;
  }
  return interpretCaseFile(raw, caseId);
}

/** What a case file's content says (the same for a file found by a full look and one fetched by the id this device remembers). Throws `Unreadable`. */
function interpretCaseFile(raw: unknown, caseId: string): CaseFileRead {
  if (raw === null) throw new Unreadable('missing');
  const parsed = parseCaseBackup(raw);
  if (parsed.ok) {
    if (parsed.file.case.id !== caseId) throw new Unreadable('corrupt');
    return parsed.file;
  }
  if (parsed.reason === 'deleted') return { deletedAt: parsed.deletedAt };
  throw new Unreadable(parsed.reason);
}

async function restoreCase(deps: RestoreDeps, entry: RemoteCaseEntry, preread?: CaseFileRead): Promise<CaseResult> {
  const { db, provider } = deps;
  const caseId = entry.caseId;
  const file = preread ?? (await readCaseFile(deps, caseId));
  if ('deletedAt' in file) return (await removeForGood(deps, caseId, file.deletedAt)) === 'removed' ? { kind: 'removed' } : { kind: 'unchanged' };

  // The listing can be a little older than the file: decide again with what the file really says (and, for a case this device holds a deletion note for,
  // whether it was brought back from a file after that note: only the file says).
  const remoteAt = file.case.updatedAt;
  const local = await db.cases.get(caseId);
  const note = await db.tombstones.get(tombstoneId('case', caseId));
  const decision = mirrorDecision(decideRemoteCase(local, note, { updatedAt: remoteAt, deleted: false, revivedAt: file.case.revivedAt ?? null }), file, local);
  if (decision === 'skip' && !local && note) {
    // A live copy of a case deleted for good (an older app version on another device wrote it): it does not come in, and Drive is told again (see below).
    await reassertDeletion(deps, note, remoteAt);
    return { kind: 'unchanged' };
  }
  // A copy that came through the instant mirror carries no pictures: it is used only while it lists exactly the pictures this device has (see `runMirrorRestore`).
  // (A copy kept for an open case can meet a changed set later: it is let go, and Drive brings the case with its pictures.)
  if (decision !== 'skip' && isMirrorFile(file) && !mirrorPhotosAgree(file, await photosOfCase(db, caseId))) {
    rememberHeld(db, caseId, null);
    dropHeldFile(db, caseId);
    return { kind: 'unchanged' };
  }
  if (decision === 'keep_local_conflict') return keepLocal(deps, file);
  if (decision !== 'restore' && decision !== 'restore_conflict') return { kind: 'unchanged' };

  // An open case keeps its content unless the app allows the swap now. A copy that puts the case in the trash is the exception: the editor lets go of it anyway.
  if (deps.isOpen(caseId) && !trashesIt(local, file.case) && !mayReplace(deps, caseId, decision)) {
    const quiet = isQuietArrival(decision, local, file.case);
    rememberHeld(db, caseId, heldKey(remoteAt, local), quiet);
    keepHeldFile(db, caseId, file, deps.now());
    return { kind: 'held', conflict: decision === 'restore_conflict', quiet };
  }

  // A case brought back from a file: the deletion notes of its pictures (made when it was deleted) do not apply to it.
  const reviving = !local && !!note;
  // Network first (nothing is written yet): the thumbnails of the photos that are new here or whose image changed.
  const photosHere = new Map((await photosOfCase(db, caseId)).map((p) => [p.id, p]));
  const photoNotes = await photoTombstones(db, file.photos.filter((m) => !photosHere.has(m.id)));
  const wanted = file.photos.filter((m) => needsThumbnail(m, photosHere.get(m.id), photoNotes.get(m.id), reviving));
  const thumbs = new Map<string, Blob | null>();
  if (wanted.length > 0) {
    await provider.listPhotoFiles?.(caseId, 'thumb');
    await mapLimit(wanted, deps.thumbConcurrency ?? 3, async (m) => {
      deps.check();
      try {
        // a thumbnail that arrived cut short counts as missing (the stand-in picture shows, and the later look for the real one fetches it again)
        thumbs.set(m.id, await wholeOrNull(await provider.getPhoto(caseId, m.id, 'thumb')));
      } catch (e) {
        if (!isPermanent(e)) throw e;
        thumbs.set(m.id, null);
      }
    });
  }

  // Then ONE transaction: the case, its photos, the versions: all of it or none.
  let outcome: CaseResult = { kind: 'unchanged' };
  let usedStandIn = false;
  let openReplaced = false;
  let becameTrashed = false;
  let stampBefore: number | null = null;
  await db.transaction('rw', [db.cases, db.photos, db.photoSync, db.snapshots, db.tombstones], async () => {
    const cur = await db.cases.get(caseId);
    const caseNote = await db.tombstones.get(tombstoneId('case', caseId));
    const decided = mirrorDecision(decideRemoteCase(cur, caseNote, { updatedAt: remoteAt, deleted: false, revivedAt: file.case.revivedAt ?? null }), file, cur);
    // Something changed here while the pictures were coming: look again on the next pass.
    if (decided !== 'restore' && decided !== 'restore_conflict') return;
    // A mirrored copy is written only while the pictures still agree (a picture added or taken away meanwhile: nothing is written, Drive brings the case).
    if (isMirrorFile(file) && !mirrorPhotosAgree(file, await photosOfCase(db, caseId))) return;
    stampBefore = cur?.driveSyncedAt ?? null;
    let replacedOpen = false;
    if (deps.isOpen(caseId)) {
      if (!trashesIt(cur, file.case) && !mayReplace(deps, caseId, decided)) {
        const quiet = isQuietArrival(decided, cur, file.case);
        outcome = { kind: 'held', conflict: decided === 'restore_conflict', quiet };
        rememberHeld(db, caseId, heldKey(remoteAt, cur), quiet);
        keepHeldFile(db, caseId, file, deps.now());
        return;
      }
      replacedOpen = true;
    }
    const revive = !cur && !!caseNote;
    const curPhotos = new Map((await photosOfCase(db, caseId)).map((p) => [p.id, p]));
    const curNotes = await photoTombstones(db, file.photos.filter((m) => !curPhotos.has(m.id)));

    const put: PhotoRecord[] = [];
    const clearNotes: string[] = [];
    let keptLocalWork = false;
    for (const m of file.photos) {
      const mine = curPhotos.get(m.id);
      const note = curNotes.get(m.id);
      if (!mine) {
        // Deleted here after that version of the photo: it stays deleted (the upload pass tells Drive). (Not for a case brought back from a file.)
        if (!revive && photoVsTombstone(m, note) === 'tombstone') continue;
        // An id that already belongs to another case here is never taken over.
        const other = await db.photos.get(m.id);
        if (other && other.caseId !== caseId) continue;
        if (!thumbs.has(m.id)) return;
        if (note) clearNotes.push(note.id);
        const stand = thumbs.get(m.id) ?? null;
        if (!stand) usedStandIn = true;
        put.push(restoredPhoto(caseId, m, stand, deps.placeholder));
        continue;
      }
      const { sig, ...meta } = m;
      // Details by the newest change; the full image on the device is never replaced by a pending copy (mergePhoto).
      const incoming: PhotoRecord = { ...meta, blob: mine.blob, thumb: mine.thumb, pending: mine.pending, driveSig: mine.driveSig };
      let next: PhotoRecord = { ...(mergePhoto(mine, incoming) ?? mine) };
      const edited = localImageEdited(mine);
      if (!edited && imageChangedRemotely(mine, m)) {
        if (!thumbs.has(m.id)) return;
        const stand = thumbs.get(m.id) ?? null;
        if (!stand) usedStandIn = true;
        next = { ...next, blob: stand ?? deps.placeholder(), thumb: stand ?? deps.placeholder(), w: m.w, h: m.h, mime: m.mime, pending: true, driveSig: sig ?? null };
        // The new picture comes with how it was edited and what it is made of; the old original does not belong to it (the new one arrives with the full image).
        if (m.edit) next.edit = m.edit;
        else delete next.edit;
        if (m.composite) next.composite = m.composite;
        else delete next.composite;
        delete next.orig;
        if (stand) delete next.thumbPlaceholder;
        else next.thumbPlaceholder = true;
      } else if (!edited && mine.pending && sig && !mine.driveSig) {
        next.driveSig = sig;
      }
      if (edited || photoStamp(mine) > photoStamp(m)) keptLocalWork = true;
      else next.driveSyncedAt = photoStamp(next);
      put.push(next);
    }
    // Photos here that the new copy does not list: deleted elsewhere (they were in Drive and unchanged since), or added here and not sent yet (kept).
    const listed = new Set(file.photos.map((m) => m.id));
    const remove: string[] = [];
    for (const [id, mine] of curPhotos) {
      if (listed.has(id)) continue;
      if (mine.driveSyncedAt != null && photoStamp(mine) <= mine.driveSyncedAt) remove.push(id);
      else keptLocalWork = true;
    }

    const incomingCase = { ...file.case } as CaseRecord;
    let merged = mergeCase(cur, incomingCase, deps.newId);
    if (!merged) return;
    // Both devices changed the case: the newer copy's typed words win, but nothing the other device DID is dropped (ticks, steps, links, sharing, charges).
    let gainedHere = false;
    if (decided === 'restore_conflict' && cur) {
      const both = mergeCaseFields(merged, cur);
      if (!sameCaseContent(both, merged)) {
        merged = both;
        gainedHere = true;
      }
    }
    merged.driveFolderId = cur?.driveFolderId ?? null;
    merged.driveSyncedAt = remoteAt;
    // The content was decided above (the newer copy). Whether the case is in the trash is its own fact: the later trash action wins, whichever copy it is on.
    let trashOnlyHere = false;
    if (cur) {
      const trash = mergeTrash(cur, incomingCase);
      merged.deletedAt = trash.deletedAt;
      if (trash.trashAct) merged.trashAct = trash.trashAct;
      else delete merged.trashAct;
      trashOnlyHere = trashDiffers(merged, incomingCase);
      becameTrashed = !cur.deletedAt && !!merged.deletedAt;
    }
    // The merge holds something that is only on this device (work, or a trash action Drive does not know yet): it is a new version, and goes back to Drive.
    // (Likewise when the merge took something from this device's copy: it is newer than both, so every device takes it and Drive gets it.)
    if (keptLocalWork || trashOnlyHere || gainedHere) {
      merged.updatedAt = Math.max(deps.now(), remoteAt + 1);
      // (The merge is not an edit: the case was last edited when the later of the two copies was.)
      if (cur) setEditedAt(merged, Math.max(editedOf(cur), editedOf(incomingCase)));
    }

    if (decided === 'restore_conflict' && cur) {
      await addSnapshot(db, { id: `${BEFORE_UPDATE_PREFIX}${caseId}-${cur.updatedAt}`, caseId, at: deps.now(), label: deps.labels().replacedHere, data: { ...structuredClone(cur), driveFolderId: null, driveSyncedAt: null } });
    }
    await db.cases.put(merged);
    // (A photo row and its note about Drive are always written together: see storage/photoSync.ts.)
    await putPhotos(db, put);
    if (remove.length) {
      await db.photos.bulkDelete(remove);
      await db.photoSync.bulkDelete(remove);
    }
    if (caseNote) await db.tombstones.delete(caseNote.id); // edited after it was deleted: the note no longer applies
    if (clearNotes.length) await db.tombstones.bulkDelete(clearNotes);
    const quiet = isQuietArrival(decided, cur, incomingCase);
    outcome = { kind: 'restored', added: !cur, conflict: decided === 'restore_conflict', savedAt: remoteAt, quiet };
    openReplaced = replacedOpen;
  });
  if ((outcome as CaseResult).kind === 'restored') {
    // (assigned inside the transaction)
    rememberHeld(db, caseId, null);
    dropHeldFile(db, caseId);
    // Came in through the instant mirror and is exactly that version now: Drive is trusted to show it soon (see mirrorBook.ts); if not, this device sends it itself.
    if (isMirrorFile(file)) {
      const row = await db.cases.get(caseId);
      if (row && row.updatedAt === remoteAt && row.driveSyncedAt === remoteAt) await noteMirrorApplied(db, caseId, remoteAt, stampBefore, deps.now());
    }
  }
  // The editor loads the new copy at once (before the rest of the pass goes on), so nothing typed on the old one can be saved over it. A case that is now in the
  // trash is not loaded: the editor lets go of it without saving.
  if (openReplaced && becameTrashed) tellOpenGone(deps, caseId, 'trashed');
  else if (openReplaced) {
    try {
      // (A copy that holds only the app's own bookkeeping is loaded without the "Updated from your other device" notice.)
      deps.onReplacedOpen?.(caseId, { quiet: (outcome as CaseResult).kind === 'restored' && (outcome as { quiet?: boolean }).quiet === true });
    } catch (e) {
      console.warn('The open case could not be refreshed', e);
    }
  }

  if (usedStandIn) await rememberRetry(db, caseId);
  return outcome;
}

/**
 * This device's copy is newer, but Drive's was changed too since they last matched. This device's typed words stay and Drive's copy is saved as a version, and
 * nothing the other device DID is lost: its ticks, steps, links, sharing and charges are merged in (`mergeCaseFields`), and the pictures that only Drive's copy lists
 * come in BEFORE this device's copy goes back to Drive, so the case file it sends lists them too (otherwise the device that added them would take their absence
 * for a deletion). A copy that gained something is simply sent again by the normal upload, because it is still newer than the last match.
 */
async function keepLocal(deps: RestoreDeps, file: CaseBackupFile): Promise<CaseResult> {
  const { db, provider } = deps;
  const caseId = file.case.id;
  const remoteAt = file.case.updatedAt;
  const first = await db.cases.get(caseId);
  if (!first || decideRemoteCase(first, undefined, { updatedAt: remoteAt, deleted: false }) !== 'keep_local_conflict') return { kind: 'unchanged' };
  // The merge changes the case: an open case keeps its content unless the app allows the swap now (the dentist's "Update now"), like a newer copy does.
  // (A removal is never held back: when the other copy puts the case in the trash, the editor lets go of it anyway.)
  if (deps.isOpen(caseId) && !trashesIt(first, file.case) && !mayReplace(deps, caseId, 'keep_local_conflict')) {
    const quiet = isQuietArrival('keep_local_conflict', first, file.case);
    rememberHeld(db, caseId, heldKey(remoteAt, first), quiet);
    keepHeldFile(db, caseId, file, deps.now());
    return { kind: 'held', conflict: true, quiet };
  }

  // Network first (nothing is written yet): the thumbnails of the pictures that only Drive's copy lists (and that were not deleted here).
  const photosHere = new Map((await photosOfCase(db, caseId)).map((p) => [p.id, p]));
  const photoNotes = await photoTombstones(db, file.photos.filter((m) => !photosHere.has(m.id)));
  const wanted = file.photos.filter((m) => !photosHere.has(m.id) && photoVsTombstone(m, photoNotes.get(m.id)) !== 'tombstone');
  const thumbs = new Map<string, Blob | null>();
  if (wanted.length > 0) {
    await provider.listPhotoFiles?.(caseId, 'thumb');
    await mapLimit(wanted, deps.thumbConcurrency ?? 3, async (m) => {
      deps.check();
      try {
        // a thumbnail that arrived cut short counts as missing (the stand-in picture shows, and the later look for the real one fetches it again)
        thumbs.set(m.id, await wholeOrNull(await provider.getPhoto(caseId, m.id, 'thumb')));
      } catch (e) {
        if (!isPermanent(e)) throw e;
        thumbs.set(m.id, null);
      }
    });
  }

  let kept = false;
  let heldOpen = false;
  let heldQuietOpen = false;
  let keptQuiet = false;
  let becameTrashed = false;
  let openReplaced = false;
  let usedStandIn = false;
  // The version of this case that went out through the instant mirror: other devices may hold exactly it (see `noteMirrorSent`).
  const sentAt = await mirrorSentAt(db, caseId);
  await db.transaction('rw', [db.cases, db.photos, db.photoSync, db.snapshots, db.tombstones], async () => {
    const cur = await db.cases.get(caseId);
    if (!cur || decideRemoteCase(cur, undefined, { updatedAt: remoteAt, deleted: false }) !== 'keep_local_conflict') return;
    // A mirrored copy is merged in only while the pictures still agree (see `runMirrorRestore`).
    if (isMirrorFile(file) && !mirrorPhotosAgree(file, await photosOfCase(db, caseId))) return;
    const open = deps.isOpen(caseId);
    if (open && !trashesIt(cur, file.case) && !mayReplace(deps, caseId, 'keep_local_conflict')) {
      // The dentist opened it while the pictures were coming.
      heldQuietOpen = isQuietArrival('keep_local_conflict', cur, file.case);
      rememberHeld(db, caseId, heldKey(remoteAt, cur), heldQuietOpen);
      keepHeldFile(db, caseId, file, deps.now());
      heldOpen = true;
      return;
    }
    await addSnapshot(db, { id: `drive-remote-${caseId}-${remoteAt}`, caseId, at: deps.now(), label: deps.labels().fromOtherDevice, data: structuredClone(file.case as CaseRecord) });

    // The pictures only Drive's copy has: the details now, the pictures themselves as pending (like a restore). A picture deleted here stays deleted.
    const curPhotos = new Map((await photosOfCase(db, caseId)).map((p) => [p.id, p]));
    const curNotes = await photoTombstones(db, file.photos.filter((m) => !curPhotos.has(m.id)));
    const put: PhotoRecord[] = [];
    const clearNotes: string[] = [];
    for (const m of file.photos) {
      if (curPhotos.has(m.id)) continue;
      const note = curNotes.get(m.id);
      if (photoVsTombstone(m, note) === 'tombstone') continue;
      const other = await db.photos.get(m.id);
      if (other && other.caseId !== caseId) continue;
      // (A picture that appeared in the listing after the pictures were fetched is brought in on a later pass.)
      if (!thumbs.has(m.id)) continue;
      if (note) clearNotes.push(note.id);
      const stand = thumbs.get(m.id) ?? null;
      if (!stand) usedStandIn = true;
      put.push(restoredPhoto(caseId, m, stand, deps.placeholder));
    }

    // This device's content stays; what the other copy has that this one lacks is added (the paid-export memory and the counting stamp are never lost either).
    const both = mergeCaseFields(cur, file.case as CaseRecord);
    const lastEdit = editedOf(both);
    both.updatedAt = cur.updatedAt;
    setEditedAt(both, lastEdit);
    const contentChanged = !sameCaseContent(both, cur);
    // Other devices may hold this very version from the instant mirror (without these words, or without these pictures): what this merge adds makes it a NEW version for
    // them, which is sent again as one (a copy from Drive with the same age as the one they hold would be taken for the same).
    const newVersion = sentAt === cur.updatedAt && (contentChanged || put.length > 0);
    if (newVersion) {
      both.updatedAt = Math.max(deps.now(), cur.updatedAt + 1);
      setEditedAt(both, lastEdit);
    }
    if (contentChanged || newVersion) {
      await db.cases.put(both);
      openReplaced = open && contentChanged;
      keptQuiet = isQuietArrival('keep_local_conflict', cur, file.case);
    }
    await putPhotos(db, put);
    if (clearNotes.length) await db.tombstones.bulkDelete(clearNotes);
    // The trash is the later action's, wherever it was done (this copy is going to Drive anyway: it is newer than the last match).
    const trash = mergeTrash(cur, file.case);
    if (trashDiffers(trash, cur)) {
      await db.cases
        .where('id')
        .equals(caseId)
        .modify((c) => {
          c.deletedAt = trash.deletedAt;
          if (trash.trashAct) c.trashAct = trash.trashAct;
          else delete c.trashAct;
        });
      becameTrashed = !cur.deletedAt && !!trash.deletedAt;
    }
    kept = true;
  });
  if (kept) {
    rememberHeld(db, caseId, null);
    dropHeldFile(db, caseId);
  }
  if (becameTrashed && deps.isOpen(caseId)) tellOpenGone(deps, caseId, 'trashed');
  else if (openReplaced) {
    try {
      deps.onReplacedOpen?.(caseId, { quiet: keptQuiet });
    } catch (e) {
      console.warn('The open case could not be refreshed', e);
    }
  }
  if (usedStandIn) await rememberRetry(db, caseId);
  if (heldOpen) return { kind: 'held', conflict: true, quiet: heldQuietOpen };
  return kept ? { kind: 'kept' } : { kind: 'unchanged' };
}

/** The id of the safety copy of THIS device's version, kept just before a newer copy from another device is merged over unsent changes ("Before the update"). */
export const BEFORE_UPDATE_PREFIX = 'drive-local-';
/** How many of those safety copies are kept per case (text only, on this device only: a snapshot is never part of a case file, so it never goes to Drive or the live line). */
export const MAX_BEFORE_UPDATE = 3;

/** Versions never change once saved (the id says which copy it is), and only the newest few are kept. */
async function addSnapshot(db: CaseCaptureDB, snap: Snapshot): Promise<void> {
  const merged = mergeSnapshot(await db.snapshots.get(snap.id), snap);
  if (!merged) return;
  await db.snapshots.put(merged);
  const all = await db.snapshots.where('caseId').equals(snap.caseId).sortBy('at');
  const drop = new Set<string>();
  // The safety copies of this device's version: only the newest few (they can be many when two devices keep editing one case).
  const before = all.filter((s) => s.id.startsWith(BEFORE_UPDATE_PREFIX));
  for (const s of before.slice(0, Math.max(0, before.length - MAX_BEFORE_UPDATE))) drop.add(s.id);
  // And the general limit, which never takes a safety copy while an older version of another kind can go instead.
  const rest = all.filter((s) => !drop.has(s.id));
  if (rest.length > MAX_SNAPSHOTS) {
    const order = [...rest.filter((s) => !s.id.startsWith(BEFORE_UPDATE_PREFIX)), ...rest.filter((s) => s.id.startsWith(BEFORE_UPDATE_PREFIX))];
    for (const s of order.slice(0, rest.length - MAX_SNAPSHOTS)) drop.add(s.id);
  }
  if (drop.size) await db.snapshots.bulkDelete([...drop]);
}

/** Does this newer copy of the case put it in the trash here (it is not in the trash on this device now)? */
function trashesIt(local: CaseRecord | undefined, remote: Pick<CaseRecord, 'deletedAt' | 'trashAct'>): boolean {
  return !!local && !local.deletedAt && !!mergeTrash(local, remote).deletedAt;
}

/**
 * This device holds a deletion note for the case, yet Drive lists a live copy that was not brought back from a file after it (an older app version on
 * another device saved it again). It does not come in. The note is made newer than that copy, which makes the normal tombstone push tell Drive again
 * (once per pass, as the live copy is seen once per pass) and makes an older version delete its copy too instead of sending it up again.
 */
async function reassertDeletion(deps: RestoreDeps, note: Tombstone, liveAt: number): Promise<void> {
  const { db } = deps;
  await db.transaction('rw', [db.tombstones, db.kv], async () => {
    const cur = await db.tombstones.get(note.id);
    if (!cur) return;
    const sent = await tombstoneFrontier(db);
    await db.tombstones.update(note.id, { at: Math.max(deps.now(), liveAt + 1, cur.at + 1, sent + 1) });
  });
}

function needsThumbnail(m: BackupPhotoMeta, mine: PhotoRecord | undefined, note: Tombstone | undefined, reviving = false): boolean {
  if (!mine) return reviving || photoVsTombstone(m, note) !== 'tombstone';
  return !localImageEdited(mine) && imageChangedRemotely(mine, m);
}

async function photoTombstones(db: CaseCaptureDB, metas: readonly BackupPhotoMeta[]): Promise<Map<string, Tombstone>> {
  const rows = await db.tombstones.bulkGet(metas.map((m) => tombstoneId('photo', m.id)));
  return new Map(rows.filter((t): t is Tombstone => !!t).map((t) => [t.refId, t]));
}

/* ------------------------------ thumbnails that were missing ------------------------------ */

/** How long a case whose real thumbnail is still missing in Drive is left alone, by how many looks already failed (0 = at once). */
function repairWaitMs(tries: number): number {
  if (tries <= 0) return 0;
  if (tries === 1) return 10 * 60_000;
  if (tries === 2) return 60 * 60_000;
  return 12 * 60 * 60_000;
}

type RetryAt = Record<string, { at: number; tries: number }>;

async function rememberRetry(db: CaseCaptureDB, caseId: string): Promise<void> {
  const ids = ((await db.kv.get(KV.restoreRetry))?.value as string[] | undefined) ?? [];
  if (!ids.includes(caseId)) await db.kv.put({ key: KV.restoreRetry, value: [...ids, caseId] });
  // A case entering the list again is tried at once.
  const at = ((await db.kv.get(KV.restoreRetryAt))?.value as RetryAt | undefined) ?? {};
  if (at[caseId]) {
    const { [caseId]: _gone, ...rest } = at;
    await db.kv.put({ key: KV.restoreRetryAt, value: rest });
  }
}

const REPAIR_CASES_PER_PASS = 3;
/** The repair stops starting new work after this long; what is left waits for the next pass. */
const REPAIR_BUDGET_MS = 8000;

/** Cases restored with a stand-in thumbnail: look for the real one again (it may have been uploaded since), rarely, in parallel and within a small budget. */
async function repairThumbnails(deps: RestoreDeps): Promise<void> {
  const { db, provider } = deps;
  const ids = ((await db.kv.get(KV.restoreRetry))?.value as string[] | undefined) ?? [];
  if (ids.length === 0) return;
  const retryAt = ((await db.kv.get(KV.restoreRetryAt))?.value as RetryAt | undefined) ?? {};
  const t0 = deps.now();
  const due = ids.filter((id) => {
    const e = retryAt[id];
    return !e || t0 - e.at >= repairWaitMs(e.tries);
  });
  if (due.length === 0) return;
  deps.onRepair?.();
  const began = deps.now();
  const overBudget = () => deps.now() - began >= REPAIR_BUDGET_MS;
  const finished = new Set<string>();
  const failedNow = new Set<string>();
  try {
    for (const caseId of due.slice(0, REPAIR_CASES_PER_PASS)) {
      deps.check();
      if (overBudget()) break;
      const stands = (await db.photos.where('caseId').equals(caseId).toArray()).filter((p) => p.thumbPlaceholder);
      if (stands.length === 0) {
        finished.add(caseId);
        continue;
      }
      await provider.listPhotoFiles?.(caseId, 'thumb');
      let missing = 0;
      let skipped = 0;
      await mapLimit(stands, deps.thumbConcurrency ?? 3, async (p) => {
        deps.check();
        if (overBudget()) {
          skipped++;
          return;
        }
        // A thumbnail the provider refuses for good counts as missing; offline and the like end the pass.
        const got = await provider.getPhoto(caseId, p.id, 'thumb').catch((e: unknown) => {
          if (isPermanent(e)) return null;
          throw e;
        });
        const thumb = await wholeOrNull(got);
        if (!thumb) {
          missing++;
          return;
        }
        await db.photos
          .where('id')
          .equals(p.id)
          .modify((r: PhotoRecord) => {
            if (!r.thumbPlaceholder) return;
            r.thumb = thumb;
            if (r.pending) r.blob = thumb;
            delete r.thumbPlaceholder;
          });
      });
      if (missing > 0) failedNow.add(caseId);
      else if (skipped === 0) finished.add(caseId);
    }
  } finally {
    // What was learned is kept even when a later case ended the pass (offline, stopped).
    const now = deps.now();
    const nextAt: RetryAt = {};
    for (const id of ids) {
      if (finished.has(id)) continue;
      const e = retryAt[id];
      if (failedNow.has(id)) nextAt[id] = { at: now, tries: (e?.tries ?? 0) + 1 };
      else if (e) nextAt[id] = e;
    }
    const rest = ids.filter((id) => !finished.has(id));
    if (rest.length) await db.kv.put({ key: KV.restoreRetry, value: rest });
    else await db.kv.delete(KV.restoreRetry);
    if (Object.keys(nextAt).length) await db.kv.put({ key: KV.restoreRetryAt, value: nextAt });
    else await db.kv.delete(KV.restoreRetryAt);
  }
}
