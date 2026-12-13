import type { OutputFormat } from '@/domain/types';

/**
 * The backup "provider": where a copy of the dentist's data goes. Today that is the dentist's own Google Drive
 * (`google.ts`); the engine only knows this interface, so another place (OneDrive, a folder on disk) could be added later.
 *
 * What is stored, whatever the provider (the Google layout is documented in `google.ts`):
 *  - one "case file" per case: the case, plus the details (not the pictures) of its photos, so a new device can be restored
 *    from the list of case files alone;
 *  - the full image and a small thumbnail of every photo (and the untouched original of a photo that was edited);
 *  - one "library file": what the app learned, templates and settings;
 *  - a deletion note per case deleted for good.
 * Restoring on a new device reads it all back (`restore.ts`): the case files and thumbnails first, the full images later.
 */

/**
 * The pictures kept for one photo: `full` (the picture the app shows and exports), `thumb` (a small copy for quick restores) and
 * `orig` (the untouched picture of an edited photo, only present for photos that were edited).
 */
export type PhotoPart = 'full' | 'thumb' | 'orig';

/** One case as the provider lists it (without downloading the case file). */
export interface RemoteCaseEntry {
  caseId: string;
  /** The case's `updatedAt` when this copy was written. */
  updatedAt: number;
  /** The case was deleted for good (see `markDeleted`); its data is gone from the provider. */
  deleted: boolean;
  /** The provider's own id of the case file. */
  fileId: string;
  /** Ids of the case's photos, when the provider can say so without downloading the case file (Google Drive cannot: read the case file). */
  photoIds?: string[];
}

/**
 * What a provider needs to know to NAME and PLACE a case (it never sees more of the patient than the name the dentist typed): the
 * patient's folder, the specialty folder it lives in, and the file name of each picture. Logical only: no Drive ids.
 */
export interface CaseDisplay {
  /** The case folder's name: the patient's name, tidied ("Unnamed case a1b2c3" when there is none). Without a " (2)": the provider adds that when a sibling has the same name. */
  folderName: string;
  /** The specialty the case is in (the folder it lives in is found by this id). */
  specialtyId: string;
  /** What the specialty folder is called when it is FIRST made (the app's language at that moment). It is never renamed later. */
  specialtyName: string;
  /** Photo id -> file name without the extension ("01 Frontal smile"). */
  photoNames?: Record<string, string>;
  /** What the device holds of each picture it has the real image of: the sizes of the full image and the thumbnail, and its stamp (used to tell the real copy of a picture from an older one, and to stamp pictures sent by an older app version). */
  photoFacts?: Record<string, { full: number; thumb: number; stamp: number }>;
  /** The specialty is not known to this device yet (a custom one that has not been restored), so its name is a stand-in: the folder is not named from it for good. */
  provisional?: boolean;
  /** When the case last changed (the device's copy, or the case file read from Drive): the newer of two copies names the case. */
  updatedAt?: number;
}

/** The readable name of one picture's full-size file. */
export interface PhotoDisplay {
  /** The readable file name, without the extension. */
  name?: string;
  /** When this picture last changed (its stamp): written on the file, so of two copies of one picture the later one is the real one. */
  stamp?: number;
}

export interface PutCaseResult {
  /** The provider's id of this case's folder. */
  folderId: string;
  fileId: string;
  /** A folder of this case was found gone or in the bin while writing and was made again: what the device believes is stored for the case cannot be trusted, so it must not be marked as backed up. */
  recreated?: boolean;
  /** Pictures the device believed were in the provider (`hint.expectPhotos`) whose files are not there (deleted by hand): they must be sent again. */
  missing?: string[];
}

export interface PutPhotoResult {
  fileId: string;
}

