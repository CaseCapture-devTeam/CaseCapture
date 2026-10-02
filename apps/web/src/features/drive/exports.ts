import { create } from 'zustand';
import type { CaseRecord, OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { trackFeature } from '@/features/sync/caseEvents';
import { db, type CaseCaptureDB } from '@/storage/db';
import { KV, STASH_PREFIX, exportKey } from './bookkeeping';
import { AuthExpired, Cancelled, Offline, QuotaExceeded, RateLimited, type ExportProvider } from './provider';

/**
 * Saving exported files (PowerPoint, PDF, web page) to the dentist's own Google Drive. Nothing here charges anything: it runs
 * AFTER a file was made, and saving again never counts as an export.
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
  files: Partial<Record<OutputFormat, SavedExportFile>>;
}

export const folderUrl = (id: string): string => `https://drive.google.com/drive/folders/${id}`;

interface RecordsState {
  records: Record<string, ExportRecord | null>;
  /** The "CaseCapture exports" folder's link, once a file was saved. */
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

/** Characters Drive folder names are better without, and control characters: each becomes a space. */
const UNSAFE = '\\/:*?"<>|';
const tidy = (s: string, max: number) =>
  [...s]
    .map((ch) => (ch.charCodeAt(0) < 32 || UNSAFE.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();

/**
 * The patient's folder name: "Ali Hassan - 1234" (name, then the file number when there is one); "Case a1b2c3" when the case has
 * no patient name yet. The name is the dentist's own text, in the dentist's own Drive: it is never sent to our server.
 */
export function patientFolderName(c: Pick<CaseRecord, 'id' | 'patient'>): string {
  const name = tidy(c.patient.name ?? '', 80);
  if (!name) return `Case ${c.id.slice(0, 6)}`;
  const fileNo = tidy(c.patient.fileNo ?? '', 30);
  return fileNo ? `${name} - ${fileNo}` : name;
}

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
  const folderName = patientFolderName(c);
  const saved: OutputFormat[] = [];
  let folderLink = rec?.folderLink ?? '';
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
          patientFolderName: folderName,
          fileName: keepBoth ? keepBothName(f.name, new Date()) : f.name,
          blob: f.data,
          mime: f.mime,
          replaceFileId: keepBoth ? null : (previous?.fileId ?? null),
          keepBoth,
          signal: opts.signal,
          onProgress: (sent, size) => opts.onProgress?.({ index: i + 1, total: files.length, format: f.format, sent, size }),
        }),
      );
      const now = Date.now();
      const entry: SavedExportFile = { fileId: result.fileId, name: f.name, savedAt: now, link: result.webViewLink };
      // A "keep both" copy is a new file, but the file replaced next time stays the first one.
      const kept = keepBoth && previous ? { ...previous, savedAt: now } : entry;
      folderLink = result.folderLink;
      rec = { folderId: result.folderId, folderLink: result.folderLink, files: { ...(rec?.files ?? {}), [f.format]: kept } };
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
  return { saved, folderLink };
}

/* ------------------------------ keeping files while Google connects ------------------------------ */

/** The files wait this long for the dentist to come back from Google. */
export const STASH_MAX_AGE_MS = 24 * 3_600_000;

interface Stash {
  at: number;
  files: GeneratedFile[];
}

/** Keeps the generated files on this device for a moment (the page is replaced while the dentist is at Google). Resolves to false when they could not be kept. */
export async function stashExports(caseId: string, files: readonly GeneratedFile[]): Promise<boolean> {
  try {
    await db.kv.put({ key: STASH_PREFIX + caseId, value: { at: Date.now(), files: [...files] } satisfies Stash });
    return true;
  } catch {
    return false;
  }
}

export async function discardStash(caseId: string): Promise<void> {
  try {
    await db.kv.delete(STASH_PREFIX + caseId);
  } catch {
    /* nothing to discard */
  }
}

/** The files kept for this case (and forgets them), or null. Anything older than a day anywhere is thrown away. */
export async function takeStashedExports(caseId: string, now = Date.now()): Promise<GeneratedFile[] | null> {
  try {
    for (const row of await db.kv.where('key').startsWith(STASH_PREFIX).toArray()) {
      if (now - ((row.value as Stash | undefined)?.at ?? 0) > STASH_MAX_AGE_MS) await db.kv.delete(row.key);
    }
    const row = await db.kv.get(STASH_PREFIX + caseId);
    if (!row) return null;
    await db.kv.delete(row.key);
    const stash = row.value as Stash;
    return Array.isArray(stash.files) && stash.files.length > 0 ? stash.files : null;
  } catch {
    return null;
  }
}
