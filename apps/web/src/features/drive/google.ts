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
  type PhotoPart,
  type PutCaseResult,
  type PutPhotoResult,
  type RemoteCaseEntry,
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
 * Writes never make duplicates: the id of an existing file is looked up (remembered ids first, then a search on
 * `appProperties`) and the file is updated in place; a file is created only when none exists.
 */

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const ROOT_FOLDER_NAME = 'CaseCapture backup';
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

export class GoogleDriveProvider implements BackupProvider {
  private readonly cache: IdCache;
  private readonly doFetch: typeof fetch;

  constructor(private readonly deps: GoogleDriveDeps) {
    this.cache = deps.cache;
    this.doFetch = deps.fetch ?? ((...a) => fetch(...a));
  }

  /* ---- low level ---- */

  private async send(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.deps.getToken();
    let res: Response;
    try {
      res = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, signal: this.deps.signal });
    } catch {
      if (this.deps.signal?.aborted) throw new Cancelled('Cancelled.');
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
}
