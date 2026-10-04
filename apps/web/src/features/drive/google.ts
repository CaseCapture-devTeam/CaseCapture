import {
  Cancelled,
  NotFound,
  Offline,
  ServerError,
  type BackupProvider,
  type CaseDisplay,
  type ExportProvider,
  type PhotoDisplay,
  type PhotoPart,
  type PutCaseResult,
  type PutPhotoResult,
  type RemoteCaseEntry,
  type SaveExportRequest,
  type SaveExportResult,
  type TidyDeps,
  type TidyResult,
} from './provider';
import {
  APPDATA,
  DELETED,
  DRIVE_API,
  DRIVE_UPLOAD,
  DriveCore,
  LAYOUT,
  PART,
  ROOT,
  ROOT_FOLDER_NAME,
  backoffMs,
  folderLink,
  makeEnv,
  mapHttpError,
  mergeSignals,
  multipart,
  retryAfterMs,
  waitFor,
  type CoreEnv,
  type DriveItem,
  type FolderSpec,
  type GoogleDriveDeps,
  type IdCache,
  type Props,
} from './driveCore';
import { extensionOf, looksMachineNamed, nameTag, specialtyTag } from './names';
import { tidyDrive } from './layout';

/**
 * The backup provider for the dentist's own Google Drive, using plain `fetch` (no Google script is loaded). The only permission
 * asked for is `drive.file`: the app can see only the files and folders it created itself.
 *
 * The layout in Drive is described in `driveCore.ts`. Everything is found by TAGS (`appProperties`), never by name or place, so a
 * folder the dentist renames or moves by hand keeps working. There is NO shared index file: the list of cases is a search.
 *
 * Writes never make duplicates: the id of an existing file is looked up (remembered ids first, then a search on `appProperties`) and
 * the file is updated in place; a file is created only when none exists. A folder is found or made by ONE caller at a time (the
 * others wait for it), and after a folder was made it is looked for once more, so a twin made at the same moment by another tab or
 * device is merged into the older one.
 */

export {
  DRIVE_API,
  DRIVE_UPLOAD,
  EXPORTS_FOLDER_NAME,
  LEGACY_ROOT_NAME,
  MemoryIdCache,
  ROOT_FOLDER_NAME,
  APPDATA_FOLDER_NAME,
  BACKUP_FOLDER_NAME,
  PHOTOS_FOLDER_NAME,
  mapHttpError,
  type GoogleDriveDeps,
  type IdCache,
} from './driveCore';
export { nameTag } from './names';

/** Files above this size are sent with a resumable upload (a session, then pieces); smaller ones in one request. */
export const RESUMABLE_THRESHOLD = 5 * 1024 * 1024;
/** One piece of a resumable upload. Google needs a multiple of 256 KiB (except the last piece). */
export const UPLOAD_CHUNK = 16 * 256 * 1024;
const MAX_ATTEMPTS = 5;
/** A case's folder was made right this recently (and for this name): one backup does not check it again. */
const RECENT_MS = 30_000;

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif' };
export const photoExtension = (mime: string): string => EXT[mime.toLowerCase()] ?? 'jpg';