export interface BackupProvider {
  /**
   * Finds (or creates) the backup folder and checks it is still there. `created` is true when it was not (first time, or the
   * dentist deleted it): then nothing on the device can be assumed to be backed up any more.
   */
  ensureRoot(): Promise<{ id: string; created: boolean; /** The folder layout version written on the root ('2' = readable folders); null for an older Drive. */ layout: string | null }>;
  /** Every case the provider holds, a page at a time. Several copies of one case (a rare duplicate) are reduced to the newest. */
  listCases(): AsyncIterable<RemoteCaseEntry>;
  /**
   * Finds or makes the case's folders (the specialty folder and the patient's folder), renames the patient's folder when the
   * patient was renamed and moves it when the specialty changed. Called BEFORE a case's pictures are sent, so the folder exists
   * once whatever the pictures' concurrency. Safe to repeat (cheap when nothing changed). `hint.folderId` is the folder id this
   * device remembers for the case (it is verified, and found again when it no longer exists).
   */
  prepareCase(caseId: string, display: CaseDisplay, hint?: { folderId?: string | null; /** Some of this case's pictures are believed to be in the provider. */ hadPictures?: boolean }): Promise<{ folderId: string; /** The case's folder (or its pictures' folder) was missing and had to be made again: nothing this device believes is stored there can be trusted. */ recreated: boolean }>;
  /**
   * Writes (or replaces) a case file. Safe to repeat: it never makes a second copy. With `display` the folders are prepared first
   * (see `prepareCase`) and the pictures' names are brought in line with it.
   */
  putCase(caseId: string, caseJson: string, meta: { updatedAt: number }, hint?: { folderId?: string | null; /** Pictures the device believes were stored by an EARLIER pass (never one sent in this pass), with the file id it remembers. */ expectPhotos?: readonly { id: string; fileId: string | null }[] }, display?: CaseDisplay): Promise<PutCaseResult>;
  /**
   * Optional: of these cases (which the device believes are backed up but which the last listing did not show), which ones are really
   * gone: `gone` is certain (the remembered file is missing or in the bin), `unsure` is not (nothing remembered to check, and a lagging
   * search may not show a file yet).
   */
  confirmCaseFiles?(caseIds: string[]): Promise<{ gone: string[]; unsure: string[] }>;
  /**
   * Optional: is the "App data" folder (library, deletion notes) this device remembers really gone? True only when a READ of the folder it
   * remembers says it is missing or in the bin and no other App data folder is found. False when it cannot be known: nothing remembered,
   * or a search that came back empty (a search is late right after a folder was made, and it is never proof).
   */
  appDataGone?(): Promise<boolean>;
  /**
   * Optional: forget every remembered "this folder / these pictures are still there" answer (a provider may trust them for a few minutes to save requests). Called at the
   * start of a pass the dentist asked for, of a tidy-up pass, of the first pass of a session, and after a problem.
   */
  resetChecks?(): void;
  /** Optional: has something other than the backup (an export) made a NEW backup folder that the backup has not been told about yet? Then the next pass must ask for the folder, whatever it trusts. */
  rootMadeQuietly?(): Promise<boolean>;
  /** Optional: the backup has dealt with `ensureRoot` reporting a new folder (everything was reset): the provider stops reporting it. */
  ackNewRoot?(): Promise<void>;
  /** The parsed case file, or null when the provider has none. */
  getCase(caseId: string): Promise<unknown | null>;
  /**
   * Optional, for the targeted look: the case file read by the id the provider remembers from the last listing, in ONE request and without any search. Null when no id is
   * remembered or the remembered file is gone (the caller then does the full look, which lists everything). Never a guess: it reads what the remembered id holds.
   */
  getCaseKnown?(caseId: string): Promise<unknown | null>;
  /**
   * Writes (or replaces) one photo image. Safe to repeat. `hint.fileId` is the id this device remembers (verified like `hint.folderId`).
   * `display` names the full-size file readably; thumbnails and originals keep machine names.
   */
  putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, mime: string, hint?: { fileId?: string | null }, display?: PhotoDisplay): Promise<PutPhotoResult>;
  /** The image, or null when the provider has none. */
  getPhoto(caseId: string, photoId: string, part: PhotoPart): Promise<Blob | null>;
  /**
   * Optional speed-up for a restore: finds the provider's ids of ALL of a case's images of one kind in one request (and remembers
   * them, so the `getPhoto` calls that follow need no search each). Returns photo id -> provider file id. A provider that cannot
   * do this leaves it out: restoring still works, with one lookup per image.
   */
  listPhotoFiles?(caseId: string, part: PhotoPart): Promise<Map<string, string>>;
  /** Deletes the images of a photo (all of them, or only the listed `parts`). Nothing to delete is fine. */
  deletePhoto(caseId: string, photoId: string, parts?: PhotoPart[]): Promise<void>;
  /** A case was deleted for good at `at`: flags it so other devices honour it, and removes the patient data from its case file. */
  markDeleted(caseId: string, at: number, opts?: { /** The dentist also chose to move the patient's folder to the bin (the provider keeps it for a while). */ trashFolder?: boolean }): Promise<void>;
  putLibrary(json: string): Promise<void>;
  getLibrary(): Promise<unknown | null>;
  /**
   * Optional, for CHANGE NOTES (features/syncnotes): write one catch-up SEGMENT, the notes numbered `first`..`last` of device `d`, as a small file of its own. Segments are never rewritten: a
   * second write of the same segment makes the same file (a repeat is harmless). Kept apart from the case files, in a folder of its own.
   */
  putNoteSegment?(seg: { d: string; first: number; last: number }, json: string): Promise<void>;
  /** Optional, change notes: the segments in the provider (one request for all of them), without their content. */
  listNoteSegments?(): Promise<Array<{ d: string; first: number; last: number; fileId: string; at: number }>>;
  /** Optional, change notes: the content of one segment (null when it is gone). */
  getNoteSegment?(fileId: string): Promise<unknown | null>;
  /** Optional, change notes: remove segments (the device that wrote them removes the old ones). Nothing to remove is fine. */
  deleteNoteSegments?(fileIds: readonly string[]): Promise<void>;
  /**
   * Optional: tidies a Drive made by an older app version into the readable folder layout, a few cases per call (see `layout.ts`).
   * Idempotent and resumable: a call that is cut short leaves a state the next call finishes. A provider without it has nothing to tidy.
   */
  tidy?(deps: TidyDeps): Promise<TidyResult>;
}

