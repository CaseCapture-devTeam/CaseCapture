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

export interface PutCaseResult {
  /** The provider's id of this case's folder. */
  folderId: string;
  fileId: string;
}

export interface PutPhotoResult {
  fileId: string;
}

export interface BackupProvider {
  /**
   * Finds (or creates) the backup folder and checks it is still there. `created` is true when it was not (first time, or the
   * dentist deleted it): then nothing on the device can be assumed to be backed up any more.
   */
  ensureRoot(): Promise<{ id: string; created: boolean }>;
  /** Every case the provider holds, a page at a time. Several copies of one case (a rare duplicate) are reduced to the newest. */
  listCases(): AsyncIterable<RemoteCaseEntry>;
  /**
   * Writes (or replaces) a case file. Safe to repeat: it never makes a second copy. `hint.folderId` is the folder id this
   * device remembers for the case (it is verified, and found again when it no longer exists).
   */
  putCase(caseId: string, caseJson: string, meta: { updatedAt: number }, hint?: { folderId?: string | null }): Promise<PutCaseResult>;
  /** The parsed case file, or null when the provider has none. */
  getCase(caseId: string): Promise<unknown | null>;
  /** Writes (or replaces) one photo image. Safe to repeat. `hint.fileId` is the id this device remembers (verified like `hint.folderId`). */
  putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, mime: string, hint?: { fileId?: string | null }): Promise<PutPhotoResult>;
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
  markDeleted(caseId: string, at: number): Promise<void>;
  putLibrary(json: string): Promise<void>;
  getLibrary(): Promise<unknown | null>;
}

/* ------------------------------ saving exported files ------------------------------ */

/** One exported file (a PowerPoint, a PDF or the web page) to put in the dentist's Drive. */
export interface SaveExportRequest {
  caseId: string;
  /** Which export it is (written on the file so it can be found again): `pptx`, `pdf` or `html`. */
  format: string;
  /** The name of the patient's folder (already tidied): a rename of the patient renames the same folder. */
  patientFolderName: string;
  /** The name of the file, as it is downloaded. */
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
  /** The patient's folder in Drive. */
  folderId: string;
  /** Opens the patient's folder in Google Drive. */
  folderLink: string;
  /** Opens the file in Google Drive (a preview for a web page: Drive does not run it as a live page). */
  webViewLink: string | null;
  /** The "CaseCapture exports" folder holding every patient's folder, when known. */
  rootFolderId: string | null;
}

/** Saving what the dentist exported (not the backup): a folder per patient inside "CaseCapture exports". */
export interface ExportProvider {
  /**
   * Puts one exported file in the patient's folder (created the first time, found again later, renamed when the patient was).
   * Saving the same format again for the same case replaces the file (a new version in Drive) unless `keepBoth` is set.
   */
  saveExport(req: SaveExportRequest): Promise<SaveExportResult>;
  /** The link to the case's folder in Drive, or null when there is none (never saved, or the dentist deleted it). Creates nothing. */
  getExportFolderLink(caseId: string): Promise<string | null>;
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
/** The internet (or Google) could not be reached. */
export class Offline extends DriveError {}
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
