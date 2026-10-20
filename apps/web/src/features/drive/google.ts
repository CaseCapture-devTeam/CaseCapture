import {
  Cancelled,
  NotFound,
  RootGone,
  Offline,
  PicturesUnreadable,
  ServerError,
  type BackupProvider,
  type CaseDisplay,
  type DriveExportFile,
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
  ALIVE_MS,
  APPDATA,
  ROOT_MADE_KEY,
  DELETED,
  DRIVE_API,
  DRIVE_UPLOAD,
  DriveCore,
  LAYOUT,
  PART,
  ROOT,
  ROOT_FOLDER_NAME,
  SYNC,
  backoffMs,
  folderLink,
  makeEnv,
  bestFirst,
  withTimes,
  mapHttpError,
  mergeSignals,
  multipart,
  retryAfterMs,
  timedFetch,
  waitFor,
  type CoreEnv,
  type DriveItem,
  type FolderSpec,
  type GoogleDriveDeps,
  type IdCache,
  type Props,
} from './driveCore';
import { canRead } from '@/features/photos/health/probe';
import { fetchLimited } from '@/lib/timeLimit';
import { reasonOf } from './netLog';
import { nameTag, specialtyTag } from './names';
import { normaliseCase, tidyDrive } from './layout';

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
/** A case's folder was checked (or made) this recently, for this name and specialty: a backup does not look at it again. The same 3 minutes the picture folders are trusted for. */
const RECENT_MS = ALIVE_MS;
/** The tidy-up writes at most about three times a second. */
export const TIDY_WRITE_GAP_MS = 350;
/** A retired twin folder waits this long (at least one look interval) before it may go to the bin. */
export const RETIRE_MS = 30 * 60 * 1000;

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif' };
export const photoExtension = (mime: string): string => EXT[mime.toLowerCase()] ?? 'jpg';