/** What the tidy-up needs from the device. */
export interface TidyDeps {
  /** How the device names this case (patient, specialty, pictures), or null when the case is not on this device. */
  local(caseId: string): Promise<CaseDisplay | null>;
  /** The same, worked out from a case file read from the backup (null when it cannot be read). */
  fromBackup(raw: unknown): CaseDisplay | null;
  /** At most this many cases are tidied in this call. */
  limit: number;
  /** The library (the dentist's own specialties) has been brought in from the provider at least once: a case whose specialty is still unknown after that is filed under "Other". */
  libraryRestored?: boolean;
  /** Throws `Cancelled` when the work was stopped. */
  check(): void;
  /** Called as cases are done: `done` of `total` cases. */
  onProgress(p: { done: number; total: number }): void;
}

export interface TidyResult {
  /** Cases the Drive holds. */
  total: number;
  /** Cases already in their final place. */
  done: number;
  /** Everything is tidy (the root is marked as such). */
  finished: boolean;
  /** Cases tidied by this call. */
  handled: number;
  /** Cases that have a live (not deleted) case file in the provider, when the look listed them. The device compares them with what it believes is backed up. */
  liveCaseIds?: string[];
}

/* ------------------------------ saving exported files ------------------------------ */

/** One exported file (a PowerPoint, a PDF or the web page) to put in the dentist's Drive. */
export interface SaveExportRequest {
  caseId: string;
  /** Which export it is (written on the file so it can be found again): `pptx`, `pdf` or `html`. */
  format: string;
  /** Where the case lives (its folder is the patient's folder: a rename of the patient renames the same folder and its exported files). */
  display: CaseDisplay;
  /** The name of the file in Drive: "<Patient name>.<ext>". */
  fileName: string;
  blob: Blob;
  mime: string;
  /** The id this device remembers for the same export from last time (verified; found again by its tags when it is gone). */
  replaceFileId?: string | null;
  /** Make a NEW file next to the old one instead of replacing it (the dentist chose "Keep both"). */
  keepBoth?: boolean;
  /** `sent` of `total` bytes. Called as the upload goes on. */
  onProgress?: (sent: number, total: number) => void;
  /** Stops the upload (rejects with `Cancelled`). */
  signal?: AbortSignal;
}

