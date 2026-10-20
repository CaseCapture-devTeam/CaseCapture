import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import { Cancelled, NotFound, type BackupProvider, type DriveExportFile, type CaseDisplay, type ExportProvider, type PhotoDisplay, type PhotoPart, type RemoteCaseEntry, type SaveExportRequest, type SaveExportResult, type TidyDeps, type TidyResult } from './provider';
import { caseBackupFile, libraryBackupFile } from './serialize';
import type { LibraryData } from '@/storage/backup';

/**
 * Test support: an in-memory "Google Drive" for the restore tests. It stores what the upload engine would write (the case file as
 * JSON, a thumbnail and a full image per photo), lists it like Drive does (times only), can be told to fail, and records every call.
 * The test database cannot keep real Blobs, so a picture is a small object with the two fields the code reads.
 */

export const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;

export const makePhoto = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`,
  caseId,
  name: `p${n}.jpg`,
  category: 'extraoral',
  order: n,
  cover: false,
  w: 4,
  h: 3,
  blob: pic(100 + n),
  thumb: pic(10 + n),
  mime: 'image/jpeg',
  createdAt: 1000 + n,
  updatedAt: 1000 + n,
  hash: `${n}`.repeat(16),
  ...over,
});

export const makeCase = (id: string, updatedAt = 5000, over: Partial<CaseRecord> = {}): CaseRecord => ({
  ...blankCase(getSpecialty('endo')),
  id,
  updatedAt,
  createdAt: 1,
  charge: null,
  ...over,
});

/** What the fake keeps of an exported file: its content, how often it was replaced (revisions) and whether it is a "keep both" copy. */
export interface FakeExportFile {
  id: string;
  name: string;
  blob: Blob;
  mime: string;
  format: string;
  revisions: number;
  copy: boolean;
  /** When it was last written (ms). */
  modifiedAt?: number;
}
export interface FakeExportFolder {
  id: string;
  caseId: string;
  name: string;
  files: FakeExportFile[];
}

export class FakeDrive implements BackupProvider, ExportProvider {
  calls: string[] = [];
  cases = new Map<string, { json: string; updatedAt: number; deleted: boolean }>();
  thumbs = new Map<string, Blob>();
  fulls = new Map<string, Blob>();
  origs = new Map<string, Blob>();
  library: string | null = null;
  /** The patient's folders: one per case (`saveExport`). */
  exportFolders = new Map<string, FakeExportFolder>();
  /** What the engine last told this provider about each case (`prepareCase` / `putCase`) and each full-size photo (`putPhoto`). */
  displays = new Map<string, CaseDisplay>();
  photoDisplays = new Map<string, PhotoDisplay>();
  /** The layout version the root reports. */
  layout: string | null = '2';
  /** A property, so a test can give the fake a tidy-up (`drive.tidy = async (deps) => …`). */
  tidy: ((deps: TidyDeps) => Promise<TidyResult>) | undefined = undefined;
  private nextExportId = 1;
  /** Throws this on the call that `when` matches (consumed `times` times). */
  failures: { when: (call: string) => boolean; error: () => Error; times: number }[] = [];
  /** Runs before a call completes, e.g. to edit the device while a download is going on. */
  before: ((call: string) => Promise<void>) | null = null;
  delay = 0;
  inFlight = 0;
  maxInFlight = 0;

  private store(part: PhotoPart) {
    return part === 'full' ? this.fulls : part === 'orig' ? this.origs : this.thumbs;
  }

  private async enter(call: string) {
    this.calls.push(call);
    await this.before?.(call);
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    const f = this.failures.find((x) => x.times > 0 && x.when(call));
    if (f) {
      f.times--;
      throw f.error();
    }
  }

  /** What the upload engine leaves in Drive for one case. */
  seedCase(c: CaseRecord, photos: PhotoRecord[] = [], opts: { savedAt?: number; withImages?: boolean } = {}) {
    const json = JSON.stringify(caseBackupFile(c, photos, opts.savedAt ?? c.updatedAt));
    this.cases.set(c.id, { json, updatedAt: c.updatedAt, deleted: false });
    if (opts.withImages !== false) {
      for (const p of photos) {
        this.thumbs.set(`${c.id}/${p.id}`, p.thumb);
        this.fulls.set(`${c.id}/${p.id}`, p.blob);
        if (p.orig) this.origs.set(`${c.id}/${p.id}`, p.orig);
      }
    }
  }
  seedDeleted(caseId: string, at: number) {
    this.cases.set(caseId, { json: JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at }), updatedAt: at, deleted: true });
  }
  seedRaw(caseId: string, json: string, updatedAt: number) {
    this.cases.set(caseId, { json, updatedAt, deleted: false });
  }
  seedLibrary(data: Partial<LibraryData>) {
    this.library = JSON.stringify(libraryBackupFile({ learned: [], pairs: [], corrections: [], templates: [], kv: [], ...data }, 1));
  }

  async ensureRoot() {
    await this.enter('root');
    return { id: 'root-1', created: false, layout: this.layout };
  }
  async *listCases(): AsyncGenerator<RemoteCaseEntry> {
    this.calls.push('listCases');
    await this.before?.('listCases');
    const f = this.failures.find((x) => x.times > 0 && x.when('listCases'));
    if (f) {
      f.times--;
      throw f.error();
    }
    for (const [caseId, c] of this.cases) yield { caseId, updatedAt: c.updatedAt, deleted: c.deleted, fileId: `f-${caseId}` };
  }
  /** Cases whose folder the next `prepareCase` reports as made again (deleted by hand in Drive). */
  recreate = new Set<string>();
  async prepareCase(caseId: string, display: CaseDisplay) {
    await this.enter(`prepareCase:${caseId}`);
    this.displays.set(caseId, display);
    return { folderId: `dir-${caseId}`, recreated: this.recreate.delete(caseId) };
  }
  async putCase(caseId: string, json: string, meta: { updatedAt: number }, _hint?: { folderId?: string | null }, display?: CaseDisplay) {
    await this.enter(`putCase:${caseId}`);
    if (display) this.displays.set(caseId, display);
    this.cases.set(caseId, { json, updatedAt: meta.updatedAt, deleted: false });
    return { folderId: `dir-${caseId}`, fileId: `f-${caseId}` };
  }
  async getCase(caseId: string) {
    await this.enter(`getCase:${caseId}`);
    const c = this.cases.get(caseId);
    return c ? (JSON.parse(c.json) as unknown) : null;
  }
  /** Cases whose file id this fake device "does not remember" (a targeted look then answers null: the full look is needed). */
  unknownCaseFiles = new Set<string>();
  async getCaseKnown(caseId: string) {
    await this.enter(`getCaseKnown:${caseId}`);
    if (this.unknownCaseFiles.has(caseId)) return null;
    const c = this.cases.get(caseId);
    return c ? (JSON.parse(c.json) as unknown) : null;
  }
  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, _mime?: string, _hint?: { fileId?: string | null }, display?: PhotoDisplay) {
    await this.enter(`putPhoto:${caseId}/${photoId}/${part}`);
    this.store(part).set(`${caseId}/${photoId}`, blob);
    if (display) this.photoDisplays.set(`${caseId}/${photoId}`, display);
    return { fileId: `file-${photoId}-${part}` };
  }
  async getPhoto(caseId: string, photoId: string, part: PhotoPart) {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await this.enter(`getPhoto:${caseId}/${photoId}/${part}`);
      return this.store(part).get(`${caseId}/${photoId}`) ?? null;
    } finally {
      this.inFlight--;
    }
  }
  /** A property, so a test can remove it (`drive.listPhotoFiles = undefined`) to act as a provider that cannot index. */
  listPhotoFiles: ((caseId: string, part: PhotoPart) => Promise<Map<string, string>>) | undefined = async (caseId, part) => {
    await this.enter(`listPhotoFiles:${caseId}/${part}`);
    const out = new Map<string, string>();
    for (const key of this.store(part).keys()) {
      const [cid, pid] = key.split('/');
      if (cid === caseId) out.set(pid!, `file-${pid}-${part}`);
    }
    return out;
  };
  async deletePhoto(caseId: string, photoId: string, parts?: PhotoPart[]) {
    await this.enter(parts ? `deletePhoto:${caseId}/${photoId}:${parts.join('+')}` : `deletePhoto:${caseId}/${photoId}`);
    for (const part of parts ?? (['full', 'thumb', 'orig'] as const)) this.store(part).delete(`${caseId}/${photoId}`);
  }
  async markDeleted(caseId: string, at: number, _opts?: { trashFolder?: boolean }) {
    await this.enter(`markDeleted:${caseId}@${at}`);
    this.seedDeleted(caseId, at);
  }
  async putLibrary(json: string) {
    await this.enter('putLibrary');
    this.library = json;
  }
  async getLibrary() {
    await this.enter('getLibrary');
    return this.library ? (JSON.parse(this.library) as unknown) : null;
  }

  /** Change notes: the catch-up segments (see features/syncnotes/segments.ts), by the provider's file id. */
  noteSegments = new Map<string, { d: string; first: number; last: number; at: number; json: string }>();
  /** The time a segment is written at (a test can give its own clock). */
  noteClock: () => number = () => Date.now();
  async putNoteSegment(seg: { d: string; first: number; last: number }, json: string) {
    await this.enter(`putNoteSegment:${seg.d}-${seg.first}-${seg.last}`);
    this.noteSegments.set(`${seg.d}-${seg.first}-${seg.last}`, { ...seg, at: this.noteClock(), json });
  }
  async listNoteSegments() {
    await this.enter('listNoteSegments');
    return [...this.noteSegments.entries()].map(([fileId, v]) => ({ d: v.d, first: v.first, last: v.last, fileId, at: v.at }));
  }
  async getNoteSegment(fileId: string) {
    await this.enter(`getNoteSegment:${fileId}`);
    const v = this.noteSegments.get(fileId);
    return v ? (JSON.parse(v.json) as unknown) : null;
  }
  async deleteNoteSegments(fileIds: readonly string[]) {
    await this.enter('deleteNoteSegments');
    for (const id of fileIds) this.noteSegments.delete(id);
  }

  /** Exported files. Reports progress in three steps, honours `signal`, replaces the same format unless `keepBoth`, and renames the folder when the patient was renamed. */
  async saveExport(req: SaveExportRequest): Promise<SaveExportResult> {
    await this.enter(`saveExport:${req.caseId}/${req.format}`);
    let folder = this.exportFolders.get(req.caseId);
    const others = [...this.exportFolders.values()].filter((f) => f.caseId !== req.caseId).map((f) => f.name.toLowerCase());
    let name = req.display.folderName;
    for (let n = 2; others.includes(name.toLowerCase()); n++) name = `${req.display.folderName} (${n})`;
    this.displays.set(req.caseId, req.display);
    if (!folder) {
      folder = { id: `xdir-${this.nextExportId++}`, caseId: req.caseId, name, files: [] };
      this.exportFolders.set(req.caseId, folder);
    } else {
      folder.name = name;
    }
    const total = req.blob.size;
    for (const part of [0, 0.5]) {
      if (req.signal?.aborted) throw new Cancelled('Cancelled.');
      req.onProgress?.(Math.round(total * part), total);
      if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    }
    if (req.signal?.aborted) throw new Cancelled('Cancelled.');
    let file = req.keepBoth ? undefined : folder.files.find((f) => !f.copy && f.format === req.format);
    if (file) {
      file.blob = req.blob;
      file.name = req.fileName;
      file.mime = req.mime;
      file.revisions++;
      file.modifiedAt = Date.now();
    } else {
      file = { id: `xfile-${this.nextExportId++}`, name: req.fileName, blob: req.blob, mime: req.mime, format: req.format, revisions: 1, copy: !!req.keepBoth, modifiedAt: Date.now() };
      folder.files.push(file);
    }
    req.onProgress?.(total, total);
    return { fileId: file.id, folderId: folder.id, folderLink: `https://drive.example/folders/${folder.id}`, webViewLink: `https://drive.example/files/${file.id}`, rootFolderId: 'xroot-1', folderPath: ['CaseCapture', req.display.specialtyName, name] };
  }
  async getExportFolderLink(caseId: string) {
    await this.enter(`getExportFolderLink:${caseId}`);
    const folder = this.exportFolders.get(caseId);
    return folder ? `https://drive.example/folders/${folder.id}` : null;
  }

  async getCaseFolder(caseId: string) {
    await this.enter(`getCaseFolder:${caseId}`);
    const folder = this.exportFolders.get(caseId);
    return folder ? { id: folder.id, link: `https://drive.example/folders/${folder.id}` } : null;
  }
  async listExports(caseId: string): Promise<DriveExportFile[]> {
    await this.enter(`listExports:${caseId}`);
    const folder = this.exportFolders.get(caseId);
    return (folder?.files ?? [])
      .map((f) => ({ fileId: f.id, name: f.name, format: f.format as OutputFormat, copy: f.copy, modifiedAt: f.modifiedAt ?? 0, size: f.blob.size, webViewLink: `https://drive.example/files/${f.id}` }))
      .sort((a, b) => b.modifiedAt - a.modifiedAt || a.fileId.localeCompare(b.fileId));
  }
  async downloadExport(fileId: string): Promise<Blob> {
    await this.enter(`downloadExport:${fileId}`);
    for (const folder of this.exportFolders.values()) {
      const file = folder.files.find((f) => f.id === fileId);
      if (file) return file.blob;
    }
    throw new NotFound('That file is not in Google Drive.');
  }

  fail(match: string | ((c: string) => boolean), error: () => Error, times = 1) {
    this.failures.push({ when: typeof match === 'string' ? (c) => c.startsWith(match) : match, error, times });
  }
  count(prefix: string) {
    return this.calls.filter((c) => c.startsWith(prefix)).length;
  }
}
