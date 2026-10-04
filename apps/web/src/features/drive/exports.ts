import { create } from 'zustand';
import type { CaseRecord, OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { trackFeature } from '@/features/sync/caseEvents';
import { db, type CaseCaptureDB } from '@/storage/db';
import { dropKept, keepExports, KEPT_MAX_AGE_MS, loadKept } from '@/features/export/kept';
import { KV, exportKey } from './bookkeeping';
import { caseDisplayOf } from './caseNames';
import { caseFolderBase, exportFileName, extensionOf } from './names';
import { AuthExpired, Cancelled, NotFound, Offline, QuotaExceeded, RateLimited, type DriveExportFile, type ExportProvider } from './provider';

/**
 * Saving exported files (PowerPoint, PDF, web page) to the dentist's own Google Drive: into the patient's folder
 * (CaseCapture > Orthodontics > Ahmed Mohamed Ali), the same folder that holds the case's backup. Nothing here charges anything: it
 * runs AFTER a file was made, and saving again never counts as an export.
 *
 * What this device remembers about a case's files in Drive lives in the per-user `kv` table under `drive.export.<caseId>` (a
 * device-only key: never in a backup or the Drive library). It holds the patient folder's link and, per format, the id of the
 * file in Drive, so saving again REPLACES that file (a new version) instead of piling up copies. Losing it costs only a search.
 */

export interface ExportSource {
  provider: ExportProvider;
  db: CaseCaptureDB;
  isOnline: () => boolean;
  /** Renews the sign-in (once) when Google refuses it. */
  refreshAuth?: () => Promise<unknown>;
}

let source: ExportSource | null = null;
/** The lifecycle registers the provider while Drive is connected, and removes it on disconnect. */
export function setExportSource(next: ExportSource | null): void {
  source = next;
  looked.clear();
}
export const hasExportSource = (): boolean => source !== null;
/** Connected and online right now: an automatic save can start. */
export const exportsReadyNow = (): boolean => source !== null && source.isOnline();

/* ------------------------------ what is remembered ------------------------------ */

export interface SavedExportFile {
  fileId: string;
  /** The name it had when saved. */
  name: string;
  savedAt: number;
  /** Opens the file in Google Drive. */
  link: string | null;
}
export interface ExportRecord {
  folderId: string;
  /** Opens the patient's folder in Google Drive. */
  folderLink: string;
  /** Where the patient's folder is, from the top: ["CaseCapture", "Orthodontics", "Ahmed Mohamed Ali"] (as it was when last saved). */
  folderPath?: string[];
  files: Partial<Record<OutputFormat, SavedExportFile>>;
}

export const folderUrl = (id: string): string => `https://drive.google.com/drive/folders/${id}`;

interface RecordsState {
  records: Record<string, ExportRecord | null>;
  /** The dentist's "CaseCapture" folder's link. */
  rootLink: string | null;
}
export const useExportRecords = create<RecordsState>(() => ({ records: {}, rootLink: null }));

const isRecord = (v: unknown): v is ExportRecord => !!v && typeof v === 'object' && typeof (v as ExportRecord).folderId === 'string' && typeof (v as ExportRecord).folderLink === 'string';

/** Reads what is remembered for a case into the store (so screens can show it). Never throws. */
export async function loadExportRecord(caseId: string): Promise<ExportRecord | null> {
  let rec: ExportRecord | null = null;
  try {
    const row = await (source?.db ?? db).kv.get(exportKey(caseId));
    rec = isRecord(row?.value) ? row!.value : null;
  } catch {
    rec = null;
  }
  useExportRecords.setState((s) => ({ records: { ...s.records, [caseId]: rec } }));
  return rec;
}

/** Reads the link of the exports folder into the store. Never throws. */
export async function loadExportsRootLink(): Promise<string | null> {
  let link: string | null;
  try {
    const row = await (source?.db ?? db).kv.get(KV.exportsRoot);
    const v = row?.value as { link?: unknown } | undefined;
    link = typeof v?.link === 'string' ? v.link : null;
  } catch {
    link = null;
  }
  useExportRecords.setState({ rootLink: link });
  return link;
}

/* ------------------------------ names ------------------------------ */

/**
 * The patient's folder name, and the base name of the exported files: the patient's name, tidied ("Ahmed Mohamed Ali"); "Unnamed case
 * a1b2c3" when the case has no patient name yet. The name is the dentist's own text, in the dentist's own Drive: it is never sent to
 * our server.
 */
export const patientFolderName = (c: Pick<CaseRecord, 'id' | 'patient'>): string => caseFolderBase(c);

const two = (n: number) => String(n).padStart(2, '0');
/** "Ali_CaseCapture.pptx" -> "Ali_CaseCapture (2026-10-02 14-30).pptx" (the "keep both" copy). */
export function keepBothName(fileName: string, at: Date): string {
  const dot = fileName.lastIndexOf('.');
  const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}-${two(at.getMinutes())}`;
  return dot > 0 ? `${fileName.slice(0, dot)} (${stamp})${fileName.slice(dot)}` : `${fileName} (${stamp})`;
}

/* ------------------------------ saving ------------------------------ */

export type DriveSaveFailure = 'not_connected' | 'offline' | 'auth' | 'full' | 'busy' | 'cancelled' | 'failed';

export class DriveSaveError extends Error {
  constructor(
    readonly reason: DriveSaveFailure,
    /** The file that could not be saved (the files before it were saved). */
    readonly format: OutputFormat | null = null,
  ) {
    super(`Could not save to Google Drive (${reason}).`);
    this.name = 'DriveSaveError';
  }
}

function failureOf(e: unknown): DriveSaveFailure {
  if (e instanceof Offline) return 'offline';
  if (e instanceof AuthExpired) return 'auth';
  if (e instanceof QuotaExceeded) return 'full';
  if (e instanceof RateLimited) return 'busy';
  if (e instanceof Cancelled) return 'cancelled';
  return 'failed';
}

export interface DriveSaveProgress {
  /** 1-based number of the file being uploaded, of `total` files. */
  index: number;
  total: number;
  format: OutputFormat;
  sent: number;
  size: number;
}

export interface SaveExportsOptions {
  /** Formats to save as a NEW file next to the old one (the default is to replace the old file). */
  keepBoth?: readonly OutputFormat[];
  signal?: AbortSignal;
  onProgress?: (p: DriveSaveProgress) => void;
  /** One file is in Drive. */
  onFileSaved?: (format: OutputFormat, saved: SavedExportFile) => void;
}

export interface SaveExportsResult {
  saved: OutputFormat[];
  folderLink: string;
  /** Where the patient's folder is, from the top: ["CaseCapture", "Orthodontics", "Ahmed Mohamed Ali"]. */
  folderPath: string[];
}

async function writeRecord(database: CaseCaptureDB, caseId: string, rec: ExportRecord): Promise<void> {
  await database.kv.put({ key: exportKey(caseId), value: rec });
  useExportRecords.setState((s) => ({ records: { ...s.records, [caseId]: rec } }));
}

/**
 * Puts the generated files in the patient's Drive folder, one after the other. Each saved file is remembered at once, so when
 * one fails (offline, Drive full) the ones before it stay saved and a retry only does the rest. A sign-in Google refuses is
 * renewed once and the file tried again. Throws `DriveSaveError`.
 */
export async function saveExportsToDrive(c: CaseRecord, files: readonly GeneratedFile[], opts: SaveExportsOptions = {}): Promise<SaveExportsResult> {
  const src = source;
  if (!src) throw new DriveSaveError('not_connected');
  if (!src.isOnline()) throw new DriveSaveError('offline');
  if (files.length === 0) throw new DriveSaveError('failed');

  let rec: ExportRecord | null = await loadExportRecord(c.id);
  // The same names the backup uses, so a patient renamed since the last time renames the folder and the files on whichever comes first.
  const display = caseDisplayOf(c, []);
  const baseName = display.folderName;
  /** The file's name in Drive: "<Patient name>.<ext>". */
  const driveName = (f: GeneratedFile) => exportFileName(baseName, extensionOf(f.name, f.format));
  const saved: OutputFormat[] = [];
  let folderLink = rec?.folderLink ?? '';
  let folderPath = rec?.folderPath ?? [];
  const withAuthRetry = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      if (!(e instanceof AuthExpired) || !src.refreshAuth) throw e;
      await src.refreshAuth();
      return work();
    }
  };

  try {
    for (const [i, f] of files.entries()) {
      if (opts.signal?.aborted) throw new Cancelled('Cancelled.');
      const keepBoth = opts.keepBoth?.includes(f.format) === true;
      const previous = rec?.files[f.format];
      const result = await withAuthRetry(() =>
        src.provider.saveExport({
          caseId: c.id,
          format: f.format,
          display,
          fileName: keepBoth ? keepBothName(driveName(f), new Date()) : driveName(f),
          blob: f.data,
          mime: f.mime,
          replaceFileId: keepBoth ? null : (previous?.fileId ?? null),
          keepBoth,
          signal: opts.signal,
          onProgress: (sent, size) => opts.onProgress?.({ index: i + 1, total: files.length, format: f.format, sent, size }),
        }),
      );
      const now = Date.now();
      const entry: SavedExportFile = { fileId: result.fileId, name: driveName(f), savedAt: now, link: result.webViewLink };
      // A "keep both" copy is a new file, but the file replaced next time stays the first one.
      const kept = keepBoth && previous ? { ...previous, savedAt: now } : entry;
      folderLink = result.folderLink;
      folderPath = result.folderPath;
      rec = { folderId: result.folderId, folderLink: result.folderLink, folderPath: result.folderPath, files: { ...(rec?.files ?? {}), [f.format]: kept } };
      await writeRecord(src.db, c.id, rec);
      if (result.rootFolderId) {
        const root = { id: result.rootFolderId, link: folderUrl(result.rootFolderId) };
        await src.db.kv.put({ key: KV.exportsRoot, value: root });
        useExportRecords.setState({ rootLink: root.link });
      }
      saved.push(f.format);
      opts.onFileSaved?.(f.format, kept);
    }
  } catch (e) {
    if (e instanceof DriveSaveError) throw e;
    const failed = files[saved.length]?.format ?? null;
    // Whatever was saved before the problem counts as a save action.
    if (saved.length > 0) void trackFeature('drive_export_save', c.specialty);
    throw new DriveSaveError(failureOf(e), failed);
  }
  // One anonymous usage event per save action: the feature word and the specialty, never a name.
  void trackFeature('drive_export_save', c.specialty);
  return { saved, folderLink, folderPath };
}

/* ------------------------------ the files in Drive (any device) ------------------------------ */

/** Cases whose folder was already looked for in this session (a case with no folder is not searched again on every screen). */
const looked = new Set<string>();

/**
 * A case restored from Drive on this device has no folder remembered. Looks it up by its tag in Drive (creates nothing) and remembers it: the
 * case's `driveFolderId` (a `drive*`-only change, so the case is NOT marked as waiting for backup) and the same note an export leaves, so every
 * screen that opens "the Drive folder" works. Does nothing when Drive is not connected or offline, when the folder is already known, or after a
 * look that found nothing (until the next session). Never throws.
 */
export async function ensureCaseFolder(c: Pick<CaseRecord, 'id' | 'driveFolderId'>): Promise<void> {
  const src = source;
  if (!src || !src.isOnline() || looked.has(c.id)) return;
  looked.add(c.id);
  try {
    if (isRecord((await src.db.kv.get(exportKey(c.id)))?.value)) return;
    const row = await src.db.cases.get(c.id);
    let id = row?.driveFolderId ?? c.driveFolderId ?? null;
    if (!id) {
      const found = await src.provider.getCaseFolder(c.id);
      if (!found) return;
      id = found.id;
      // Only the Drive bookkeeping field changes: the engine's own check treats it as "not a change to the case".
      await src.db.cases.update(c.id, { driveFolderId: found.id });
    }
    await writeRecord(src.db, c.id, { folderId: id, folderLink: folderUrl(id), files: {} });
  } catch {
    // The folder shows up on a later screen; nothing is lost.
    looked.delete(c.id);
  }
}

export type DriveFilesFailure = 'not_connected' | 'offline' | 'auth' | 'busy' | 'missing' | 'failed';

export class DriveFilesError extends Error {
  constructor(readonly reason: DriveFilesFailure) {
    super(`Could not read Google Drive (${reason}).`);
    this.name = 'DriveFilesError';
  }
}

function filesFailureOf(e: unknown): DriveFilesFailure {
  if (e instanceof Offline) return 'offline';
  if (e instanceof AuthExpired) return 'auth';
  if (e instanceof RateLimited) return 'busy';
  if (e instanceof NotFound) return 'missing';
  return 'failed';
}

async function withDrive<T>(work: (src: ExportSource) => Promise<T>): Promise<T> {
  const src = source;
  if (!src) throw new DriveFilesError('not_connected');
  if (!src.isOnline()) throw new DriveFilesError('offline');
  try {
    try {
      return await work(src);
    } catch (e) {
      if (!(e instanceof AuthExpired) || !src.refreshAuth) throw e;
      await src.refreshAuth();
      return await work(src);
    }
  } catch (e) {
    throw new DriveFilesError(filesFailureOf(e));
  }
}

/** The files exported for a case that are in Google Drive, newest first. Throws `DriveFilesError`. */
export function listDriveExports(caseId: string): Promise<DriveExportFile[]> {
  return withDrive((src) => src.provider.listExports(caseId));
}

/** The content of one exported file in Google Drive. Throws `DriveFilesError`. */
export function downloadDriveExport(fileId: string): Promise<Blob> {
  return withDrive((src) => src.provider.downloadExport(fileId));
}

/* ------------------------------ keeping files while Google connects ------------------------------ */

// The files wait on this device while the dentist is at Google. The keeping itself lives in `features/export/kept.ts` (one place
// for every "files of the last export" case); these three functions are the Google round trip's view of it.

/** The files wait this long for the dentist to come back from Google. */
export const STASH_MAX_AGE_MS = KEPT_MAX_AGE_MS;

/** Keeps the generated files on this device for a moment (the page is replaced while the dentist is at Google). Resolves to false when they could not be kept. */
export async function stashExports(caseId: string, files: readonly GeneratedFile[]): Promise<boolean> {
  return (await keepExports(caseId, files, { fingerprint: '', via: 'drive' })).persisted;
}

export async function discardStash(caseId: string): Promise<void> {
  await dropKept(caseId);
}

/** The files kept for the Google round trip of this case (and forgets them), or null. Anything older than a day anywhere is thrown away. */
export async function takeStashedExports(caseId: string, now = Date.now()): Promise<GeneratedFile[] | null> {
  const kept = await loadKept(caseId, now);
  if (!kept || kept.via !== 'drive') return null;
  await dropKept(caseId);
  return kept.files;
}