export interface SaveExportResult {
  fileId: string;
  /** The patient's folder in Drive (the same folder that holds the case's backup and pictures). */
  folderId: string;
  /** Opens the patient's folder in Google Drive. */
  folderLink: string;
  /** Opens the file in Google Drive (a preview for a web page: Drive does not run it as a live page). */
  webViewLink: string | null;
  /** The "CaseCapture" folder holding every specialty's folder, when known. */
  rootFolderId: string | null;
  /** Names from the top: ["CaseCapture", "Orthodontics", "Ahmed Mohamed Ali"]. */
  folderPath: string[];
}

/** Saving what the dentist exported: into the patient's folder (the one the backup uses) inside "CaseCapture" > the specialty. */
export interface ExportProvider {
  /**
   * Puts one exported file in the patient's folder (found again later, renamed when the patient was).
   * Saving the same format again for the same case replaces the file (a new version in Drive) unless `keepBoth` is set.
   */
  saveExport(req: SaveExportRequest): Promise<SaveExportResult>;
  /** The link to the case's folder in Drive, or null when there is none (never saved, or the dentist deleted it). Creates nothing. */
  getExportFolderLink(caseId: string): Promise<string | null>;
  /** The case's folder (found by its tag, so it works for a case restored from Drive too), or null when there is none. Creates nothing. */
  getCaseFolder(caseId: string): Promise<{ id: string; link: string } | null>;
  /** The files exported for this case that are in Drive (the main files and the "keep both" copies), newest first. Empty when there are none. */
  listExports(caseId: string): Promise<DriveExportFile[]>;
  /** The content of one exported file (only a file made by an export of this app; anything else is `NotFound`). */
  downloadExport(fileId: string): Promise<Blob>;
}

/** One exported file as it is in the dentist's Drive. */
export interface DriveExportFile {
  fileId: string;
  name: string;
  format: OutputFormat;
  /** A "keep both" copy next to the main file (an older copy). */
  copy: boolean;
  /** When Drive says it last changed (ms). */
  modifiedAt: number;
  /** Bytes, when Drive says. */
  size: number | null;
  /** Opens the file in Google Drive. */
  webViewLink: string | null;
}

/* ------------------------------ typed errors ------------------------------ */

/** Base class: anything a provider can fail with. */
export class DriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The sign-in is no longer valid (expired, revoked, or the permission was withdrawn): the dentist must connect again. */
export class AuthExpired extends DriveError {}
/** The dentist's Drive has no space left. Retrying does not help until they free space. */
export class QuotaExceeded extends DriveError {}
/** The thing asked for does not exist (any more). */
export class NotFound extends DriveError {}
/**
 * The dentist's "CaseCapture" folder is gone (deleted or in the bin) while the app runs. The folder code never makes a new one silently
 * (that would hide that everything that was in it is gone): the backup engine asks `ensureRoot` again, which reports `created: true`,
 * and starts over with everything.
 */
export class RootGone extends DriveError {}
/** The internet (or Google) could not be reached. `where` says what was being asked: Google Drive, or our own server (the sign-in renewal goes through it). */
export class Offline extends DriveError {
  constructor(
    message: string,
    readonly where: 'drive' | 'server' = 'drive',
  ) {
    super(message);
  }
}
/**
 * A request was given up on because it was not answered in time (see `lib/timeLimit.ts`). It is an offline-like failure (everything that handles
 * `Offline` handles this too), with its own word: `where` says whether it was Google Drive or our own server that did not answer.
 */
export class TimedOut extends Offline {
  readonly reason = 'timeout' as const;
  constructor(message: string, where: 'drive' | 'server' = 'drive') {
    super(message, where);
  }
}
/** A picture's bytes cannot be read on this device (Chrome's reader for its stored files is stuck). Nothing is wrong with the internet or Google; the pictures open again after a restart. */
export class PicturesUnreadable extends DriveError {}
/** Google asked us to slow down. `retryAfterMs` is its hint, when it gave one. */
export class RateLimited extends DriveError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}
/** Google had a problem of its own (5xx), or answered something we do not understand. Worth retrying later. */
export class ServerError extends DriveError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
/** The work was cancelled (sign-out, disconnect). Never shown to the dentist. */
export class Cancelled extends DriveError {}
