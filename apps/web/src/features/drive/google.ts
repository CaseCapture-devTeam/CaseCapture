import {
  AuthExpired,
  Cancelled,
  DriveError,
  NotFound,
  Offline,
  QuotaExceeded,
  RateLimited,
  ServerError,
  type BackupProvider,
  type ExportProvider,
  type PhotoPart,
  type PutCaseResult,
  type PutPhotoResult,
  type RemoteCaseEntry,
  type SaveExportRequest,
  type SaveExportResult,
} from './provider';

/**
 * The backup provider for the dentist's own Google Drive, using plain `fetch` (no Google script is loaded). The only permission
 * asked for is `drive.file`: the app can see only the files and folders it created itself.
 *
 * Layout in Drive (nothing else is created; there is NO shared index file, the list of cases is a search on `appProperties`):
 *
 *   CaseCapture backup/                  appProperties { cc: 'root' }            (found by property, so it can be renamed or moved)
 *     library.json                       { cc: 'library' }
 *     cases/                             { cc: 'casesdir' }
 *       <caseId>/                        { cc: 'casedir', caseId }
 *         case.json                      { cc: 'case', caseId, updatedAt: '<ms>', deleted: '0' | '1' }
 *         photos/                        { cc: 'photosdir', caseId }
 *           <photoId>.<ext>              { cc: 'photo', caseId, photoId }
 *         thumbs/                        { cc: 'thumbsdir', caseId }
 *           <photoId>.jpg                { cc: 'thumb', caseId, photoId }
 *         originals/                     { cc: 'originalsdir', caseId }       (only for photos that were edited)
 *           <photoId>.<ext>              { cc: 'orig', caseId, photoId }
 *
 * Exported files (PowerPoint, PDF, web page) live in a SEPARATE folder, because the backup folder holds app data that must not
 * be rearranged:
 *
 *   CaseCapture exports/                 appProperties { cc: 'exportsroot' }
 *     <patient name - file no>/          { cc: 'exportdir', caseId, nm: <tag of the name last applied> }   (one per case)
 *       <Patient>_CaseCapture.pptx       { cc: 'export', caseId, format }        (saved again = a new version of this file)
 *       <Patient>_CaseCapture (date).pdf { cc: 'exportcopy', caseId, format }    ("Keep both": never replaced later)
 *
 * Writes never make duplicates: the id of an existing file is looked up (remembered ids first, then a search on
 * `appProperties`) and the file is updated in place; a file is created only when none exists.
 */

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const ROOT_FOLDER_NAME = 'CaseCapture backup';
export const EXPORTS_FOLDER_NAME = 'CaseCapture exports';
/** Files above this size are sent with a resumable upload (a session, then pieces); smaller ones in one request. */
export const RESUMABLE_THRESHOLD = 5 * 1024 * 1024;
/** One piece of a resumable upload. Google needs a multiple of 256 KiB (except the last piece). */
export const UPLOAD_CHUNK = 16 * 256 * 1024;
const MAX_ATTEMPTS = 5;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const PAGE_SIZE = 1000;

/** Where this device remembers Drive ids it has seen (so most writes need no search). Losing it only costs a search. */
export interface IdCache {
  get(key: string): Promise<string | undefined>;
  set(key: string, id: string): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryIdCache implements IdCache {
  readonly map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key);
  }
  async set(key: string, id: string) {
    this.map.set(key, id);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async clear() {
    this.map.clear();
  }
}

export interface GoogleDriveDeps {
  /** A valid access token (refreshed by the caller when it is about to expire). */
  getToken: () => Promise<string>;
  cache: IdCache;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Test hooks for exported files: how long to wait between retries, and where the resumable upload switches on. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  resumableThreshold?: number;
  chunkSize?: number;
}

/* ------------------------------ helpers ------------------------------ */

type Props = Record<string, string>;

interface FolderSpec {
  key: string;
  name: string;
  props: Props;
  parent: FolderSpec | null;
}