/** The Google account email, when Drive will tell (it does with `drive.file`). Null on any problem: it is only a label. */
export async function fetchDriveAccountEmail(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchLimited(fetchImpl, `${DRIVE_API}/about?fields=${encodeURIComponent('user(emailAddress)')}`, { headers: { Authorization: `Bearer ${accessToken}` } });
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
    // Shared work (one find-or-create per folder) runs on the provider's own signal with one retry policy, whoever asked first.
    this.env.shared = new DriveCore(this.env, { signal: deps.signal });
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
  private patchFile(id: string, meta: unknown, media: Blob | string, mime: string, move?: { add: string; remove: readonly string[] }): Promise<boolean> {
    return this.core.patchContent(id, meta, media, mime, move);
  }

  /**
   * Create-or-update one file (see the class comment): never a duplicate. An UPDATE sends the changing details only (never a name, and
   * never the identity tags): so a file the app kept as an older copy stays an older copy, and a write that lands on one is sent on to the
   * real file. A CREATE gives the name and all the tags. Nothing created inside a folder in the bin is reported as stored.
   */
  private async upsert(o: { key: string; hint?: string | null; /** What identifies the file (searched for): never changes. */ ident: Props; /** What is written on it on every write (not the identity). */ props: Props; /** Written only when the file is made. */ createProps?: Props; name: string; mime: string; content: Blob | string; parent: FolderSpec }): Promise<string> {
    const meta = { mimeType: o.mime, appProperties: o.props };
    /** Writes to this file; true when it is the real file (not gone, not in the bin, not kept as an older copy). */
    const write = async (id: string): Promise<boolean> => {
      const item = await this.core.patchContentItem(id, meta, o.content, o.mime);
      return item !== null && Object.entries(o.ident).every(([k, v]) => item.appProperties?.[k] === v);
    };
    let cached = await this.cache.get(o.key);
    // An id the DEVICE remembers (a hint) is checked to be this very file before anything is written through it: a wrong one must never overwrite another picture's file.
    if (!cached && o.hint) {
      const item = await this.core.get(o.hint);
      if (item && Object.entries(o.ident).every(([k, v]) => item.appProperties?.[k] === v)) cached = o.hint;
    }
    if (cached) {
      if (await write(cached)) {
        await this.cache.set(o.key, cached);
        return cached;
      }
      await this.cache.delete(o.key);
    }
    // If the file exists twice (two devices made it at once) every device writes the NEWEST one.
    const found = (await this.core.findFile(o.ident, 'id'))?.id ?? null;
    if (found && found !== cached && (await write(found))) {
      await this.cache.set(o.key, found);
      return found;
    }
    const id = await this.core.withFolder(
      o.parent,
      async (parentId) => {
        const { body, contentType } = multipart({ ...meta, appProperties: { ...o.ident, ...o.props, ...o.createProps }, name: o.name, parents: [parentId] }, o.content, o.mime);
        const res = await this.core.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,trashed`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
        return (await res.json().catch(() => null)) as { id?: string; trashed?: boolean } | null;
      },
      (r) => r?.trashed === true,
    );
    if (!id?.id) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    await this.cache.set(o.key, id.id);
    return id.id;
  }

  /** The id of an existing file: remembered, else found. Null when there is none. */
  private async locate(key: string, props: Props): Promise<string | null> {
    const known = await this.cache.get(key);
    if (known) return known;
    const found = (await this.core.findFile(props, 'id'))?.id ?? null;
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

  async ensureRoot(): Promise<{ id: string; created: boolean; layout: string | null }> {
    const res = await this.ensureRootInner();
    // A root an export made before the backup looked is new to the backup all the same.
    if (this.env.rootMadeQuietly || (await this.cache.get(ROOT_MADE_KEY))) return { ...res, created: true };
    return res;
  }

  /** Forget every "this is still there" answer (the folders, the pictures): the next backup asks Drive again. A dentist's "Sync now", a tidy-up and the first pass of a session do this. */
  resetChecks(): void {
    this.env.alive.clear();
    this.env.recent.clear();
    this.env.photosVerified.clear();
  }

  async rootMadeQuietly(): Promise<boolean> {
    return this.env.rootMadeQuietly || !!(await this.cache.get(ROOT_MADE_KEY));
  }

  async ackNewRoot(): Promise<void> {
    this.env.rootMadeQuietly = false;
    await this.cache.delete(ROOT_MADE_KEY);
  }

  async appDataGone(): Promise<boolean> {
    const known = await this.cache.get(APPDATA.key);
    if (!known) return false;
    let missing: boolean;
    try {
      const item = await this.core.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(known)}?fields=${encodeURIComponent('id,trashed,appProperties')}`);
      missing = item.trashed === true;
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      missing = true;
    }
    if (!missing) return false;
    // Another live App data folder (the remembered one was a twin that was merged away) means nothing is gone.
    const other = await this.core.findItem(APPDATA.props, 'id');
    if (other) {
      await this.cache.set(APPDATA.key, other.id);
      return false;
    }
    return true;
  }

  private ensureRootInner(): Promise<{ id: string; created: boolean; layout: string | null }> {
    return this.core.once('ensureRoot', async () => {
      const known = await this.cache.get(ROOT.key);
      if (known) {
        try {
          const item = await this.core.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(known)}?fields=${encodeURIComponent('id,trashed,appProperties')}`);
          // A remembered id must still be THE root (a retired duplicate root keeps its id but not its tag).
          if (!item.trashed && item.appProperties?.cc === 'root') {
            this.env.rootLive = true;
            return { id: known, created: false, layout: item.appProperties?.layout ?? null };
          }
        } catch (e) {
          if (!(e instanceof NotFound)) throw e;
        }
        // Everything remembered below the folder is gone with it.
        await this.cache.clear();
        this.env.alive.clear();
        this.env.recreated.clear();
        this.env.rootLive = false;
      }
      // The root is found by its tag, so renaming or moving it never makes a "new" one (which would send everything again).
      const found = await this.core.findItem(ROOT.props, 'id,appProperties');
      if (found) {
        await this.cache.set(ROOT.key, found.id);
        this.env.rootLive = true;
        return { id: found.id, created: false, layout: found.appProperties?.layout ?? null };
      }
      const made = await this.core.createFolder(ROOT.name, { ...ROOT.props, ...ROOT.extra }, null);
      const keep = await this.core.settleTwins(ROOT.props, made);
      await this.cache.set(ROOT.key, keep.id);
      this.env.alive.set(keep.id, this.env.now());
      this.env.rootLive = true;
      if (keep.id === made.id) return { id: keep.id, created: true, layout: LAYOUT };
      return { id: keep.id, created: false, layout: keep.appProperties?.layout ?? null };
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
    const files = bestFirst(await this.core.listAll({ cc: kind, caseId }, withTimes('id,appProperties')));
    for (const f of files) {
      const photoId = f.appProperties?.photoId;
      // If a picture exists twice, the NEWEST file is the real one.
      if (photoId && !found.has(photoId)) found.set(photoId, f.id);
    }
    for (const [photoId, id] of found) await this.cache.set(`${kind}:${photoId}`, id);
    return found;
  }

  /** The case's folder made right (see `BackupProvider.prepareCase`). */
  private async prepare(caseId: string, display: CaseDisplay | undefined, hint: string | null | undefined, force: boolean): Promise<{ id: string; fresh: boolean; hadMemory: boolean }> {
    const tag = display ? `${nameTag(display.folderName)}:${specialtyTag(display.specialtyId)}` : '';
    const recent = this.env.recent.get(caseId);
    const cached = await this.cache.get(`casedir:${caseId}`);
    if (!force && display && recent && recent.tag === tag && this.env.now() - recent.at < RECENT_MS && cached) return { id: cached, fresh: false, hadMemory: true };
    let item = await this.core.ensureCaseDir(caseId, display, hint);
    // A folder an older app version made (or an older app version wrote into) is brought into the new layout, one case at a time.
    if (display && item.appProperties?.lay !== LAYOUT) item = { ...item, ...(await normaliseCase(this.core, caseId, item, display)) };
    if (display) this.env.recent.set(caseId, { at: this.env.now(), tag });
    return { id: item.id, fresh: !!item.fresh, hadMemory: !!item.hadMemory };
  }

  async prepareCase(caseId: string, display: CaseDisplay, hint?: { folderId?: string | null; hadPictures?: boolean }): Promise<{ folderId: string; recreated: boolean }> {
    // (A folder checked in the last 3 minutes for this very name and specialty is not asked about again: see `prepare`.)
    const r = await this.prepare(caseId, display, hint?.folderId, false);
    // The patient's folder was gone (deleted by hand, or in the bin) and is made again: what this device believes is in Drive is not there.
    let recreated = (r.fresh && (r.hadMemory || !!hint?.folderId || !!hint?.hadPictures)) || this.env.recreated.delete(caseId);
    // A case with pictures: the folders they go into exist before the first one is sent. One that was there before and is gone took its pictures with it.
    if (display.photoNames && Object.keys(display.photoNames).length > 0) {
      const full = await this.core.ensureFolder(this.core.partSpec(caseId, 'full'));
      const thumb = await this.core.ensureFolder(this.core.partSpec(caseId, 'thumb'));
      if (hint?.hadPictures && (full.made || thumb.made)) recreated = true;
      if (this.env.recreated.delete(caseId)) recreated = true;
    }
    return { folderId: r.id, recreated };
  }

  async putCase(caseId: string, caseJson: string, meta: { updatedAt: number }, hint?: { folderId?: string | null; expectPhotos?: readonly { id: string; fileId: string | null }[] }, display?: CaseDisplay): Promise<PutCaseResult> {
    const folderId = (await this.prepare(caseId, display, hint?.folderId, false)).id;
    const fileId = await this.upsert({
      key: `casefile:${caseId}`,
      ident: { cc: 'case', caseId },
      props: { updatedAt: String(meta.updatedAt), deleted: '0' },
      name: 'case.json',
      mime: 'application/json',
      content: caseJson,
      parent: this.core.backupSpec(caseId),
    });
    const stale = new Set<string>();
    // The pictures' names and "are they really there" are checked against Drive's listing. When the pictures are the same ones (same names, same sizes) as when that was
    // last done, less than 3 minutes ago, a text edit does not repeat it: it is one request, the case file itself.
    const photoKey = display?.photoNames ? JSON.stringify([display.photoNames, display.photoFacts ?? null]) : null;
    const seen = this.env.photosVerified.get(caseId);
    const checkedLately = photoKey !== null && seen?.key === photoKey && this.env.now() - seen.at < ALIVE_MS;
    const present = display?.photoNames && !checkedLately ? await this.core.syncPhotoNames(caseId, display.photoNames, display.photoFacts, stale) : null;
    // Pictures the device believes were stored earlier but whose files are gone (deleted by hand, or binned): they must be sent again.
    const missing = present && hint?.expectPhotos?.length ? await this.confirmMissing(caseId, hint.expectPhotos, present, stale) : [];
    if (photoKey !== null && !checkedLately) {
      if (missing.length === 0 && stale.size === 0) this.env.photosVerified.set(caseId, { key: photoKey, at: this.env.now() });
      else this.env.photosVerified.delete(caseId);
    }
    // The folder may have been recreated while the file was written (a stale remembered folder).
    return { folderId: (await this.cache.get(`casedir:${caseId}`)) ?? folderId, fileId, recreated: this.env.recreated.delete(caseId), missing };
  }

  /**
   * Which of the pictures the device believes are stored are really gone. A search is not proof (it lags behind a fresh upload): a picture
   * the listing does not show is confirmed by reading its remembered file id, which is strongly consistent: gone or in the bin = missing,
   * anything else = there. A thumbnail with no remembered id cannot be confirmed and counts as there.
   */
  private async confirmMissing(caseId: string, expected: readonly { id: string; fileId: string | null }[], fullListed: Set<string>, stale: Set<string> = new Set()): Promise<string[]> {
    const thumbs = new Set((await this.core.listAll({ cc: 'thumb', caseId }, 'id,appProperties')).map((f) => f.appProperties?.photoId ?? ''));
    const missing: string[] = [];
    const is = async (id: string | null | undefined, cc: string, photoId: string) => {
      const item = id ? await this.core.get(id) : null;
      return !!item && item.appProperties?.cc === cc && item.appProperties.caseId === caseId && item.appProperties.photoId === photoId;
    };
    for (const e of expected) {
      if (stale.has(e.id)) {
        missing.push(e.id);
        continue;
      }
      const fullOk = fullListed.has(e.id) || (e.fileId ? await is(e.fileId, 'photo', e.id) : true);
      const thumbId = thumbs.has(e.id) ? null : await this.cache.get(`thumb:${e.id}`);
      const thumbOk = thumbs.has(e.id) || !thumbId || (await is(thumbId, 'thumb', e.id));
      if (!fullOk || !thumbOk) missing.push(e.id);
    }
    return missing;
  }

  async confirmCaseFiles(caseIds: string[]): Promise<{ gone: string[]; unsure: string[] }> {
    const gone: string[] = [];
    const unsure: string[] = [];
    for (const id of caseIds) {
      const known = await this.cache.get(`casefile:${id}`);
      if (!known) {
        unsure.push(id); // nothing remembered to read: a search that did not show it may only be late
        continue;
      }
      const item = await this.core.get(known);
      if (!item || item.appProperties?.cc !== 'case' || item.appProperties.caseId !== id) gone.push(id);
    }
    return { gone, unsure };
  }

  async getCase(caseId: string): Promise<unknown | null> {
    const res = await this.download(`casefile:${caseId}`, { cc: 'case', caseId });
    return res ? ((await res.json()) as unknown) : null;
  }

  async getCaseKnown(caseId: string): Promise<unknown | null> {
    const key = `casefile:${caseId}`;
    const id = await this.cache.get(key);
    if (!id) return null;
    try {
      const res = await this.core.send(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
      return (await res.json()) as unknown;
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      // The remembered file is gone: forget the id; the full look lists and finds the real one.
      await this.cache.delete(key);
      return null;
    }
  }

  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, mime: string, hint?: { fileId?: string | null }, display?: PhotoDisplay): Promise<PutPhotoResult> {
    const kind = PART[part].kind;
    const readable = part === 'full' && display?.name ? display.name : null;
    const ext = part === 'thumb' ? 'jpg' : photoExtension(mime);
    let fileId: string;
    try {
      fileId = await this.upsert({
        key: `${kind}:${photoId}`,
        hint: part === 'full' ? hint?.fileId : undefined,
        ident: { cc: kind, caseId, photoId },
        // The content stamp (when this picture last changed): of two copies of one picture, the one with the later stamp is the real one.
        props: display?.stamp !== undefined ? { st: String(display.stamp) } : {},
        // The readable name and the tag of it are written when the file is made; a later re-upload leaves the name to the rename that respects the dentist's own.
        createProps: readable ? { nm: nameTag(readable) } : undefined,
        name: readable ? `${readable}.${ext}` : `${photoId}.${ext}`,
        mime,
        content: blob,
        parent: this.core.partSpec(caseId, part),
      });
    } catch (e) {
      // An upload whose body cannot be read fails like a lost connection; say what it really is, so the backup waits for the pictures and not for the internet.
      if (e instanceof Offline && !(await canRead(blob))) throw new PicturesUnreadable('This picture cannot be read on this device.');
      throw e;
    }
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
      // EVERY file of this picture: the real one, a twin a second device made, and the older copies kept aside (it is one patient picture).
      for (const f of await this.core.listAll({ cc: kind, caseId, photoId }, 'id')) await this.core.deleteFile(f.id);
      for (const o of await this.core.listAll({ cc: 'superseded', caseId, photoId }, 'id,appProperties')) if (o.appProperties?.was === kind) await this.core.deleteFile(o.id);
      await this.cache.delete(`${kind}:${photoId}`);
    }
  }

  async markDeleted(caseId: string, at: number, opts: { trashFolder?: boolean } = {}): Promise<void> {
    // The patient data is replaced by a small note, in EVERY copy of the case file: a case deleted for good must not linger in the
    // backup. The note lives in "App data > deleted" (found by its tags like everything else).
    const stub = JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at });
    const props = { cc: 'case', caseId, updatedAt: String(at), deleted: '1' };
    const meta = { name: 'case.json', mimeType: 'application/json', appProperties: props };
    const dirId = await this.core.folderId(DELETED);
    const key = `casefile:${caseId}`;
    const files = await this.core.listAll({ cc: 'case', caseId }, 'id,parents');
    // The remembered file counts even when a lagging search does not list it yet.
    const cachedId = await this.cache.get(key);
    if (cachedId && !files.some((f) => f.id === cachedId)) {
      const item = await this.core.get(cachedId);
      if (item?.appProperties?.cc === 'case') files.push(item);
    }
    // Older copies of the case file (kept when two devices wrote it) become the note too; older copies of pictures are deleted.
    for (const o of await this.core.listAll({ cc: 'superseded', caseId }, 'id,appProperties')) {
      const was = o.appProperties?.was;
      if (was === 'case') await this.core.patchContent(o.id, { mimeType: 'application/json', appProperties: { updatedAt: String(at), deleted: '1' } }, stub, 'application/json');
      else if (was === 'photo' || was === 'thumb' || was === 'orig') await this.core.deleteFile(o.id);
    }
    let first: string | null = null;
    for (const f of files) {
      const here = f.parents ?? [];
      const move = here.length === 1 && here[0] === dirId ? undefined : { add: dirId, remove: here };
      if (await this.patchFile(f.id, meta, stub, 'application/json', move)) {
        if (first === null) first = f.id;
        // A second copy of the case file (two devices made one each) is the note too, and is kept as an older copy.
        else await this.core.supersede({ ...f, name: 'case.json' }, dirId);
      }
    }
    if (first === null) {
      const { body, contentType } = multipart({ ...meta, parents: [dirId] }, stub, 'application/json');
      const res = await this.core.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
      first = await this.core.idOf(res);
    }
    await this.cache.set(key, first);
    // The app's own backup folder is retired (it goes to the bin later, once only empty internal folders are left). The patient's folder
    // and Photos stay: exported files and anything the dentist added by hand live there. Only when the dentist chose it is the patient's folder binned.
    const dir = await this.core.retireBackupFolders(caseId);
    if (opts.trashFolder && dir) await this.core.trash(dir.id);
    for (const k of ['backupdir', 'thumbsdir', 'originalsdir']) await this.cache.delete(`${k}:${caseId}`);
    if (opts.trashFolder) for (const k of ['casedir', 'photosdir']) await this.cache.delete(`${k}:${caseId}`);
    this.env.recent.delete(caseId);
  }

  async putLibrary(json: string): Promise<void> {
    await this.upsert({ key: 'library', ident: { cc: 'library' }, props: {}, name: 'library.json', mime: 'application/json', content: json, parent: APPDATA });
  }

  async getLibrary(): Promise<unknown | null> {
    const res = await this.download('library', { cc: 'library' });
    return res ? ((await res.json()) as unknown) : null;
  }

  /* ---- change notes: catch-up segments ---- */

  async putNoteSegment(seg: { d: string; first: number; last: number }, json: string): Promise<void> {
    const props = { cc: 'notes', dev: seg.d, first: String(seg.first), last: String(seg.last) };
    const made = await this.core.withFolder(
      SYNC,
      async (parentId) => {
        const { body, contentType } = multipart({ mimeType: 'application/json', appProperties: props, name: `${seg.d}-${seg.first}-${seg.last}.ccn`, parents: [parentId] }, json, 'application/json');
        const res = await this.core.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,trashed`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
        return (await res.json().catch(() => null)) as { id?: string; trashed?: boolean } | null;
      },
      (r) => r?.trashed === true,
    );
    if (!made?.id) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
  }

  async listNoteSegments(): Promise<Array<{ d: string; first: number; last: number; fileId: string; at: number }>> {
    const out: Array<{ d: string; first: number; last: number; fileId: string; at: number }> = [];
    for (const f of await this.core.listAll({ cc: 'notes' }, withTimes('id,appProperties'))) {
      const p = f.appProperties ?? {};
      const first = Number(p.first);
      const last = Number(p.last);
      if (!p.dev || !Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first) continue;
      out.push({ d: p.dev, first, last, fileId: f.id, at: Date.parse(f.createdTime ?? '') || 0 });
    }
    return out;
  }

  async getNoteSegment(fileId: string): Promise<unknown | null> {
    return this.core.readJson(fileId);
  }

  async deleteNoteSegments(fileIds: readonly string[]): Promise<void> {
    for (const id of fileIds) await this.core.deleteFile(id);
  }

  tidy(deps: TidyDeps): Promise<TidyResult> {
    // Gently: the tidy-up is many small writes, so they are spaced out, and a rate limit is waited out (its Retry-After honoured) instead of ending the call.
    const core = new DriveCore(this.env, { signal: this.deps.signal });
    this.env.writeGapMs = TIDY_WRITE_GAP_MS;
    return tidyDrive(core, deps, this.deps.retireMs ?? RETIRE_MS).finally(() => {
      this.env.writeGapMs = 0;
    });
  }

  /* ---- ExportProvider: the dentist's exported files ---- */

  /** The file to replace: remembered ids first, then a search on its tags (the newest of them). Null when there is none (or the dentist chose to keep both). */
  private async exportTarget(core: DriveCore, req: SaveExportRequest): Promise<DriveItem | null> {
    if (req.keepBoth) return null;
    const key = `export:${req.caseId}:${req.format}`;
    const remembered = [req.replaceFileId, await this.cache.get(key)].filter((x, i, all): x is string => !!x && all.indexOf(x) === i);
    for (const id of remembered) {
      const item = await core.get(id);
      // Only a file of this very export can be replaced, whatever id was remembered.
      if (item && item.appProperties?.cc === 'export' && item.appProperties.caseId === req.caseId) return item;
    }
    await this.cache.delete(key);
    return core.findFile({ cc: 'export', caseId: req.caseId, format: req.format }, 'id,name,parents,appProperties');
  }

  async saveExport(req: SaveExportRequest): Promise<SaveExportResult> {
    const signal = mergeSignals(this.deps.signal, req.signal);
    if (signal?.aborted) throw new Cancelled('Cancelled.');
    const core = this.retrying(signal);
    const { blob } = req;
    const total = blob.size;
    req.onProgress?.(0, total);

    // The same folder the backup uses (one code path): made, renamed with the patient and moved with the specialty as needed.
    const home = async (): Promise<DriveItem> => {
      try {
        return await core.ensureCaseDir(req.caseId, req.display);
      } catch (e) {
        // The CaseCapture folder was deleted since the backup last looked: the export makes it again (the backup is told it is new and sends everything again).
        if (!(e instanceof RootGone)) throw e;
        return core.ensureCaseDir(req.caseId, req.display);
      }
    };
    let folder = await home();
    let target = await this.exportTarget(core, req);
    const tag = nameTag(req.display.folderName);
    // The tag of the name last applied: a file the dentist renamed by hand keeps their name when it is replaced (until the patient is renamed).
    const applyName = !target || target.appProperties?.nm !== tag;
    const meta = {
      ...(req.keepBoth || applyName ? { name: req.fileName } : {}),
      mimeType: req.mime,
      appProperties: { cc: req.keepBoth ? 'exportcopy' : 'export', caseId: req.caseId, format: req.format, ...(req.keepBoth ? {} : { nm: tag }) },
    };
    // An export an older app version left in the old exports folder comes into the patient's folder when it is replaced.
    let moveQuery = '';
    if (target?.parents?.[0] && !target.parents.includes(folder.id) && (await core.get(target.parents[0]))?.appProperties?.cc === 'exportdir') {
      moveQuery = `&addParents=${encodeURIComponent(folder.id)}&removeParents=${encodeURIComponent(target.parents.join(','))}`;
    }
    const fields = encodeURIComponent('id,webViewLink,parents,trashed');
    const resumable = total > (this.deps.resumableThreshold ?? RESUMABLE_THRESHOLD);

    let file: DriveItem | null = null;
    for (let attempt = 0; !file; attempt++) {
      const update = target !== null;
      const base = update ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(target!.id)}` : `${DRIVE_UPLOAD}/files`;
      const method = update ? 'PATCH' : 'POST';
      const body = update ? meta : { ...meta, parents: [folder.id] };
      try {
        file = resumable
          ? await this.resumableUpload(core, `${base}?uploadType=resumable&fields=${fields}${update ? moveQuery : ''}`, method, body, blob, req.mime, req.onProgress, signal)
          : await this.multipartUpload(core, `${base}?uploadType=multipart&fields=${fields}${update ? moveQuery : ''}`, method, body, blob, req.mime);
        // The file sat in a folder that went to the bin (a retired twin): it is in the bin too, so a new one is made in the right folder.
        if (file.trashed) {
          if (attempt >= 2) throw new ServerError('Google Drive kept the file in the bin.', 502);
          file = null;
          target = null;
          // The patient's folder (or one above it) is in the bin: it is not trusted any more, the folders are found or made again.
          this.env.alive.delete(folder.id);
          await this.cache.delete(`casedir:${req.caseId}`);
          await core.forgetCaseFolders(req.caseId);
          folder = await home();
        }
      } catch (e) {
        if (!(e instanceof NotFound) || attempt >= 2) throw e;
        if (update) {
          // The file was deleted since it was looked up: make a new one.
          target = null;
        } else {
          // The patient's folder was deleted since it was looked up: make it again.
          await this.cache.delete(`casedir:${req.caseId}`);
          folder = await home();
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

  async getCaseFolder(caseId: string): Promise<{ id: string; link: string } | null> {
    const folder = await this.retrying(this.deps.signal).liveItem(`casedir:${caseId}`, { cc: 'casedir', caseId });
    return folder ? { id: folder.id, link: folder.webViewLink ?? folderLink(folder.id) } : null;
  }

  async listExports(caseId: string): Promise<DriveExportFile[]> {
    const core = this.retrying(this.deps.signal);
    const fields = 'id,name,size,webViewLink,appProperties,createdTime,modifiedTime';
    const out: DriveExportFile[] = [];
    // The main files carry `cc: export`, the "keep both" copies `cc: exportcopy` (both tagged with the case).
    for (const cc of ['export', 'exportcopy'] as const) {
      for (const f of await core.listAll({ cc, caseId }, fields)) {
        const format = f.appProperties?.format;
        if (format !== 'pptx' && format !== 'pdf' && format !== 'html') continue;
        const time = Date.parse(f.modifiedTime ?? f.createdTime ?? '');
        const size = Number(f.size);
        out.push({
          fileId: f.id,
          name: f.name ?? '',
          format,
          copy: cc === 'exportcopy',
          modifiedAt: Number.isFinite(time) ? time : 0,
          size: f.size !== undefined && Number.isFinite(size) ? size : null,
          webViewLink: f.webViewLink ?? null,
        });
      }
    }
    return out.sort((a, b) => b.modifiedAt - a.modifiedAt || a.fileId.localeCompare(b.fileId));
  }

  async downloadExport(fileId: string): Promise<Blob> {
    const core = this.retrying(this.deps.signal);
    // Only a file an export of this app made can be downloaded through here, whatever id was asked for.
    const item = await core.get(fileId);
    const cc = item?.appProperties?.cc;
    if (!item || (cc !== 'export' && cc !== 'exportcopy')) throw new NotFound('That file is not in Google Drive.');
    const res = await core.send(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`);
    return res.blob();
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
        return await timedFetch(this.env, session, { method: 'PUT', headers, body }, signal, false);
      } catch (e) {
        // (Cancelled: the pass or the provider was stopped. Anything else, a time-out included, is a hiccup: Google is asked where the upload stands.)
        if (e instanceof Cancelled) throw e;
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
      const wait = backoffMs(failures, res ? retryAfterMs(res) : null);
      core.noteRetry('upload', res ? reasonOf(res.status, undefined, true) : 'no_connection', wait, failures + 1);
      await waitFor(this.env, wait, signal);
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