/** The Google account email, when Drive will tell (it does with `drive.file`). Null on any problem: it is only a label. */
export async function fetchDriveAccountEmail(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(`${DRIVE_API}/about?fields=${encodeURIComponent('user(emailAddress)')}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) return null;
    const body = (await res.json()) as { user?: { emailAddress?: unknown } };
    return typeof body.user?.emailAddress === 'string' ? body.user.emailAddress : null;
  } catch {
    return null;
  }
}

/* ------------------------------ the provider ------------------------------ */

export class GoogleDriveProvider implements BackupProvider, ExportProvider {
  private readonly env: CoreEnv;
  /** Backup calls: the first failure is thrown (the engine backs off). */
  private readonly core: DriveCore;

  constructor(private readonly deps: GoogleDriveDeps) {
    this.env = makeEnv(deps);
    this.core = new DriveCore(this.env);
  }

  private get cache(): IdCache {
    return this.env.cache;
  }

  /** Exported files wait out a rate limit or a Google hiccup instead of failing at once. */
  private retrying(signal: AbortSignal | undefined): DriveCore {
    return new DriveCore(this.env, { signal });
  }

  /* ---- files ---- */

  /** Writes a file's content and details in place. False when the file does not exist (or is in the trash). */
  private async patchFile(id: string, meta: unknown, media: Blob | string, mime: string, move?: { add: string; remove: readonly string[] }): Promise<boolean> {
    const { body, contentType } = multipart(meta, media, mime);
    const moveQuery = move ? `&addParents=${encodeURIComponent(move.add)}${move.remove.length ? `&removeParents=${encodeURIComponent(move.remove.join(','))}` : ''}` : '';
    try {
      const res = await this.core.send(`${DRIVE_UPLOAD}/files/${encodeURIComponent(id)}?uploadType=multipart&fields=id,trashed${moveQuery}`, { method: 'PATCH', headers: { 'Content-Type': contentType }, body });
      return !((await res.json()) as { trashed?: boolean }).trashed;
    } catch (e) {
      if (e instanceof NotFound) return false;
      throw e;
    }
  }

  /**
   * Create-or-update one file (see the class comment): never a duplicate. An update sends a name only when `applyName` is set (the
   * readable name of a picture): the machine name a file was made with is never put back over a readable one.
   */
  private async upsert(o: { key: string; hint?: string | null; /** What identifies the file (searched for): never changes. */ ident: Props; /** What is written on it: may change on every write. */ props: Props; name: string; applyName?: boolean; mime: string; content: Blob | string; parent: FolderSpec }): Promise<string> {
    const meta = { ...(o.applyName ? { name: o.name } : {}), mimeType: o.mime, appProperties: o.props };
    const cached = (await this.cache.get(o.key)) ?? o.hint ?? undefined;
    if (cached) {
      if (await this.patchFile(cached, meta, o.content, o.mime)) {
        await this.cache.set(o.key, cached);
        return cached;
      }
      await this.cache.delete(o.key);
    }
    const found = await this.core.findId(o.ident);
    if (found && found !== cached && (await this.patchFile(found, meta, o.content, o.mime))) {
      await this.cache.set(o.key, found);
      return found;
    }
    const id = await this.core.withFolder(o.parent, async (parentId) => {
      const { body, contentType } = multipart({ ...meta, name: o.name, parents: [parentId] }, o.content, o.mime);
      const res = await this.core.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
      return this.core.idOf(res);
    });
    await this.cache.set(o.key, id);
    return id;
  }

  /** The id of an existing file: remembered, else found. Null when there is none. */
  private async locate(key: string, props: Props): Promise<string | null> {
    const known = await this.cache.get(key);
    if (known) return known;
    const found = await this.core.findId(props);
    if (found) await this.cache.set(key, found);
    return found;
  }

  /** Downloads a file's content; a remembered id that is gone is replaced by a search once. */
  private async download(key: string, props: Props): Promise<Response | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = await this.locate(key, props);
      if (!id) return null;
      try {
        return await this.core.send(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
      } catch (e) {
        if (!(e instanceof NotFound)) throw e;
        await this.cache.delete(key);
      }
    }
    return null;
  }

  /* ---- BackupProvider ---- */

  ensureRoot(): Promise<{ id: string; created: boolean; layout: string | null }> {
    return this.core.once('ensureRoot', async () => {
      const known = await this.cache.get(ROOT.key);
      if (known) {
        try {
          const item = await this.core.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(known)}?fields=${encodeURIComponent('id,trashed,appProperties')}`);
          if (!item.trashed) return { id: known, created: false, layout: item.appProperties?.layout ?? null };
        } catch (e) {
          if (!(e instanceof NotFound)) throw e;
        }
        // Everything remembered below the folder is gone with it.
        await this.cache.clear();
      }
      // The root is found by its tag, so renaming or moving it never makes a "new" one (which would send everything again).
      const found = await this.core.findItem(ROOT.props, 'id,appProperties');
      if (found) {
        await this.cache.set(ROOT.key, found.id);
        return { id: found.id, created: false, layout: found.appProperties?.layout ?? null };
      }
      const made = await this.core.createFolder(ROOT.name, { ...ROOT.props, ...ROOT.extra }, null);
      const keep = await this.core.settleTwins(ROOT.props, made.id);
      await this.cache.set(ROOT.key, keep);
      if (keep === made.id) return { id: keep, created: true, layout: LAYOUT };
      const older = await this.core.get(keep);
      return { id: keep, created: false, layout: older?.appProperties?.layout ?? null };
    });
  }

  async *listCases(): AsyncIterable<RemoteCaseEntry> {
    const newest = new Map<string, RemoteCaseEntry>();
    let token: string | undefined;
    do {
      const page = await this.core.page({ cc: 'case' }, 'id,appProperties', { token });
      for (const f of page.files) {
        const p = f.appProperties ?? {};
        if (!p.caseId) continue;
        const entry: RemoteCaseEntry = { caseId: p.caseId, updatedAt: Number(p.updatedAt) || 0, deleted: p.deleted === '1', fileId: f.id };
        const prev = newest.get(entry.caseId);
        if (!prev || entry.updatedAt > prev.updatedAt) newest.set(entry.caseId, entry);
      }
      token = page.next;
    } while (token);
    for (const entry of newest.values()) {
      // The list already says where each case file is: remember it, so reading the case needs no search.
      if ((await this.cache.get(`casefile:${entry.caseId}`)) !== entry.fileId) await this.cache.set(`casefile:${entry.caseId}`, entry.fileId);
      yield entry;
    }
  }

  async listPhotoFiles(caseId: string, part: PhotoPart): Promise<Map<string, string>> {
    const kind = PART[part].kind;
    const found = new Map<string, string>();
    const files = await this.core.listAll({ cc: kind, caseId }, 'id,appProperties');
    for (const f of files) {
      const photoId = f.appProperties?.photoId;
      // The oldest file wins, like a single lookup would (`findOne`).
      if (photoId && !found.has(photoId)) found.set(photoId, f.id);
    }
    for (const [photoId, id] of found) await this.cache.set(`${kind}:${photoId}`, id);
    return found;
  }

  /** The case's folder made right (see `BackupProvider.prepareCase`). */
  private async prepare(caseId: string, display: CaseDisplay | undefined, hint: string | null | undefined, force: boolean): Promise<string> {
    const tag = display ? `${nameTag(display.folderName)}:${specialtyTag(display.specialtyId)}` : '';
    const recent = this.env.recent.get(caseId);
    const cached = await this.cache.get(`casedir:${caseId}`);
    if (!force && display && recent && recent.tag === tag && Date.now() - recent.at < RECENT_MS && cached) return cached;
    const item = await this.core.ensureCaseDir(caseId, display, hint);
    if (display) this.env.recent.set(caseId, { at: Date.now(), tag });
    return item.id;
  }

  async prepareCase(caseId: string, display: CaseDisplay, hint?: { folderId?: string | null }): Promise<{ folderId: string }> {
    return { folderId: await this.prepare(caseId, display, hint?.folderId, true) };
  }

  async putCase(caseId: string, caseJson: string, meta: { updatedAt: number }, hint?: { folderId?: string | null }, display?: CaseDisplay): Promise<PutCaseResult> {
    const folderId = await this.prepare(caseId, display, hint?.folderId, false);
    const fileId = await this.upsert({
      key: `casefile:${caseId}`,
      ident: { cc: 'case', caseId },
      props: { cc: 'case', caseId, updatedAt: String(meta.updatedAt), deleted: '0' },
      name: 'case.json',
      mime: 'application/json',
      content: caseJson,
      parent: this.core.backupSpec(caseId),
    });
    if (display?.photoNames) await this.syncPhotoNames(caseId, display.photoNames);
    // The folder may have been recreated while the file was written (a stale remembered folder).
    return { folderId: (await this.cache.get(`casedir:${caseId}`)) ?? folderId, fileId };
  }

  /** The pictures' names follow the case: a picture whose position or kind changed is renamed (a rename only, never a new upload); one the dentist renamed by hand is left alone. */
  private async syncPhotoNames(caseId: string, names: Record<string, string>): Promise<void> {
    if (Object.keys(names).length === 0) return;
    const files = await this.core.listAll({ cc: 'photo', caseId }, 'id,name,appProperties');
    for (const f of files) {
      const photoId = f.appProperties?.photoId;
      const want = photoId ? names[photoId] : undefined;
      if (!photoId || !want) continue;
      const tag = nameTag(want);
      const next = `${want}.${extensionOf(f.name ?? '', 'jpg')}`;
      // Applied already (and not overwritten by an older app version putting its machine name back): nothing to do.
      if (f.appProperties?.nm === tag && !looksMachineNamed(f.name ?? '', photoId)) continue;
      await this.core.patch(f.id, { ...(f.name !== next ? { name: next } : {}), appProperties: { nm: tag } });
    }
  }

  async getCase(caseId: string): Promise<unknown | null> {
    const res = await this.download(`casefile:${caseId}`, { cc: 'case', caseId });
    return res ? ((await res.json()) as unknown) : null;
  }

  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, mime: string, hint?: { fileId?: string | null }, display?: PhotoDisplay): Promise<PutPhotoResult> {
    const kind = PART[part].kind;
    const readable = part === 'full' && display ? display.name : null;
    const ext = part === 'thumb' ? 'jpg' : photoExtension(mime);
    const fileId = await this.upsert({
      key: `${kind}:${photoId}`,
      hint: part === 'full' ? hint?.fileId : undefined,
      ident: { cc: kind, caseId, photoId },
      props: { cc: kind, caseId, photoId, ...(readable ? { nm: nameTag(readable) } : {}) },
      name: readable ? `${readable}.${ext}` : `${photoId}.${ext}`,
      applyName: !!readable,
      mime,
      content: blob,
      parent: this.core.partSpec(caseId, part),
    });
    return { fileId };
  }

  async getPhoto(caseId: string, photoId: string, part: PhotoPart): Promise<Blob | null> {
    const kind = PART[part].kind;
    const res = await this.download(`${kind}:${photoId}`, { cc: kind, caseId, photoId });
    return res ? res.blob() : null;
  }

  async deletePhoto(caseId: string, photoId: string, parts: PhotoPart[] = ['full', 'thumb', 'orig']): Promise<void> {
    for (const part of parts) {
      const kind = PART[part].kind;
      const key = `${kind}:${photoId}`;
      const props = { cc: kind, caseId, photoId };
      for (let attempt = 0; attempt < 2; attempt++) {
        const id = await this.locate(key, props);
        if (!id) break;
        try {
          await this.core.send(`${DRIVE_API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
          await this.cache.delete(key);
          break;
        } catch (e) {
          if (!(e instanceof NotFound)) throw e;
          await this.cache.delete(key);
        }
      }
    }
  }

  async markDeleted(caseId: string, at: number): Promise<void> {
    // The patient data is replaced by a small note: a case deleted for good must not linger in the backup. The note lives in
    // "App data > deleted" (found by its tags like everything else), so the patient's folder holds only what the dentist exported.
    const stub = JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at });
    const props = { cc: 'case', caseId, updatedAt: String(at), deleted: '1' };
    const meta = { name: 'case.json', mimeType: 'application/json', appProperties: props };
    const dirId = await this.core.folderId(DELETED);
    const key = `casefile:${caseId}`;
    const cachedId = await this.cache.get(key);
    let item = cachedId ? await this.core.get(cachedId) : null;
    item ??= await this.core.findItem({ cc: 'case', caseId });
    let written = false;
    if (item) {
      const here = item.parents ?? [];
      const move = here.length === 1 && here[0] === dirId ? undefined : { add: dirId, remove: here };
      written = await this.patchFile(item.id, meta, stub, 'application/json', move);
      if (written) await this.cache.set(key, item.id);
    }
    if (!written) {
      await this.cache.delete(key);
      const { body, contentType } = multipart({ ...meta, parents: [dirId] }, stub, 'application/json');
      const res = await this.core.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
      await this.cache.set(key, await this.core.idOf(res));
    }
    // The patient's folder: its pictures were deleted one by one before this note; what is EMPTY goes, exported files stay.
    const dir = await this.core.liveItem(`casedir:${caseId}`, { cc: 'casedir', caseId });
    if (dir && (await this.core.pruneCaseFolder(dir.id))) {
      for (const k of ['casedir', 'photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) await this.cache.delete(`${k}:${caseId}`);
    }
    this.env.recent.delete(caseId);
  }

  async putLibrary(json: string): Promise<void> {
    await this.upsert({ key: 'library', ident: { cc: 'library' }, props: { cc: 'library' }, name: 'library.json', mime: 'application/json', content: json, parent: APPDATA });
  }

  async getLibrary(): Promise<unknown | null> {
    const res = await this.download('library', { cc: 'library' });
    return res ? ((await res.json()) as unknown) : null;
  }

  tidy(deps: TidyDeps): Promise<TidyResult> {
    return tidyDrive(this.core, deps);
  }

  /* ---- ExportProvider: the dentist's exported files ---- */

  /** The file to replace: remembered ids first, then a search on its tags. Null when there is none (or the dentist chose to keep both). */
  private async exportTarget(core: DriveCore, req: SaveExportRequest): Promise<string | null> {
    if (req.keepBoth) return null;
    const key = `export:${req.caseId}:${req.format}`;
    const remembered = [req.replaceFileId, await this.cache.get(key)].filter((x, i, all): x is string => !!x && all.indexOf(x) === i);
    for (const id of remembered) {
      const item = await core.get(id);
      // Only a file of this very export can be replaced, whatever id was remembered.
      if (item && item.appProperties?.cc === 'export' && item.appProperties.caseId === req.caseId) return id;
    }
    await this.cache.delete(key);
    const [found] = await core.listAll({ cc: 'export', caseId: req.caseId, format: req.format }, 'id', { order: 'createdTime desc', size: 10 });
    return found?.id ?? null;
  }

  async saveExport(req: SaveExportRequest): Promise<SaveExportResult> {
    const signal = mergeSignals(this.deps.signal, req.signal);
    if (signal?.aborted) throw new Cancelled('Cancelled.');
    const core = this.retrying(signal);
    const { blob } = req;
    const total = blob.size;
    req.onProgress?.(0, total);

    // The same folder the backup uses (one code path): made, renamed with the patient and moved with the specialty as needed.
    let folder = await core.ensureCaseDir(req.caseId, req.display);
    let target = await this.exportTarget(core, req);
    const meta = { name: req.fileName, mimeType: req.mime, appProperties: { cc: req.keepBoth ? 'exportcopy' : 'export', caseId: req.caseId, format: req.format } };
    const fields = encodeURIComponent('id,webViewLink,parents');
    const resumable = total > (this.deps.resumableThreshold ?? RESUMABLE_THRESHOLD);

    let file: DriveItem | null = null;
    for (let attempt = 0; !file; attempt++) {
      const update = target !== null;
      const base = update ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(target!)}` : `${DRIVE_UPLOAD}/files`;
      const method = update ? 'PATCH' : 'POST';
      const body = update ? meta : { ...meta, parents: [folder.id] };
      try {
        file = resumable
          ? await this.resumableUpload(core, `${base}?uploadType=resumable&fields=${fields}`, method, body, blob, req.mime, req.onProgress, signal)
          : await this.multipartUpload(core, `${base}?uploadType=multipart&fields=${fields}`, method, body, blob, req.mime);
      } catch (e) {
        if (!(e instanceof NotFound) || attempt >= 2) throw e;
        if (update) {
          // The file was deleted since it was looked up: make a new one.
          target = null;
        } else {
          // The patient's folder was deleted since it was looked up: make it again.
          await this.cache.delete(`casedir:${req.caseId}`);
          folder = await core.ensureCaseDir(req.caseId, req.display);
        }
      }
    }
    // A "keep both" copy is never the one replaced later: only the main file's id is remembered.
    const key = `export:${req.caseId}:${req.format}`;
    if (!req.keepBoth || !(await this.cache.get(key))) await this.cache.set(key, file.id);
    req.onProgress?.(total, total);
    const specialty = folder.parents?.[0] ? await core.get(folder.parents[0]) : null;
    return {
      fileId: file.id,
      folderId: folder.id,
      folderLink: folder.webViewLink ?? folderLink(folder.id),
      webViewLink: file.webViewLink ?? null,
      rootFolderId: (await this.cache.get(ROOT.key)) ?? specialty?.parents?.[0] ?? null,
      folderPath: [ROOT_FOLDER_NAME, specialty?.name ?? req.display.specialtyName, folder.name ?? req.display.folderName],
    };
  }

  async getExportFolderLink(caseId: string): Promise<string | null> {
    const folder = await this.retrying(this.deps.signal).liveItem(`casedir:${caseId}`, { cc: 'casedir', caseId });
    return folder ? (folder.webViewLink ?? folderLink(folder.id)) : null;
  }

  /** Small files: the details and the content in one request. */
  private async multipartUpload(core: DriveCore, url: string, method: string, meta: unknown, blob: Blob, mime: string): Promise<DriveItem> {
    const { body, contentType } = multipart(meta, blob, mime);
    return core.json<DriveItem>(url, { method, headers: { 'Content-Type': contentType }, body });
  }

  /**
   * Big files: ONE request opens an upload session (the details go in it), then the content follows in pieces of `UPLOAD_CHUNK`
   * bytes. A piece that fails (network, Google hiccup, rate limit) is not sent blindly again: Google is asked how much it has,
   * and the upload carries on from there. A session Google has forgotten is opened once more (from the start).
   */
  private async resumableUpload(core: DriveCore, url: string, method: string, meta: unknown, blob: Blob, mime: string, onProgress: SaveExportRequest['onProgress'], signal: AbortSignal | undefined): Promise<DriveItem> {
    const total = blob.size;
    const chunk = this.deps.chunkSize ?? UPLOAD_CHUNK;
    const open = async (): Promise<string> => {
      const res = await core.send(url, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(total) }, body: JSON.stringify(meta) });
      const location = res.headers.get('Location');
      if (!location) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
      return location;
    };
    // A request to the session address. It carries its own permission: no sign-in token (which could expire during a long upload).
    const put = async (session: string, headers: Record<string, string>, body?: Blob): Promise<Response | null> => {
      try {
        return await this.env.doFetch(session, { method: 'PUT', headers, body, signal });
      } catch {
        if (signal?.aborted) throw new Cancelled('Cancelled.');
        return null;
      }
    };

    let session = await open();
    let offset = 0;
    let failures = 0;
    let reopened = false;
    const reopen = async () => {
      if (reopened) throw new ServerError('Google Drive forgot the upload.', 410);
      reopened = true;
      session = await open();
      offset = 0;
    };
    for (;;) {
      const end = Math.min(offset + chunk, total);
      onProgress?.(offset, total);
      const res = await put(session, { 'Content-Range': `bytes ${offset}-${end - 1}/${total}` }, blob.slice(offset, end));
      if (res && (res.status === 200 || res.status === 201)) return this.finished(res);
      if (res && res.status === 308) {
        failures = 0;
        offset = receivedBytes(res) ?? end;
        continue;
      }
      if (res && (res.status === 404 || res.status === 410)) {
        await reopen();
        continue;
      }
      const transient = !res || res.status === 408 || res.status === 416 || res.status === 429 || res.status >= 500;
      if (!transient) throw await mapHttpError(res as Response);
      if (++failures >= MAX_ATTEMPTS) throw res ? await mapHttpError(res) : new Offline('Google Drive could not be reached.');
      await waitFor(this.env, backoffMs(failures, res ? retryAfterMs(res) : null), signal);
      // Ask where the upload stands, so nothing is sent twice or skipped.
      const status = await put(session, { 'Content-Range': `bytes */${total}` });
      if (status && (status.status === 200 || status.status === 201)) return this.finished(status);
      if (status && status.status === 308) offset = receivedBytes(status) ?? 0;
      else if (status && (status.status === 404 || status.status === 410)) await reopen();
    }
  }

  private async finished(res: Response): Promise<DriveItem> {
    const body = (await res.json().catch(() => null)) as DriveItem | null;
    if (!body?.id) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    return body;
  }
}

/** The bytes Google confirms it has: `Range: bytes=0-4194303` -> 4194304. Null when there is no such header. */
function receivedBytes(res: Response): number | null {
  const m = /bytes=\d+-(\d+)/.exec(res.headers.get('range') ?? '');
  return m ? Number(m[1]) + 1 : null;
}