const ROOT: FolderSpec = { key: 'root', name: ROOT_FOLDER_NAME, props: { cc: 'root' }, parent: null };
const CASES: FolderSpec = { key: 'casesdir', name: 'cases', props: { cc: 'casesdir' }, parent: ROOT };
const caseDir = (caseId: string): FolderSpec => ({ key: `casedir:${caseId}`, name: caseId, props: { cc: 'casedir', caseId }, parent: CASES });
/** What each kind of picture is called in Drive: the kind written on the file, and the folder it lives in. */
const PART: Record<PhotoPart, { kind: 'photo' | 'thumb' | 'orig'; dir: string; folder: string }> = {
  full: { kind: 'photo', dir: 'photosdir', folder: 'photos' },
  thumb: { kind: 'thumb', dir: 'thumbsdir', folder: 'thumbs' },
  orig: { kind: 'orig', dir: 'originalsdir', folder: 'originals' },
};
const partDir = (caseId: string, part: PhotoPart): FolderSpec => ({
  key: `${PART[part].dir}:${caseId}`,
  name: PART[part].folder,
  props: { cc: PART[part].dir, caseId },
  parent: caseDir(caseId),
});

const quote = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** `appProperties has { key='cc' and value='case' } and ... and trashed = false` */
const query = (props: Props) =>
  [...Object.entries(props).map(([k, v]) => `appProperties has { key=${quote(k)} and value=${quote(v)} }`), 'trashed = false'].join(' and ');

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif' };
export const photoExtension = (mime: string): string => EXT[mime.toLowerCase()] ?? 'jpg';

/** `Retry-After` is a number of seconds or a date. */
function retryAfterMs(res: Response, now = Date.now()): number | null {
  const raw = res.headers.get('retry-after');
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'sharingRateLimitExceeded', 'quotaExceeded']);

/** Turn a failed Google answer into one of the typed errors (never includes the response body in the message). */
export async function mapHttpError(res: Response): Promise<DriveError> {
  const status = res.status;
  if (status === 401) return new AuthExpired('Google no longer accepts the sign-in.');
  if (status === 404) return new NotFound('Not found in Google Drive.');
  if (status === 429) return new RateLimited('Google asked to slow down.', retryAfterMs(res));
  if (status === 403) {
    let reason = '';
    try {
      const body = (await res.json()) as { error?: { errors?: { reason?: string }[]; status?: string; details?: { reason?: string }[] } };
      reason = body.error?.errors?.[0]?.reason ?? body.error?.details?.[0]?.reason ?? body.error?.status ?? '';
    } catch {
      /* no usable body */
    }
    if (reason === 'storageQuotaExceeded') return new QuotaExceeded('Google Drive is full.');
    if (RATE_REASONS.has(reason) || reason === 'RESOURCE_EXHAUSTED') return new RateLimited('Google asked to slow down.', retryAfterMs(res));
    if (reason === 'insufficientPermissions' || reason === 'authError' || reason === 'PERMISSION_DENIED' || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') {
      return new AuthExpired('Google Drive access was withdrawn.');
    }
    return new ServerError('Google refused the request.', 403);
  }
  return new ServerError(`Google Drive answered with an error (${status}).`, status);
}

