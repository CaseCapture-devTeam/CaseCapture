import {
  AuthExpired,
  Cancelled,
  DriveError,
  NotFound,
  Offline,
  QuotaExceeded,
  RateLimited,
  ServerError,
  type CaseDisplay,
} from './provider';
import { nameTag, specialtyTag, suffixed, extensionOf, exportFileName, looksMachineNamed } from './names';

/**
 * The low level of the Google Drive provider: plain `fetch` with typed errors, searches on `appProperties`, and the folders the
 * app keeps (found by TAGS, never by name, so a folder the dentist renames or moves by hand keeps working).
 *
 *   CaseCapture/                          { cc: 'root', layout: '2' }
 *     <Specialty>/                        { cc: 'specialtydir', specialty: <tag of the specialty id> }
 *       <Patient name>/                   { cc: 'casedir', caseId, nm: <tag of the name last applied>, sp: <tag of the specialty id>, lay: '2' }
 *         <Patient name>.pptx|pdf|html    { cc: 'export', caseId, format }
 *         Photos/                         { cc: 'photosdir', caseId }
 *           01 Frontal smile.jpg          { cc: 'photo', caseId, photoId, nm }
 *         App backup (do not edit)/       { cc: 'backupdir', caseId }
 *           case.json                     { cc: 'case', caseId, updatedAt, deleted }
 *           thumbs/  originals/           { cc: 'thumbsdir' | 'originalsdir', caseId }
 *     App data (do not edit)/             { cc: 'appdatadir' }
 *       library.json                      { cc: 'library' }
 *       deleted/                          { cc: 'deleteddir' }   (the notes of cases deleted for good)
 */

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const ROOT_FOLDER_NAME = 'CaseCapture';
/** The names the first versions used (found by their tags and renamed by the tidy-up; never searched by name). */
export const LEGACY_ROOT_NAME = 'CaseCapture backup';
export const EXPORTS_FOLDER_NAME = 'CaseCapture exports';
export const APPDATA_FOLDER_NAME = 'App data (do not edit)';
export const BACKUP_FOLDER_NAME = 'App backup (do not edit)';
export const PHOTOS_FOLDER_NAME = 'Photos';
/** Written on the root once the Drive is in the readable layout, and on every case folder that is. */
export const LAYOUT = '2';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const MAX_ATTEMPTS = 5;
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

export type Props = Record<string, string>;

/** What Drive says about a file or folder (only the fields asked for are there). */
export interface DriveItem {
  id: string;
  name?: string;
  mimeType?: string;
  trashed?: boolean;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Props;
}
export const ITEM_FIELDS = 'id,name,mimeType,trashed,webViewLink,parents,appProperties';
export const folderLink = (id: string) => `https://drive.google.com/drive/folders/${id}`;
export const isFolder = (i: DriveItem) => i.mimeType === FOLDER_MIME;

/** A folder the app keeps. `props` identify it (searched for, never changed); `extra` is written when it is made. */
export interface FolderSpec {
  key: string;
  name: string;
  props: Props;
  extra?: Props;
  parent: FolderSpec | null;
  /** The folder is found by something smarter than a search on its tags (the patient's folder). */
  resolve?: () => Promise<string>;
}

export const ROOT: FolderSpec = { key: 'root', name: ROOT_FOLDER_NAME, props: { cc: 'root' }, extra: { layout: LAYOUT }, parent: null };
export const APPDATA: FolderSpec = { key: 'appdatadir', name: APPDATA_FOLDER_NAME, props: { cc: 'appdatadir' }, parent: ROOT };
export const DELETED: FolderSpec = { key: 'deleteddir', name: 'deleted', props: { cc: 'deleteddir' }, parent: APPDATA };

/** What each kind of picture is called in Drive: the kind written on the file, and the folder it lives in. */
export type PartName = 'full' | 'thumb' | 'orig';
export const PART: Record<PartName, { kind: 'photo' | 'thumb' | 'orig'; dir: string; folder: string }> = {
  full: { kind: 'photo', dir: 'photosdir', folder: PHOTOS_FOLDER_NAME },
  thumb: { kind: 'thumb', dir: 'thumbsdir', folder: 'thumbs' },
  orig: { kind: 'orig', dir: 'originalsdir', folder: 'originals' },
};