function multipart(meta: unknown, media: Blob | string, mime: string): { body: Blob; contentType: string } {
  const boundary = `cc${crypto.randomUUID().replace(/-/g, '')}`;
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`;
  return { body: new Blob([head, media, `\r\n--${boundary}--`]), contentType: `multipart/related; boundary=${boundary}` };
}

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
  private readonly cache: IdCache;
  private readonly doFetch: typeof fetch;

  constructor(private readonly deps: GoogleDriveDeps) {
    this.cache = deps.cache;
    this.doFetch = deps.fetch ?? ((...a) => fetch(...a));
  }

  /* ---- low level ---- */

  private async send(url: string, init: RequestInit = {}, signal: AbortSignal | undefined = this.deps.signal): Promise<Response> {
    const token = await this.deps.getToken();
    let res: Response;
    try {
      res = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, signal });
    } catch {
      if (signal?.aborted) throw new Cancelled('Cancelled.');
      throw new Offline('Google Drive could not be reached.');
    }
    if (!res.ok) throw await mapHttpError(res);
    return res;
  }

  private async list(props: Props, fields: string, pageToken?: string, pageSize = PAGE_SIZE): Promise<{ files: { id: string; appProperties?: Props }[]; next?: string }> {
    const params = new URLSearchParams({ q: query(props), fields: `nextPageToken,files(${fields})`, pageSize: String(pageSize), spaces: 'drive', orderBy: 'createdTime' });
    if (pageToken) params.set('pageToken', pageToken);
    const body = (await (await this.send(`${DRIVE_API}/files?${params}`)).json()) as { files?: { id: string; appProperties?: Props }[]; nextPageToken?: string };
    return { files: body.files ?? [], next: body.nextPageToken };
  }

  /** The oldest live file with these properties, or null. */
  private async findOne(props: Props): Promise<string | null> {
    const { files } = await this.list(props, 'id', undefined, 10);
    return files[0]?.id ?? null;
  }

  private async createFolder(spec: FolderSpec, parentId: string | null): Promise<string> {
    const meta = { name: spec.name, mimeType: FOLDER_MIME, appProperties: spec.props, ...(parentId ? { parents: [parentId] } : {}) };
    const res = await this.send(`${DRIVE_API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
    return await this.idOf(res);
  }

  private async idOf(res: Response): Promise<string> {
    const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !id) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    return id;
  }

  /** The folder's id: remembered, else found by its properties, else created (with its parents). A remembered id that no longer exists is caught where it is used (`withFolder`). */
  private async folder(spec: FolderSpec): Promise<string> {
    const known = await this.cache.get(spec.key);
    if (known) return known;
    const found = await this.findOne(spec.props);
    const id = found ?? (spec.parent ? await this.withFolder(spec.parent, (pid) => this.createFolder(spec, pid)) : await this.createFolder(spec, null));
    await this.cache.set(spec.key, id);
    return id;
  }

  /** Runs `fn` inside a folder; when the remembered folder turns out to be gone, forgets it, finds or makes it again and retries once. */
  private async withFolder<T>(spec: FolderSpec, fn: (folderId: string) => Promise<T>): Promise<T> {
    const id = await this.folder(spec);
    try {
      return await fn(id);
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      await this.cache.delete(spec.key);
      return fn(await this.folder(spec));
    }
  }

  /** Writes a file's content and details in place. False when the file does not exist (or is in the trash). */
  private async patchFile(id: string, meta: unknown, media: Blob | string, mime: string): Promise<boolean> {
    const { body, contentType } = multipart(meta, media, mime);
    try {
      const res = await this.send(`${DRIVE_UPLOAD}/files/${encodeURIComponent(id)}?uploadType=multipart&fields=id,trashed`, { method: 'PATCH', headers: { 'Content-Type': contentType }, body });
      return !((await res.json()) as { trashed?: boolean }).trashed;
    } catch (e) {
      if (e instanceof NotFound) return false;
      throw e;
    }
  }

  /** Create-or-update one file (see the class comment): never a duplicate. */
  private async upsert(o: { key: string; hint?: string | null; /** What identifies the file (searched for): never changes. */ ident: Props; /** What is written on it: may change on every write. */ props: Props; name: string; mime: string; content: Blob | string; parent: FolderSpec }): Promise<string> {
    const meta = { name: o.name, mimeType: o.mime, appProperties: o.props };
    const cached = (await this.cache.get(o.key)) ?? o.hint ?? undefined;
    if (cached) {
      if (await this.patchFile(cached, meta, o.content, o.mime)) {
        await this.cache.set(o.key, cached);
        return cached;
      }
      await this.cache.delete(o.key);
    }
    const found = await this.findOne(o.ident);
    if (found && found !== cached && (await this.patchFile(found, meta, o.content, o.mime))) {
      await this.cache.set(o.key, found);
      return found;
    }
    const id = await this.withFolder(o.parent, async (parentId) => {
      const { body, contentType } = multipart({ ...meta, parents: [parentId] }, o.content, o.mime);
      const res = await this.send(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
      return this.idOf(res);
    });
    await this.cache.set(o.key, id);
    return id;
  }

  /** The id of an existing file: remembered, else found. Null when there is none. */
  private async locate(key: string, props: Props): Promise<string | null> {
    const known = await this.cache.get(key);
    if (known) return known;
    const found = await this.findOne(props);
    if (found) await this.cache.set(key, found);
    return found;
  }

  /** Downloads a file's content; a remembered id that is gone is replaced by a search once. */
  private async download(key: string, props: Props): Promise<Response | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = await this.locate(key, props);
      if (!id) return null;
      try {
        return await this.send(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
      } catch (e) {
        if (!(e instanceof NotFound)) throw e;
        await this.cache.delete(key);
      }
    }
    return null;
  }

  /* ---- BackupProvider ---- */

  async ensureRoot(): Promise<{ id: string; created: boolean }> {
    const known = await this.cache.get(ROOT.key);
    if (known) {
      try {
        const res = await this.send(`${DRIVE_API}/files/${encodeURIComponent(known)}?fields=id,trashed`);
        if (!((await res.json()) as { trashed?: boolean }).trashed) return { id: known, created: false };
      } catch (e) {
        if (!(e instanceof NotFound)) throw e;
      }
      // Everything remembered below the folder is gone with it.
      await this.cache.clear();
    }
    const found = await this.findOne(ROOT.props);
    if (found) {
      await this.cache.set(ROOT.key, found);
      return { id: found, created: false };
    }
    const id = await this.createFolder(ROOT, null);
    await this.cache.set(ROOT.key, id);
    return { id, created: true };
  }

  async *listCases(): AsyncIterable<RemoteCaseEntry> {
    const newest = new Map<string, RemoteCaseEntry>();
    let token: string | undefined;
    do {
      const page = await this.list({ cc: 'case' }, 'id,appProperties', token);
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
    let token: string | undefined;
    do {
      const page = await this.list({ cc: kind, caseId }, 'id,appProperties', token);
      for (const f of page.files) {
        const photoId = f.appProperties?.photoId;
        // The oldest file wins, like a single lookup would (`findOne`).
        if (photoId && !found.has(photoId)) found.set(photoId, f.id);
      }
      token = page.next;
    } while (token);
    for (const [photoId, id] of found) await this.cache.set(`${kind}:${photoId}`, id);
    return found;
  }

  async putCase(caseId: string, caseJson: string, meta: { updatedAt: number }, hint?: { folderId?: string | null }): Promise<PutCaseResult> {
    const dir = caseDir(caseId);
    if (hint?.folderId && !(await this.cache.get(dir.key))) await this.cache.set(dir.key, hint.folderId);
    const folderId = await this.folder(dir);
    const fileId = await this.upsert({
      key: `casefile:${caseId}`,
      ident: { cc: 'case', caseId },
      props: { cc: 'case', caseId, updatedAt: String(meta.updatedAt), deleted: '0' },
      name: 'case.json',
      mime: 'application/json',
      content: caseJson,
      parent: dir,
    });
    // The folder may have been recreated while the file was written (a stale remembered folder).
    return { folderId: (await this.cache.get(dir.key)) ?? folderId, fileId };
  }

  async getCase(caseId: string): Promise<unknown | null> {
    const res = await this.download(`casefile:${caseId}`, { cc: 'case', caseId });
    return res ? ((await res.json()) as unknown) : null;
  }

  async putPhoto(caseId: string, photoId: string, part: PhotoPart, blob: Blob, mime: string, hint?: { fileId?: string | null }): Promise<PutPhotoResult> {
    const kind = PART[part].kind;
    const fileId = await this.upsert({
      key: `${kind}:${photoId}`,
      hint: part === 'full' ? hint?.fileId : undefined,
      ident: { cc: kind, caseId, photoId },
      props: { cc: kind, caseId, photoId },
      name: part === 'thumb' ? `${photoId}.jpg` : `${photoId}.${photoExtension(mime)}`,
      mime,
      content: blob,
      parent: partDir(caseId, part),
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
          await this.send(`${DRIVE_API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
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
    // The patient data is replaced by a small note: a case deleted for good must not linger in the backup.
    const stub = JSON.stringify({ formatVersion: 1, kind: 'deleted', caseId, deletedAt: at });
    await this.upsert({
      key: `casefile:${caseId}`,
      ident: { cc: 'case', caseId },
      props: { cc: 'case', caseId, updatedAt: String(at), deleted: '1' },
      name: 'case.json',
      mime: 'application/json',
      content: stub,
      parent: caseDir(caseId),
    });
  }

  async putLibrary(json: string): Promise<void> {
    await this.upsert({ key: 'library', ident: { cc: 'library' }, props: { cc: 'library' }, name: 'library.json', mime: 'application/json', content: json, parent: ROOT });
  }

  async getLibrary(): Promise<unknown | null> {
    const res = await this.download('library', { cc: 'library' });
    return res ? ((await res.json()) as unknown) : null;
  }
  /* ---- ExportProvider: the dentist's exported files ---- */

  /** Waits (rejects with `Cancelled` when the signal fires). */
  private wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (this.deps.sleep) return this.deps.sleep(ms, signal);
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Cancelled('Cancelled.'));
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Cancelled('Cancelled.'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** `send`, but a rate-limit answer or a Google hiccup (5xx) is waited out and tried again (up to four more times). */
  private async xsend(url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.send(url, init, signal);
      } catch (e) {
        const retryable = e instanceof RateLimited || (e instanceof ServerError && e.status >= 500);
        if (!retryable || attempt >= MAX_ATTEMPTS) throw e;
        await this.wait(backoffMs(attempt, e instanceof RateLimited ? e.retryAfterMs : null), signal);
      }
    }
  }

  private async xjson<T>(url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<T> {
    const res = await this.xsend(url, init, signal);
    const body = (await res.json().catch(() => null)) as T | null;
    if (!body) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    return body;
  }

  private async xlist(props: Props, fields: string, signal: AbortSignal | undefined, o: { order?: string; pageSize?: number } = {}): Promise<DriveItem[]> {
    const out: DriveItem[] = [];
    let token: string | undefined;
    do {
      const params = new URLSearchParams({ q: query(props), fields: `nextPageToken,files(${fields})`, pageSize: String(o.pageSize ?? PAGE_SIZE), spaces: 'drive', orderBy: o.order ?? 'createdTime' });
      if (token) params.set('pageToken', token);
      const body = await this.xjson<{ files?: DriveItem[]; nextPageToken?: string }>(`${DRIVE_API}/files?${params}`, {}, signal);
      out.push(...(body.files ?? []));
      token = o.pageSize ? undefined : body.nextPageToken;
    } while (token);
    return out;
  }

  /** A file or folder by id: null when it does not exist or is in the trash (a folder in the trash puts what is inside there too). */
  private async xget(id: string, signal: AbortSignal | undefined): Promise<DriveItem | null> {
    try {
      const item = await this.xjson<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(ITEM_FIELDS)}`, {}, signal);
      return item.trashed ? null : item;
    } catch (e) {
      if (e instanceof NotFound) return null;
      throw e;
    }
  }

  /** A folder: the remembered id when it is still there, else the oldest live folder with these tags (wherever the dentist moved it), else null. */
  private async liveFolder(key: string, props: Props, signal: AbortSignal | undefined): Promise<DriveItem | null> {
    const known = await this.cache.get(key);
    if (known) {
      const item = await this.xget(known, signal);
      if (item) return item;
      await this.cache.delete(key);
    }
    const [found] = await this.xlist(props, ITEM_FIELDS, signal, { pageSize: 10 });
    if (found) await this.cache.set(key, found.id);
    return found ?? null;
  }

  private async newFolder(name: string, props: Props, parentId: string | null, signal: AbortSignal | undefined): Promise<DriveItem> {
    const meta = { name, mimeType: FOLDER_MIME, appProperties: props, ...(parentId ? { parents: [parentId] } : {}) };
    return this.xjson<DriveItem>(`${DRIVE_API}/files?fields=${encodeURIComponent(ITEM_FIELDS)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) }, signal);
  }

  private async exportsRoot(signal: AbortSignal | undefined): Promise<string> {
    const found = await this.liveFolder('exportsroot', { cc: 'exportsroot' }, signal);
    if (found) return found.id;
    const made = await this.newFolder(EXPORTS_FOLDER_NAME, { cc: 'exportsroot' }, null, signal);
    await this.cache.set('exportsroot', made.id);
    return made.id;
  }

  /** The folder name to use: `wanted`, unless another case's folder already has it (then a short piece of this case's id is added). */
  private async freeFolderName(wanted: string, caseId: string, signal: AbortSignal | undefined): Promise<string> {
    const others = (await this.xlist({ cc: 'exportdir' }, 'id,name,appProperties', signal)).filter((f) => f.appProperties?.caseId !== caseId);
    const taken = new Set(others.map((f) => (f.name ?? '').toLowerCase()));
    if (!taken.has(wanted.toLowerCase())) return wanted;
    for (const len of [4, 8, 12]) {
      const candidate = `${wanted} (${caseId.slice(0, len)})`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `${wanted} (${caseId})`;
  }

  /** The patient's folder: found again (and renamed when the patient was), or created inside "CaseCapture exports". */
  private async patientFolder(caseId: string, wanted: string, signal: AbortSignal | undefined): Promise<DriveItem> {
    const key = `exportdir:${caseId}`;
    const tag = nameTag(wanted);
    const existing = await this.liveFolder(key, { cc: 'exportdir', caseId }, signal);
    if (existing) {
      // The name is only touched when the patient's name changed: a folder the dentist renamed in Drive keeps their name.
      if (existing.appProperties?.nm === tag) return existing;
      const name = await this.freeFolderName(wanted, caseId, signal);
      const renamed = await this.xjson<DriveItem>(
        `${DRIVE_API}/files/${encodeURIComponent(existing.id)}?fields=${encodeURIComponent(ITEM_FIELDS)}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, appProperties: { nm: tag } }) },
        signal,
      );
      return { ...existing, ...renamed };
    }
    const rootId = await this.exportsRoot(signal);
    const name = await this.freeFolderName(wanted, caseId, signal);
    const made = await this.newFolder(name, { cc: 'exportdir', caseId, nm: tag }, rootId, signal);
    await this.cache.set(key, made.id);
    return made;
  }

  /** The file to replace: remembered ids first, then a search on its tags. Null when there is none (or the dentist chose to keep both). */
  private async exportTarget(req: SaveExportRequest, signal: AbortSignal | undefined): Promise<string | null> {
    if (req.keepBoth) return null;
    const key = `export:${req.caseId}:${req.format}`;
    const remembered = [req.replaceFileId, await this.cache.get(key)].filter((x, i, all): x is string => !!x && all.indexOf(x) === i);
    for (const id of remembered) {
      const item = await this.xget(id, signal);
      // Only a file of this very export can be replaced, whatever id was remembered.
      if (item && item.appProperties?.cc === 'export' && item.appProperties.caseId === req.caseId) return id;
    }
    await this.cache.delete(key);
    const [found] = await this.xlist({ cc: 'export', caseId: req.caseId, format: req.format }, 'id', signal, { order: 'createdTime desc', pageSize: 10 });
    return found?.id ?? null;
  }

  async saveExport(req: SaveExportRequest): Promise<SaveExportResult> {
    const signal = mergeSignals(this.deps.signal, req.signal);
    if (signal?.aborted) throw new Cancelled('Cancelled.');
    const { blob } = req;
    const total = blob.size;
    req.onProgress?.(0, total);

    let folder = await this.patientFolder(req.caseId, req.patientFolderName, signal);
    let target = await this.exportTarget(req, signal);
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
          ? await this.resumableUpload(`${base}?uploadType=resumable&fields=${fields}`, method, body, blob, req.mime, req.onProgress, signal)
          : await this.multipartUpload(`${base}?uploadType=multipart&fields=${fields}`, method, body, blob, req.mime, signal);
      } catch (e) {
        if (!(e instanceof NotFound) || attempt >= 2) throw e;
        if (update) {
          // The file was deleted since it was looked up: make a new one.
          target = null;
        } else {
          // The patient's folder was deleted since it was looked up: make it again.
          await this.cache.delete(`exportdir:${req.caseId}`);
          folder = await this.patientFolder(req.caseId, req.patientFolderName, signal);
        }
      }
    }
    // A "keep both" copy is never the one replaced later: only the main file's id is remembered.
    const key = `export:${req.caseId}:${req.format}`;
    if (!req.keepBoth || !(await this.cache.get(key))) await this.cache.set(key, file.id);
    req.onProgress?.(total, total);
    return {
      fileId: file.id,
      folderId: folder.id,
      folderLink: folder.webViewLink ?? folderLink(folder.id),
      webViewLink: file.webViewLink ?? null,
      rootFolderId: (await this.cache.get('exportsroot')) ?? folder.parents?.[0] ?? null,
    };
  }

  async getExportFolderLink(caseId: string): Promise<string | null> {
    const folder = await this.liveFolder(`exportdir:${caseId}`, { cc: 'exportdir', caseId }, this.deps.signal);
    return folder ? (folder.webViewLink ?? folderLink(folder.id)) : null;
  }

  /** Small files: the details and the content in one request. */
  private async multipartUpload(url: string, method: string, meta: unknown, blob: Blob, mime: string, signal: AbortSignal | undefined): Promise<DriveItem> {
    const { body, contentType } = multipart(meta, blob, mime);
    return this.xjson<DriveItem>(url, { method, headers: { 'Content-Type': contentType }, body }, signal);
  }

  /**
   * Big files: ONE request opens an upload session (the details go in it), then the content follows in pieces of `UPLOAD_CHUNK`
   * bytes. A piece that fails (network, Google hiccup, rate limit) is not sent blindly again: Google is asked how much it has,
   * and the upload carries on from there. A session Google has forgotten is opened once more (from the start).
   */
  private async resumableUpload(url: string, method: string, meta: unknown, blob: Blob, mime: string, onProgress: SaveExportRequest['onProgress'], signal: AbortSignal | undefined): Promise<DriveItem> {
    const total = blob.size;
    const chunk = this.deps.chunkSize ?? UPLOAD_CHUNK;
    const open = async (): Promise<string> => {
      const res = await this.xsend(
        url,
        { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(total) }, body: JSON.stringify(meta) },
        signal,
      );
      const location = res.headers.get('Location');
      if (!location) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
      return location;
    };
    // A request to the session address. It carries its own permission: no sign-in token (which could expire during a long upload).
    const put = async (session: string, headers: Record<string, string>, body?: Blob): Promise<Response | null> => {
      try {
        return await this.doFetch(session, { method: 'PUT', headers, body, signal });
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
      await this.wait(backoffMs(failures, res ? retryAfterMs(res) : null), signal);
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

/* ------------------------------ helpers for exported files ------------------------------ */

/** What Drive says about a file or folder (only the fields asked for are there). */
interface DriveItem {
  id: string;
  name?: string;
  trashed?: boolean;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Props;
}
const ITEM_FIELDS = 'id,name,trashed,webViewLink,parents,appProperties';
const folderLink = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** A short tag of a folder name (FNV-1a), written on the folder to tell "the patient was renamed" from "the dentist renamed the folder". */
export function nameTag(name: string): string {
  let h = 0x811c9dc5;
  for (const ch of name.trim().toLowerCase()) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** 1 s, 2 s, 4 s, 8 s (at most 30 s), or what Google asked for. */
function backoffMs(attempt: number, hint: number | null): number {
  return Math.min(30_000, hint ?? 1000 * 2 ** (attempt - 1));
}

/** The bytes Google confirms it has: `Range: bytes=0-4194303` -> 4194304. Null when there is no such header. */
function receivedBytes(res: Response): number | null {
  const m = /bytes=\d+-(\d+)/.exec(res.headers.get('range') ?? '');
  return m ? Number(m[1]) + 1 : null;
}

/** One signal that fires when either does. */
function mergeSignals(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (!a || !b) return a ?? b;
  const merged = new AbortController();
  if (a.aborted || b.aborted) merged.abort();
  else for (const s of [a, b]) s.addEventListener('abort', () => merged.abort(), { once: true });
  return merged.signal;
}