/** Folder kinds the app makes inside a case folder (the only ones it ever removes, and only when empty). */
export const CASE_SUBDIRS = ['photosdir', 'backupdir', 'thumbsdir', 'originalsdir'] as const;

export const quote = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/** `appProperties has { key='cc' and value='case' } and ... and trashed = false` */
export const query = (props: Props) =>
  [...Object.entries(props).map(([k, v]) => `appProperties has { key=${quote(k)} and value=${quote(v)} }`), 'trashed = false'].join(' and ');

/** `Retry-After` is a number of seconds or a date. */
export function retryAfterMs(res: Response, now = Date.now()): number | null {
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

export function multipart(meta: unknown, media: Blob | string, mime: string): { body: Blob; contentType: string } {
  const boundary = `cc${crypto.randomUUID().replace(/-/g, '')}`;
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`;
  return { body: new Blob([head, media, `\r\n--${boundary}--`]), contentType: `multipart/related; boundary=${boundary}` };
}

/** 1 s, 2 s, 4 s, 8 s (at most 30 s), or what Google asked for. */
export function backoffMs(attempt: number, hint: number | null): number {
  return Math.min(30_000, hint ?? 1000 * 2 ** (attempt - 1));
}

/** One signal that fires when either does. */
export function mergeSignals(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (!a || !b) return a ?? b;
  const merged = new AbortController();
  if (a.aborted || b.aborted) merged.abort();
  else for (const s of [a, b]) s.addEventListener('abort', () => merged.abort(), { once: true });
  return merged.signal;
}

/* ------------------------------ shared state of one provider ------------------------------ */

/** What every view of one provider shares: the id cache, the work in flight, and what it was last told about each case. */
export interface CoreEnv {
  deps: GoogleDriveDeps;
  cache: IdCache;
  doFetch: typeof fetch;
  /** Work in flight by key: a second caller for the same folder shares the first one's find-or-create instead of racing it. */
  flights: Map<string, Promise<unknown>>;
  displays: Map<string, CaseDisplay>;
  /** When (ms) each case's folder was last made right, and for which name and specialty, so one backup does not check it twice. */
  recent: Map<string, { at: number; tag: string }>;
  /** Cases the Drive refused to tidy for good (this session): not tried again every pass. */
  tidySkip: Set<string>;
}

export function makeEnv(deps: GoogleDriveDeps): CoreEnv {
  return { deps, cache: deps.cache, doFetch: deps.fetch ?? ((...a) => fetch(...a)), flights: new Map(), displays: new Map(), recent: new Map(), tidySkip: new Set() };
}

/** Waits (rejects with `Cancelled` when the signal fires). */
export function waitFor(env: CoreEnv, ms: number, signal?: AbortSignal): Promise<void> {
  if (env.deps.sleep) return env.deps.sleep(ms, signal);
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

/** The folder a case lives in when nothing better is known (its pictures were sent before its details). Put right by the next real `prepareCase`. */
export const fallbackDisplay = (caseId: string): CaseDisplay => ({ folderName: `Unnamed case ${caseId.slice(0, 6)}`, specialtyId: 'unsorted', specialtyName: 'Other cases' });

/* ------------------------------ the core ------------------------------ */

export interface Retry {
  signal: AbortSignal | undefined;
}

export class DriveCore {
  constructor(
    readonly env: CoreEnv,
    /** With it, a rate-limit answer or a Google hiccup (5xx) is waited out and tried again (up to four more times). Without it, the first failure is thrown (the backup engine has its own backoff). */
    private readonly retry?: Retry,
  ) {}

  get cache(): IdCache {
    return this.env.cache;
  }

  /* ---- requests ---- */

  private async sendOnce(url: string, init: RequestInit): Promise<Response> {
    const signal = this.retry ? this.retry.signal : this.env.deps.signal;
    const token = await this.env.deps.getToken();
    let res: Response;
    try {
      res = await this.env.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, signal });
    } catch {
      if (signal?.aborted) throw new Cancelled('Cancelled.');
      throw new Offline('Google Drive could not be reached.');
    }
    if (!res.ok) throw await mapHttpError(res);
    return res;
  }

  async send(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.retry) return this.sendOnce(url, init);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.sendOnce(url, init);
      } catch (e) {
        const retryable = e instanceof RateLimited || (e instanceof ServerError && e.status >= 500);
        if (!retryable || attempt >= MAX_ATTEMPTS) throw e;
        await waitFor(this.env, backoffMs(attempt, e instanceof RateLimited ? e.retryAfterMs : null), this.retry.signal);
      }
    }
  }

  async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.send(url, init);
    const body = (await res.json().catch(() => null)) as T | null;
    if (!body) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    return body;
  }

  /** The id out of an answer (a create). */
  async idOf(res: Response): Promise<string> {
    const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !id) throw new ServerError('Google Drive gave an answer we do not understand.', 502);
    return id;
  }

  /* ---- searching ---- */

  /** One page of a search (`q` is a ready query, or properties to search for). Oldest first. */
  async page(q: string | Props, fields: string, o: { token?: string; size?: number; order?: string } = {}): Promise<{ files: DriveItem[]; next?: string }> {
    const params = new URLSearchParams({ q: typeof q === 'string' ? q : query(q), fields: `nextPageToken,files(${fields})`, pageSize: String(o.size ?? PAGE_SIZE), spaces: 'drive', orderBy: o.order ?? 'createdTime' });
    if (o.token) params.set('pageToken', o.token);
    const body = await this.json<{ files?: DriveItem[]; nextPageToken?: string }>(`${DRIVE_API}/files?${params}`);
    return { files: body.files ?? [], next: body.nextPageToken };
  }

  /** Every page of a search (or only the first when `size` is given). */
  async listAll(q: string | Props, fields: string, o: { order?: string; size?: number } = {}): Promise<DriveItem[]> {
    const out: DriveItem[] = [];
    let token: string | undefined;
    do {
      const p = await this.page(q, fields, { token, size: o.size, order: o.order });
      out.push(...p.files);
      token = o.size ? undefined : p.next;
    } while (token);
    return out;
  }

  /** The oldest live item with these properties, or null. */
  async findItem(props: Props, fields = ITEM_FIELDS): Promise<DriveItem | null> {
    return (await this.listAll(props, fields, { size: 10 }))[0] ?? null;
  }
  async findId(props: Props): Promise<string | null> {
    return (await this.findItem(props, 'id'))?.id ?? null;
  }

  /** The items inside a folder. */
  async children(parentId: string, fields = ITEM_FIELDS): Promise<DriveItem[]> {
    return this.listAll(`${quote(parentId)} in parents and trashed = false`, fields);
  }

  /** An item by id: null when it does not exist or is in the trash (a folder in the trash puts what is inside there too). */
  async get(id: string): Promise<DriveItem | null> {
    try {
      const item = await this.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(ITEM_FIELDS)}`);
      return item.trashed ? null : item;
    } catch (e) {
      if (e instanceof NotFound) return null;
      throw e;
    }
  }

  /* ---- writing details ---- */

  async createFolder(name: string, props: Props, parentId: string | null): Promise<DriveItem> {
    const meta = { name, mimeType: FOLDER_MIME, appProperties: props, ...(parentId ? { parents: [parentId] } : {}) };
    return this.json<DriveItem>(`${DRIVE_API}/files?fields=${encodeURIComponent(ITEM_FIELDS)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
  }

  /** Changes a name and/or tags (never touches the content), and optionally the folder it is in. Properties not mentioned are kept. */
  async patch(id: string, body: { name?: string; appProperties?: Props; trashed?: boolean }, move?: { add: string; remove: readonly string[] }): Promise<DriveItem> {
    const params = new URLSearchParams({ fields: ITEM_FIELDS });
    if (move) {
      params.set('addParents', move.add);
      if (move.remove.length) params.set('removeParents', move.remove.join(','));
    }
    return this.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(id)}?${params}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** Moves an item into a folder (nothing to do when it is already the only place it is in). */
  async moveTo(item: DriveItem, parentId: string, body: { name?: string; appProperties?: Props } = {}): Promise<DriveItem> {
    const parents = item.parents ?? [];
    if (parents.length === 1 && parents[0] === parentId) {
      return Object.keys(body).length ? this.patch(item.id, body) : item;
    }
    return this.patch(item.id, body, { add: parentId, remove: parents.filter((p) => p !== parentId) });
  }

  /** Puts a folder in the trash (kept by Google for 30 days). Only called for a folder that a fresh listing showed to be empty. */
  async trash(id: string): Promise<void> {
    try {
      await this.patch(id, { trashed: true });
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
    }
  }

  /* ---- one at a time ---- */

  /** Shares ONE run of `fn` between every caller that asks for the same `key` while it is running (and forgets it afterwards, failure included). */
  once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const running = this.env.flights.get(key) as Promise<T> | undefined;
    if (running) return running;
    const p = fn().finally(() => {
      if (this.env.flights.get(key) === p) this.env.flights.delete(key);
    });
    this.env.flights.set(key, p);
    return p;
  }

  /* ---- folders found by their tags ---- */

  /** The id of a folder the app keeps: remembered, else found by its tags, else made (with its parents). One find-or-create per folder at a time. */
  folderId(spec: FolderSpec): Promise<string> {
    return this.once(`folder:${spec.key}`, async () => {
      const known = await this.cache.get(spec.key);
      if (known) return known;
      const found = await this.findId(spec.props);
      if (found) {
        await this.cache.set(spec.key, found);
        return found;
      }
      const made = await this.withParent(spec.parent, (pid) => this.createFolder(spec.name, { ...spec.props, ...spec.extra }, pid));
      const id = await this.settleTwins(spec.props, made.id);
      await this.cache.set(spec.key, id);
      return id;
    });
  }

  private parentId(spec: FolderSpec): Promise<string> {
    return spec.resolve ? spec.resolve() : this.folderId(spec);
  }

  /** Runs `fn` with a parent folder's id; when the remembered parent turns out to be gone, forgets it, finds or makes it again and retries once. */
  private async withParent<T>(parent: FolderSpec | null, fn: (parentId: string | null) => Promise<T>): Promise<T> {
    if (!parent) return fn(null);
    const id = await this.parentId(parent);
    try {
      return await fn(id);
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      await this.cache.delete(parent.key);
      return fn(await this.parentId(parent));
    }
  }

  /** Runs `fn` inside a folder (see `withParent`). */
  withFolder<T>(spec: FolderSpec, fn: (folderId: string) => Promise<T>): Promise<T> {
    return this.withParent(spec, (id) => fn(id!));
  }

  /**
   * Right after a folder was made: look once more by its tags. Another tab or device may have made the same folder at the same
   * moment (a search does not see a folder made a second ago). The OLDEST one is kept; the newer one's contents are moved into it and
   * the empty twin goes to the trash. Returns the id to use.
   */
  async settleTwins(props: Props, madeId: string): Promise<string> {
    const found = await this.listAll(props, 'id', { size: 10 });
    const keep = found[0]?.id ?? madeId;
    for (const f of found) if (f.id !== keep) await this.mergeInto(keep, f.id);
    if (!found.some((f) => f.id === madeId) && keep !== madeId) await this.mergeInto(keep, madeId);
    return keep;
  }

  /**
   * Moves everything inside `twinId` into `keepId` and puts the twin in the trash once a fresh listing shows it empty. A folder of the
   * app that exists on both sides (two "Photos") is merged the same way, one level down. Nothing is ever deleted.
   */
  async mergeInto(keepId: string, twinId: string): Promise<void> {
    if (keepId === twinId) return;
    const [keepKids, twinKids] = await Promise.all([this.children(keepId), this.children(twinId)]);
    for (const kid of twinKids) {
      const mate = isFolder(kid) && kid.appProperties?.cc ? keepKids.find((k) => isFolder(k) && sameIdentity(k, kid)) : undefined;
      try {
        if (mate) await this.mergeInto(mate.id, kid.id);
        else await this.moveTo(kid, keepId);
      } catch (e) {
        if (!(e instanceof NotFound)) throw e; // another device moved it first
      }
    }
    if ((await this.children(twinId, 'id')).length === 0) await this.trash(twinId);
  }

  /** The folder if it is still there and carries these tags: remembered id (or `hint`) first, then a search. Null when there is none. */
  async liveItem(key: string, props: Props, hint?: string | null): Promise<DriveItem | null> {
    const known = (await this.cache.get(key)) ?? hint ?? undefined;
    if (known) {
      const item = await this.get(known);
      // A remembered id must still be THIS folder (not one that was recycled, or a wrong hint).
      if (item && Object.entries(props).every(([k, v]) => item.appProperties?.[k] === v)) return item;
      await this.cache.delete(key);
    }
    const found = await this.findItem(props);
    if (found) await this.cache.set(key, found.id);
    return found;
  }

  /* ---- the specialty folder and the patient's folder ---- */

  /** The specialty's folder: found by its tag, else made with the name given (the app's language at that moment). Never renamed afterwards. */
  ensureSpecialtyDir(specialtyId: string, name: string): Promise<DriveItem> {
    const tag = specialtyTag(specialtyId);
    const props = { cc: 'specialtydir', specialty: tag };
    const key = `specdir:${tag}`;
    return this.once(`sp:${tag}`, async () => {
      const item = await this.liveItem(key, props);
      if (item) return item;
      const made = await this.withParent(ROOT, (pid) => this.createFolder(name, props, pid));
      const keep = await this.settleTwins(props, made.id);
      const kept = keep === made.id ? made : ((await this.get(keep)) ?? made);
      await this.cache.set(key, kept.id);
      return kept;
    });
  }

  /** Is a name taken by something in this folder (other than `exceptId`)? */
  private async nameTaken(parentId: string, name: string, exceptId: string | null): Promise<boolean> {
    const found = await this.listAll(`${quote(parentId)} in parents and name = ${quote(name)} and trashed = false`, 'id', { size: 10 });
    return found.some((f) => f.id !== exceptId);
  }

  /** "Ali", else "Ali (2)", "Ali (3)"…: the first name free in this folder. */
  async freeCaseName(parentId: string, base: string, exceptId: string | null, caseId: string): Promise<string> {
    for (let n = 1; n <= 50; n++) {
      const candidate = suffixed(base, n);
      if (!(await this.nameTaken(parentId, candidate, exceptId))) return candidate;
    }
    return `${base} (${caseId.slice(0, 6)})`;
  }

  /**
   * The patient's folder (the case's home: its backup, its pictures and its exported files are all inside it). One find-or-create per
   * case at a time. With `display`: made in the right specialty folder with the patient's name; an existing one is renamed when the
   * patient was renamed since the name it last applied, and moved when the specialty changed (a name or place the dentist changed by
   * hand is left alone otherwise).
   */
  ensureCaseDir(caseId: string, display?: CaseDisplay, hint?: string | null): Promise<DriveItem> {
    return this.once(`case:${caseId}`, async () => {
      if (display) this.env.displays.set(caseId, display);
      const d = display ?? this.env.displays.get(caseId);
      const key = `casedir:${caseId}`;
      const props = { cc: 'casedir', caseId };
      const item = await this.liveItem(key, props, hint);
      if (!item) {
        const want = d ?? fallbackDisplay(caseId);
        const made = await this.createCaseDir(caseId, want);
        const keep = await this.settleTwins(props, made.id);
        await this.cache.set(key, keep);
        if (keep === made.id) return made;
        // A twin made elsewhere at the same moment is the older one: it stays; make it right below.
        const older = (await this.get(keep)) ?? made;
        return d ? this.alignCaseDir(older, caseId, d) : older;
      }
      return d ? this.alignCaseDir(item, caseId, d) : item;
    });
  }

  private async createCaseDir(caseId: string, want: CaseDisplay): Promise<DriveItem> {
    const sp = await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName);
    const name = await this.freeCaseName(sp.id, want.folderName, null, caseId);
    const tags = { cc: 'casedir', caseId, nm: nameTag(want.folderName), sp: specialtyTag(want.specialtyId), lay: LAYOUT };
    const make = (parentId: string) => this.createFolder(name, tags, parentId);
    const again = async (): Promise<DriveItem> => {
      // The specialty folder was removed meanwhile (another device emptied it): make it again.
      await this.cache.delete(`specdir:${specialtyTag(want.specialtyId)}`);
      return make((await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName)).id);
    };
    let made: DriveItem;
    try {
      made = await make(sp.id);
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      return again();
    }
    // A folder made inside a folder that went to the trash a moment ago is in the trash too: check once.
    return (await this.get(made.id)) ? made : again();
  }

  /** Rename (the patient changed) and move (the specialty changed) an existing case folder: only when what we last applied differs from what we would apply now. */
  private async alignCaseDir(item: DriveItem, caseId: string, want: CaseDisplay): Promise<DriveItem> {
    const have = item.appProperties ?? {};
    const wantNm = nameTag(want.folderName);
    const wantSp = specialtyTag(want.specialtyId);
    const oldParent = item.parents?.[0] ?? null;
    // A folder made by an older app version has no tags of ours. If its name is still the old machine name (the case id) and it still
    // sits where that version put it ("cases"), it is ours to rename and move. A name or place the dentist chose is theirs: kept, and
    // only the tags are written (so a LATER patient or specialty change moves it).
    const legacyName = have.nm === undefined && (item.name === caseId || item.name === undefined);
    const legacyPlace = have.sp === undefined && (oldParent === null || (await this.get(oldParent))?.appProperties?.cc === 'casesdir');
    const rename = have.nm !== wantNm && (have.nm !== undefined || legacyName);
    const move = have.sp !== wantSp && (have.sp !== undefined || legacyPlace);
    if (!rename && !move) {
      const adopt: Props = { ...(have.nm === undefined ? { nm: wantNm } : {}), ...(have.sp === undefined ? { sp: wantSp } : {}) };
      if (Object.keys(adopt).length === 0) return item;
      return { ...item, ...(await this.patch(item.id, { appProperties: adopt })) };
    }
    let parent = oldParent;
    if (move) parent = (await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName)).id;
    const moving = move && parent !== null && parent !== oldParent;
    let name: string | undefined;
    if (rename) name = parent ? await this.freeCaseName(parent, want.folderName, item.id, caseId) : want.folderName;
    else if (moving && item.name && (await this.nameTaken(parent!, item.name, item.id))) name = await this.freeCaseName(parent!, want.folderName, item.id, caseId);
    const body = { ...(name ? { name } : {}), appProperties: { ...(rename || have.nm === undefined ? { nm: wantNm } : {}), ...(move || have.sp === undefined ? { sp: wantSp } : {}) } };
    const updated = await this.patch(item.id, body, moving ? { add: parent!, remove: item.parents ?? [] } : undefined);
    const next = { ...item, ...updated };
    await this.cache.set(`casedir:${caseId}`, item.id);
    if (rename && name) await this.renameExports(item.id, caseId, want.folderName);
    if (moving && oldParent) await this.removeEmptySpecialty(oldParent);
    return next;
  }

  /**
   * The pictures' names follow the case: a picture whose position or kind changed is renamed (a rename only, never a new upload).
   * One the dentist renamed by hand is left alone (a picture made by an older app version, with a name that is not the machine name,
   * only gets our tag). One an older app version put its machine name back over is named again.
   */
  async syncPhotoNames(caseId: string, names: Record<string, string>): Promise<void> {
    if (Object.keys(names).length === 0) return;
    const files = await this.listAll({ cc: 'photo', caseId }, 'id,name,appProperties');
    for (const f of files) {
      const photoId = f.appProperties?.photoId;
      const want = photoId ? names[photoId] : undefined;
      if (!photoId || !want) continue;
      const tag = nameTag(want);
      const have = f.appProperties?.nm;
      const machine = looksMachineNamed(f.name ?? '', photoId);
      const next = `${want}.${extensionOf(f.name ?? '', 'jpg')}`;
      if (have === tag && !machine) continue; // applied already
      if (have === undefined && !machine) {
        await this.patch(f.id, { appProperties: { nm: tag } }); // the dentist's own name: kept, remembered as what we last saw
        continue;
      }
      await this.patch(f.id, { ...(f.name !== next ? { name: next } : {}), appProperties: { nm: tag } });
    }
  }

  /** The content of a JSON file (null when it is gone or not JSON). */
  async readJson(id: string): Promise<unknown | null> {
    try {
      const res = await this.send(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
      return (await res.json().catch(() => null)) as unknown;
    } catch (e) {
      if (e instanceof NotFound) return null;
      throw e;
    }
  }

  /** The exported files of a case follow a renamed patient ("<Patient>.<ext>"); a "keep both" copy keeps the name it was saved under. */
  private async renameExports(folderId: string, caseId: string, base: string): Promise<void> {
    const files = await this.listAll({ cc: 'export', caseId }, 'id,name,parents');
    for (const f of files) {
      if (f.parents && !f.parents.includes(folderId)) continue;
      const want = exportFileName(base, extensionOf(f.name ?? '', 'pdf'));
      if (f.name !== want) await this.patch(f.id, { name: want });
    }
  }

  /** An app-made specialty folder with nothing left in it goes to the trash (a fresh listing decides; a folder with anything inside stays). */
  async removeEmptySpecialty(folderId: string): Promise<void> {
    const item = await this.get(folderId);
    if (!item || item.appProperties?.cc !== 'specialtydir') return;
    if ((await this.children(folderId, 'id')).length === 0) await this.trash(folderId);
  }

  /**
   * A case deleted for good: removes the case folder's app folders (Photos, App backup and what is inside) that are EMPTY, and the case
   * folder itself when nothing is left in it. Exported files (anything that is not one of the app's own empty folders) are never touched.
   * Returns true when the case folder was removed.
   */
  async pruneCaseFolder(caseDirId: string): Promise<boolean> {
    const prune = async (id: string): Promise<boolean> => {
      const kids = await this.children(id, 'id,mimeType,appProperties');
      let left = kids.length;
      for (const k of kids) {
        if (isFolder(k) && (CASE_SUBDIRS as readonly string[]).includes(k.appProperties?.cc ?? '') && (await prune(k.id))) left--;
      }
      if (left > 0) return false;
      await this.trash(id);
      return true;
    };
    const root = await this.get(caseDirId);
    if (!root) return true;
    const parent = root.parents?.[0] ?? null;
    const gone = await prune(caseDirId);
    if (gone && parent) await this.removeEmptySpecialty(parent);
    return gone;
  }

  /** The spec of the patient's folder, as the parent of what is inside it. */
  caseSpec(caseId: string, hint?: () => string | null | undefined): FolderSpec {
    return { key: `casedir:${caseId}`, name: '', props: { cc: 'casedir', caseId }, parent: null, resolve: async () => (await this.ensureCaseDir(caseId, undefined, hint?.())).id };
  }
  backupSpec(caseId: string): FolderSpec {
    return { key: `backupdir:${caseId}`, name: BACKUP_FOLDER_NAME, props: { cc: 'backupdir', caseId }, parent: this.caseSpec(caseId) };
  }
  /** The folder a kind of picture lives in: Photos/ for the full images, thumbs/ and originals/ inside "App backup". */
  partSpec(caseId: string, part: PartName): FolderSpec {
    const p = PART[part];
    return { key: `${p.dir}:${caseId}`, name: p.folder, props: { cc: p.dir, caseId }, parent: part === 'full' ? this.caseSpec(caseId) : this.backupSpec(caseId) };
  }
}

/** Do two folders stand for the same thing (the same tags apart from the ones that record a name, a place or a version)? */
function sameIdentity(a: DriveItem, b: DriveItem): boolean {
  const pa = a.appProperties ?? {};
  const pb = b.appProperties ?? {};
  return pa.cc === pb.cc && pa.caseId === pb.caseId && pa.specialty === pb.specialty;
}
