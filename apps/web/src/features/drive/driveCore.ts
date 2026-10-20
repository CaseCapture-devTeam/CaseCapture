import { userTimeZone } from '@/lib/dates';
import { localDay, zonedParts } from '@casecapture/shared';
import {
  AuthExpired,
  Cancelled,
  DriveError,
  NotFound,
  RootGone,
  Offline,
  TimedOut,
  QuotaExceeded,
  RateLimited,
  ServerError,
  type CaseDisplay,
} from './provider';
import { SMALL_CALL_MS, SyncTimeoutError, fetchLimited, fileLimitMs } from '@/lib/timeLimit';
import { clockMs, driveRequestKind, reasonOf, type RequestNote, type RetryNote } from './netLog';
import type { RequestReason } from '@casecapture/shared';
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
/** How long a folder id that was checked stays trusted (a folder binned by hand or by another device is noticed within this). */
export const ALIVE_MS = 3 * 60 * 1000;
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
  /** The signal of the sync pass that is running right now, asked at every request (a pass can be cancelled on its own, e.g. when the page is frozen, without ending this provider). */
  passSignal?: () => AbortSignal | undefined;
  /** Test hook: every request gets this time limit (ms) instead of the usual one. */
  callLimitMs?: number;
  /** Told about every request that ended (kind, time, status: never an address or a token), for the "Sync details" screen. */
  onRequest?: (note: RequestNote) => void;
  /** Told when a request is tried again after a wait (why, how long, which try): for the "Sync details" screen and the problem reports. */
  onRetry?: (note: RetryNote) => void;
  /** Test hooks for exported files: how long to wait between retries, and where the resumable upload switches on. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  resumableThreshold?: number;
  chunkSize?: number;
  /** How long a retired twin folder waits before it may go to the bin (ms). */
  retireMs?: number;
  /** The clock (ms) used to date a retired twin. */
  now?: () => number;
  /** The words written into Drive for a duplicate folder and the old exports folder (the app language at that moment). */
  labels?: () => DriveLabels;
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
  createdTime?: string;
  modifiedTime?: string;
  /** The size of a file in bytes, as a number in text (Drive gives it for files). */
  size?: string;
}
export const ITEM_FIELDS = 'id,name,mimeType,trashed,webViewLink,parents,appProperties,createdTime,modifiedTime';
const binned = (i: { trashed?: boolean }) => i.trashed === true;
/** A retired duplicate that has been empty of anything the app made for this many looks is not looked at any more. */
const RETIRED_EMPTY_LOOKS = 4;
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
/** The id-cache key that says "the root was made by an export, the backup has not been told yet" (device-only, like the ids). */
export const ROOT_MADE_KEY = 'rootmade';
export const APPDATA: FolderSpec = { key: 'appdatadir', name: APPDATA_FOLDER_NAME, props: { cc: 'appdatadir' }, parent: ROOT };
export const DELETED: FolderSpec = { key: 'deleteddir', name: 'deleted', props: { cc: 'deleteddir' }, parent: APPDATA };
/** The folder of the catch-up segments of change notes (`.sync`, inside the CaseCapture folder). */
export const SYNC: FolderSpec = { key: 'syncdir', name: '.sync', props: { cc: 'syncdir' }, parent: ROOT };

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
/**
 * The ONE place a request to Google Drive is made: with a time limit (30 s for a small call, 120 s + 10 s per MB when a file goes up; a
 * download gets the 120 s), the pass's own signal, and a note of how long it took. `failOnStatus`: an error answer throws its typed error.
 */
export async function timedFetch(env: CoreEnv, url: string, init: RequestInit, signal: AbortSignal | undefined, failOnStatus: boolean): Promise<Response> {
  const kind = driveRequestKind(init.method, url);
  const body = init.body;
  const limit = env.deps.callLimitMs ?? (body instanceof Blob ? fileLimitMs(body.size) : kind === 'download' || kind === 'upload' ? fileLimitMs() : SMALL_CALL_MS);
  const passSignal = env.deps.passSignal?.();
  const stopped = () => !!signal?.aborted || !!passSignal?.aborted;
  const started = clockMs();
  const sent = body instanceof Blob ? body.size : typeof body === 'string' ? body.length : undefined;
  const note = (ms: number, status: number | null, failure?: RequestNote['failure'], reason?: RequestReason, bytes?: number) => {
    try {
      const size = sent ?? bytes;
      env.deps.onRequest?.({ kind, ms, status, ...(failure ? { failure } : {}), reason: reason ?? reasonOf(status, failure, true), ...(size ? { bytes: size } : {}) });
    } catch {
      /* a note that cannot be kept never breaks a request */
    }
  };
  let res: Response;
  try {
    res = await fetchLimited(env.doFetch, url, { ...init, signal }, limit, passSignal);
  } catch (e) {
    const ms = Math.round(clockMs() - started);
    if (e instanceof SyncTimeoutError) {
      note(ms, null, 'timeout');
      throw new TimedOut('Google Drive did not answer in time.', 'drive');
    }
    if (stopped()) {
      note(ms, null, 'cancelled');
      throw new Cancelled('Cancelled.');
    }
    note(ms, null, 'offline');
    throw new Offline('Google Drive could not be reached.');
  }
  const ms = Math.round(clockMs() - started);
  const answered = Number(res.headers?.get?.('content-length'));
  const bytes = Number.isFinite(answered) && answered > 0 ? answered : undefined;
  if (failOnStatus && !res.ok) {
    // The typed error is worked out first (it reads Google's reason for a 403), so the note can say it in short words.
    const err = await mapHttpError(res);
    note(ms, res.status, undefined, reasonOfDriveError(err, res.status), bytes);
    throw err;
  }
  note(ms, res.status, undefined, undefined, bytes);
  return res;
}

/** A Google Drive error in short words (what the "Sync details" table and the problem reports say). */
export function reasonOfDriveError(e: unknown, status: number | null = null): RequestReason {
  if (e instanceof AuthExpired) return 'sign_in_expired';
  if (e instanceof NotFound) return 'not_found';
  if (e instanceof RateLimited) return 'rate_limited';
  if (e instanceof QuotaExceeded) return 'drive_full';
  if (e instanceof TimedOut) return 'timed_out';
  if (e instanceof Offline) return 'no_connection';
  if (e instanceof Cancelled) return 'cancelled';
  if (e instanceof ServerError) return e.status >= 500 ? 'google_problem' : 'refused';
  return reasonOf(status, undefined, true);
}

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

/** Words the app writes into the dentist's Drive (in the app's language at that moment). */
export interface DriveLabels {
  /** Added to the name of a twin folder that is being merged into the real one: "Ali (duplicate - being merged)". */
  mergingSuffix: string;
  /** Replaces it once nothing the app made is left in the twin: "Ali (duplicate - you can delete it)". */
  duplicateSuffix: string;
  /** The old "CaseCapture exports" folder once the app's files are out of it. */
  oldExports: string;
  /** Appended to the name of the older of two copies of one file: "case (older copy 2026-10-05 10-30).json". */
  olderCopy: string;
  /** The specialty folder of a case whose specialty is not known on this device. */
  other: string;
}
export const ENGLISH_LABELS: DriveLabels = {
  mergingSuffix: ' (duplicate - being merged)',
  duplicateSuffix: ' (duplicate - you can delete it)',
  oldExports: 'CaseCapture exports (old - you can delete it)',
  olderCopy: 'older copy',
  other: 'Other',
};

/** What every view of one provider shares: the id cache, the work in flight, and what it was last told about each case. */
export interface CoreEnv {
  deps: GoogleDriveDeps;
  cache: IdCache;
  doFetch: typeof fetch;
  /** Work in flight by key: a second caller for the same folder shares the first one's find-or-create instead of racing it. */
  flights: Map<string, Promise<unknown>>;
  /** The view that runs shared work: the provider's own signal and ONE retry policy, whoever asked first. */
  shared: DriveCore | null;
  displays: Map<string, CaseDisplay>;
  /** When (ms) each case's folder was last made right, and for which name and specialty, so one backup does not check it twice. */
  recent: Map<string, { at: number; tag: string }>;
  /** Folder ids confirmed alive (not in the bin, not retagged), and when: a remembered id is checked before anything is made inside it, and again after `ALIVE_MS`. */
  alive: Map<string, number>;
  /** Cases whose folders were found gone or binned while writing: what this device believes is stored for them cannot be trusted (read by `prepareCase` / `putCase`). */
  recreated: Set<string>;
  /**
   * When (ms) the pictures of each case were last checked against what Drive lists (the pictures' names, and the ones believed stored being really there), and
   * for which names and sizes. A text-only edit does not repeat that check within `ALIVE_MS`: it costs two listings. Forgotten at once when the case's folders
   * are found gone, and by `resetChecks`.
   */
  photosVerified: Map<string, { key: string; at: number }>;
  /** Cases the Drive refused to tidy for good (this session): not tried again every pass. */
  tidySkip: Set<string>;
  /** `ensureRoot` has confirmed the root: from now on a root that is not found is an alarm (`RootGone`), never something to make quietly. */
  rootLive: boolean;
  /** The root was made by something other than `ensureRoot` (an export that ran before the backup did): the next `ensureRoot` reports it as new, so everything is sent again. */
  rootMadeQuietly: boolean;
  /** While not 0, writes are spaced at least this far apart (the tidy-up goes gently: a few writes a second). */
  writeGapMs: number;
  lastWrite: number;
  now: () => number;
  labels: () => DriveLabels;
}

export function makeEnv(deps: GoogleDriveDeps): CoreEnv {
  return {
    deps,
    cache: deps.cache,
    doFetch: deps.fetch ?? ((...a) => fetch(...a)),
    flights: new Map(),
    shared: null,
    displays: new Map(),
    recent: new Map(),
    alive: new Map(),
    recreated: new Set(),
    photosVerified: new Map(),
    tidySkip: new Set(),
    rootLive: false,
    rootMadeQuietly: false,
    writeGapMs: 0,
    lastWrite: 0,
    now: deps.now ?? (() => Date.now()),
    labels: deps.labels ?? (() => ENGLISH_LABELS),
  };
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

/** `p`, but rejecting with `Cancelled` as soon as `signal` fires (the work itself carries on for whoever else shares it). */
export function raceAbort<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new Cancelled('Cancelled.'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Cancelled('Cancelled.'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/** The folder a case lives in when nothing better is known (its pictures were sent before its details). Put right by the next real `prepareCase`. */
export const fallbackDisplay = (caseId: string, other = 'Other'): CaseDisplay => ({ folderName: `Unnamed case ${caseId.slice(0, 6)}`, specialtyId: 'unsorted', specialtyName: other });

/* ------------------------------ ordering ------------------------------ */

/**
 * The real copy first: of two copies of one file, the one with the later content stamp (a picture) or `updatedAt` (a case file); with no
 * stamp to compare, the one changed last. The same rule everywhere a copy is chosen.
 */
export function bestFirst<T extends DriveItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a === b ? 0 : isNewer(a, b) ? -1 : isNewer(b, a) ? 1 : 0));
}

/** Oldest first by the time Drive says it was created (a tie goes to the smaller id): every device picks the same keeper. */
export function oldestFirst<T extends { id: string; createdTime?: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
/** Newest first by the time of the last change (then creation, then id). */
export function newestFirst<T extends { id: string; createdTime?: string; modifiedTime?: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? '') || (b.createdTime ?? '').localeCompare(a.createdTime ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Folder kinds nobody browses: the only ones the app ever sends to the bin (never a patient, specialty or Photos folder). */
const INTERNAL_KINDS = ['backupdir', 'thumbsdir', 'originalsdir', 'appdatadir', 'deleteddir'];
/**
 * A folder the app made for itself and nobody browses, by kind. The machine-named folders of the first versions ("cases/<id>", "photos")
 * are NOT in it: a dentist may have put something there, so they are only ever merged, renamed or left.
 */
export function isInternalFolder(item: DriveItem): boolean {
  const p = item.appProperties ?? {};
  if (INTERNAL_KINDS.includes(p.cc ?? '')) return true;
  return false;
}

/** Files that stand for ONE thing in a folder (two of them are copies of each other). */
const IDENTIFIED_FILES = ['case', 'photo', 'thumb', 'orig', 'library', 'export'];
const identityOf = (i: DriveItem): string | null => {
  const p = i.appProperties ?? {};
  return p.cc && IDENTIFIED_FILES.includes(p.cc) && !isFolder(i) ? [p.cc, p.caseId, p.photoId, p.format].join('|') : null;
};

/** Which of two copies of one file is the newer: the case file by its `updatedAt` tag, any other by the time of its last change. */
function isNewer(a: DriveItem, b: DriveItem): boolean {
  const ua = Number(a.appProperties?.updatedAt);
  const ub = Number(b.appProperties?.updatedAt);
  if (a.appProperties?.cc === 'case' && Number.isFinite(ua) && Number.isFinite(ub) && ua !== ub) return ua > ub;
  // A picture: by the content stamp written when it was uploaded (a rename in Drive bumps the modified time but is not a newer picture).
  const sa = Number(a.appProperties?.st);
  const sb = Number(b.appProperties?.st);
  if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa > sb;
  const [first] = newestFirst([a, b]);
  return first === a;
}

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

  /** The signal this view's own caller can cancel with. */
  private get ownSignal(): AbortSignal | undefined {
    return this.retry ? this.retry.signal : this.env.deps.signal;
  }

  /* ---- requests ---- */

  private async sendOnce(url: string, init: RequestInit): Promise<Response> {
    const signal = this.ownSignal;
    const gap = this.env.writeGapMs;
    if (gap && (init.method ?? 'GET').toUpperCase() !== 'GET') {
      const wait = this.env.lastWrite + gap - Date.now();
      if (wait > 0) await waitFor(this.env, wait, signal);
      this.env.lastWrite = Date.now();
    }
    const token = await this.env.deps.getToken();
    return timedFetch(this.env, url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } }, signal, true);
  }

  /** Tells the log that a request is about to be tried again (never breaks the retry). */
  noteRetry(kind: RequestNote['kind'], reason: RequestReason, waitMs: number, attempt: number): void {
    try {
      this.env.deps.onRetry?.({ kind, reason, waitMs, attempt });
    } catch {
      /* a note that cannot be kept never breaks a request */
    }
  }

  async send(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.retry) return this.sendOnce(url, init);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.sendOnce(url, init);
      } catch (e) {
        const retryable = e instanceof RateLimited || (e instanceof ServerError && e.status >= 500);
        if (!retryable || attempt >= MAX_ATTEMPTS) throw e;
        const wait = backoffMs(attempt, e instanceof RateLimited ? e.retryAfterMs : null);
        this.noteRetry(driveRequestKind(init.method, url), reasonOfDriveError(e), wait, attempt + 1);
        await waitFor(this.env, wait, this.retry.signal);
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

  /**
   * Every page of a search. With `size` only a page of that size is wanted (the answer is expected to be small): the next page is
   * still followed while a page comes back EMPTY with a token (Drive may do that), but never otherwise.
   */
  async listAll(q: string | Props, fields: string, o: { order?: string; size?: number } = {}): Promise<DriveItem[]> {
    const out: DriveItem[] = [];
    let token: string | undefined;
    do {
      const p = await this.page(q, fields, { token, size: o.size, order: o.order });
      out.push(...p.files);
      token = o.size && p.files.length > 0 ? undefined : p.next;
    } while (token);
    return out;
  }

  /** The oldest live item with these properties, or null. */
  async findItem(props: Props, fields = ITEM_FIELDS): Promise<DriveItem | null> {
    return oldestFirst(await this.listAll(props, withTimes(fields), { size: 10 }))[0] ?? null;
  }
  async findId(props: Props): Promise<string | null> {
    return (await this.findItem(props, 'id'))?.id ?? null;
  }
  /** The newest live FILE with these properties (a file may exist twice: every device then reads and writes the same, newest, one). */
  async findFile(props: Props, fields = 'id,parents,appProperties'): Promise<DriveItem | null> {
    return bestFirst(await this.listAll(props, withTimes(fields), { size: 10 }))[0] ?? null;
  }

  /** The items inside a folder (only what the app can see: with the `drive.file` permission that is what the app made). */
  async children(parentId: string, fields = ITEM_FIELDS): Promise<DriveItem[]> {
    return this.listAll(`${quote(parentId)} in parents and trashed = false`, fields);
  }

  /** An item by id: null when it does not exist, cannot be seen, or is in the trash (a folder in the trash puts what is inside there too). */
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

  /** Changes a name and/or tags (never touches the content), and optionally the folder it is in. Properties not mentioned are kept; a null value deletes one. */
  async patch(id: string, body: { name?: string; appProperties?: Record<string, string | null>; trashed?: boolean }, move?: { add: string; remove: readonly string[] }): Promise<DriveItem> {
    const params = new URLSearchParams({ fields: ITEM_FIELDS });
    if (move) {
      params.set('addParents', move.add);
      if (move.remove.length) params.set('removeParents', move.remove.join(','));
    }
    return this.json<DriveItem>(`${DRIVE_API}/files/${encodeURIComponent(id)}?${params}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** Moves an item into a folder (nothing to do when it is already the only place it is in). */
  async moveTo(item: DriveItem, parentId: string, body: { name?: string; appProperties?: Record<string, string | null> } = {}): Promise<DriveItem> {
    const parents = item.parents ?? [];
    if (parents.length === 1 && parents[0] === parentId) {
      return Object.keys(body).length ? this.patch(item.id, body) : item;
    }
    return this.patch(item.id, body, { add: parentId, remove: parents.filter((p) => p !== parentId) });
  }

  /**
   * Puts a folder in the bin (kept by Google for 30 days). The app does this ONLY to folders nobody browses (see `isInternalFolder`),
   * and only after a retirement period. Whatever is inside goes with it, including what the dentist added by hand and the app cannot see:
   * never call it on a patient, specialty or Photos folder.
   */
  async trash(id: string): Promise<void> {
    try {
      await this.patch(id, { trashed: true });
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
    }
    this.env.alive.delete(id);
  }

  /* ---- one at a time ---- */

  /**
   * Shares ONE run of `fn` between every caller that asks for the same `key` while it is running (and forgets it afterwards, failure
   * included). The work runs on the provider's shared view (its own signal and ONE retry policy, whoever asked first); each caller
   * waits for it against ITS OWN signal, so one caller cancelling never fails another, and one caller's retry rules never decide another's.
   */
  once<T>(key: string, fn: (shared: DriveCore) => Promise<T>): Promise<T> {
    let running = this.env.flights.get(key) as Promise<T> | undefined;
    if (!running) {
      const run = fn(this.env.shared ?? this).finally(() => {
        if (this.env.flights.get(key) === run) this.env.flights.delete(key);
      });
      run.catch(() => undefined);
      this.env.flights.set(key, run);
      running = run;
    }
    const mine = this.ownSignal;
    return mine === (this.env.shared ?? this).ownSignal ? running : raceAbort(running, mine);
  }

  /* ---- folders found by their tags ---- */

  /** Is this remembered folder still there (not in the bin, not retagged)? Asked once per folder per session. */
  private async alive(id: string, props: Props): Promise<boolean> {
    const at = this.env.alive.get(id);
    if (at !== undefined && this.env.now() - at < ALIVE_MS) return true;
    const item = await this.get(id);
    if (item && Object.entries(props).every(([k, v]) => item.appProperties?.[k] === v)) {
      this.env.alive.set(id, this.env.now());
      return true;
    }
    this.env.alive.delete(id);
    return false;
  }

  /** The folder a spec stands for: remembered (and still alive), else found by its tags, else made (with its parents). One find-or-create per folder at a time. */
  folderId(spec: FolderSpec): Promise<string> {
    return this.ensureFolder(spec).then((r) => r.id);
  }

  /** Like `folderId`, and says whether the folder had to be MADE (it was missing, in the bin, or never there). */
  ensureFolder(spec: FolderSpec): Promise<{ id: string; made: boolean }> {
    return this.once(`folder:${spec.key}`, async (c) => {
      const known = await c.cache.get(spec.key);
      if (known) {
        if (await c.alive(known, spec.props)) return { id: known, made: false };
        await c.cache.delete(spec.key);
      }
      const found = await c.findItem(spec.props);
      if (found) {
        await c.cache.set(spec.key, found.id);
        c.env.alive.set(found.id, c.env.now());
        return { id: found.id, made: false };
      }
      // The root is never made here once it has been confirmed: a new one would hide that everything in the old one is gone.
      if (spec.key === ROOT.key && c.env.rootLive) {
        c.env.rootLive = false;
        c.env.alive.clear();
        throw new RootGone('The CaseCapture folder is gone.');
      }
      const made = await c.withParent(spec.parent, (pid) => c.createFolder(spec.name, { ...spec.props, ...spec.extra }, pid), binned);
      const keep = await c.settleTwins(spec.props, made);
      // Only when the folder just made is the one that stays (if it lost to an existing root, nothing is new): remembered on the device, so a reload does not forget it.
      if (spec.key === ROOT.key && keep.id === made.id) {
        c.env.rootMadeQuietly = true;
        await c.cache.set(ROOT_MADE_KEY, '1');
      }
      await c.cache.set(spec.key, keep.id);
      c.env.alive.set(keep.id, c.env.now());
      return { id: keep.id, made: keep.id === made.id };
    });
  }

  private parentId(spec: FolderSpec): Promise<string> {
    return spec.resolve ? spec.resolve() : this.folderId(spec);
  }

  /**
   * Runs `fn` with a parent folder's id. When the parent turns out to be gone (a 404) or in the bin (what Drive made inside it reports
   * `trashed`: `binned` says so), the parent and everything remembered below it is forgotten, the parent is found or made again, the
   * case is flagged as "recreated" (pictures sent earlier cannot be trusted) and `fn` runs once more. Nothing made inside a binned
   * folder is ever reported as stored.
   */
  private async withParent<T>(parent: FolderSpec | null, fn: (parentId: string | null) => Promise<T>, binned?: (r: T) => boolean): Promise<T> {
    if (!parent) return fn(null);
    const id = await this.parentId(parent);
    let first: T | undefined;
    try {
      first = await fn(id);
      if (!binned?.(first)) return first;
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
    }
    await this.invalidate(parent, id);
    const second = await fn(await this.parentId(parent));
    if (binned?.(second)) throw new ServerError('Google Drive kept the file in the bin.', 502);
    return second;
  }

  /** A parent folder was found gone or binned: forget it (and, for a case folder, its sub-folders) and flag the case. */
  private async invalidate(parent: FolderSpec, id: string): Promise<void> {
    await this.cache.delete(parent.key);
    this.env.alive.delete(id);
    const caseId = parent.props.caseId;
    if (caseId) {
      this.env.recreated.add(caseId);
      this.env.photosVerified.delete(caseId);
      // The patient's folder itself: what is inside it went with it.
      if (parent.props.cc === 'casedir') await this.forgetCaseFolders(caseId);
    }
  }

  /** Forgets the remembered Photos / App backup / thumbs / originals folders of a case (and that they were checked). */
  async forgetCaseFolders(caseId: string): Promise<void> {
    this.env.recent.delete(caseId);
    this.env.photosVerified.delete(caseId);
    for (const k of ['photosdir', 'backupdir', 'thumbsdir', 'originalsdir']) {
      const key = `${k}:${caseId}`;
      const id = await this.cache.get(key);
      if (id) this.env.alive.delete(id);
      await this.cache.delete(key);
    }
  }

  /** Runs `fn` inside a folder (see `withParent`). */
  withFolder<T>(spec: FolderSpec, fn: (folderId: string) => Promise<T>, binned?: (r: T) => boolean): Promise<T> {
    return this.withParent(spec, (id) => fn(id!), binned);
  }

  /**
   * Right after a folder was made: look once more by its tags. Another tab or device may have made the same folder at the same moment
   * (a search may not see a folder made a second ago, so the answer of the create itself counts too). The OLDEST by Drive's own creation
   * time is kept (a tie goes to the smaller id, so every device agrees). Returns the keeper.
   */
  async settleTwins(props: Props, made: DriveItem): Promise<DriveItem> {
    const found = await this.listAll(props, ITEM_FIELDS);
    const all = found.some((f) => f.id === made.id) ? found : [...found, made];
    const [keep, ...twins] = oldestFirst(all);
    for (const twin of twins) await this.absorbTwin(keep!, twin);
    return keep!;
  }

  /* ---- twins: merged, never deleted ---- */

  /**
   * A second folder of something that must exist once. What the app can see inside it moves into the keeper (a folder of the same kind
   * on both sides is merged one level down; two copies of one FILE: the newer stays the real one and the older is kept as a copy). The
   * twin itself is then RETIRED: retagged so nobody picks it again, and renamed "(duplicate - you can delete it)" unless it is a folder
   * nobody browses. It is never trashed here, because the dentist may have added files to it that the app cannot see.
   */
  async absorbTwin(keep: DriveItem, twin: DriveItem): Promise<void> {
    if (keep.id === twin.id) return;
    await this.mergeAppFiles(keep.id, twin.id);
    await this.retire(twin, keep);
  }

  /** Moves what the app can see inside `twinId` into `keepId`. */
  async mergeAppFiles(keepId: string, twinId: string): Promise<void> {
    const [keepKids, twinKids] = await Promise.all([this.children(keepId), this.children(twinId)]);
    for (const kid of twinKids) {
      try {
        if (isFolder(kid)) {
          if (kid.appProperties?.cc === 'retired') continue; // already retired: it stays where it is
          const mate = kid.appProperties?.cc ? keepKids.find((k) => isFolder(k) && sameFolder(k, kid)) : undefined;
          if (mate) await this.absorbTwin(mate, kid);
          else await this.moveTo(kid, keepId);
          continue;
        }
        const id = identityOf(kid);
        const mate = id ? keepKids.find((k) => identityOf(k) === id) : undefined;
        if (mate) await this.reconcileFiles(keepId, mate, kid);
        else await this.moveTo(kid, keepId);
      } catch (e) {
        if (!(e instanceof NotFound)) throw e; // another device moved it first
      }
    }
  }

  /** Two copies of one file land in one folder: the newer stays the real one, the older is renamed "(older copy)" and retagged so no search finds it. Nothing is deleted. */
  async reconcileFiles(keepId: string, inKeeper: DriveItem, incoming: DriveItem): Promise<void> {
    const loser = isNewer(incoming, inKeeper) ? inKeeper : incoming;
    const winner = loser === inKeeper ? incoming : inKeeper;
    if (winner === incoming) await this.moveTo(incoming, keepId);
    await this.supersede(loser, keepId);
  }

  /** Keeps a file as an older copy: retagged (so it is no longer the file searched for) and renamed. */
  private olderNames = new Map<string, number>();
  async supersede(file: DriveItem, folderId: string): Promise<void> {
    const name = file.name ?? 'file';
    const dot = name.lastIndexOf('.');
    const label = this.env.labels().olderCopy;
    if (name.includes(`(${label}`)) {
      await this.moveTo(file, folderId, { appProperties: { cc: 'superseded', was: file.appProperties?.cc ?? '' } });
      return;
    }
    // The time is in the name so two older copies of one file can be told apart.
    // The dentist's own day and clock (not UTC), so the name matches what they remember; `HH-mm` because a colon cannot be in a file name.
    const at = this.env.now();
    const clock = zonedParts(at, userTimeZone());
    const stamp = `${localDay(at, userTimeZone())} ${String(clock.hour).padStart(2, '0')}-${String(clock.minute).padStart(2, '0')}`;
    // Two copies set aside in the same minute still get different names (a number after the time).
    const key = `${folderId}/${name}/${stamp}`;
    const n = (this.olderNames.get(key) ?? 0) + 1;
    this.olderNames.set(key, n);
    const tag = `(${label} ${stamp}${n > 1 ? ` ${n}` : ''})`;
    const renamed = dot > 0 ? `${name.slice(0, dot)} ${tag}${name.slice(dot)}` : `${name} ${tag}`;
    await this.moveTo(file, folderId, { name: renamed, appProperties: { cc: 'superseded', was: file.appProperties?.cc ?? '' } });
  }

  /** Marks a folder as a retired twin: found by `cc: 'retired'` only, never again as what it was. */
  async retire(item: DriveItem, keeper: DriveItem | null): Promise<void> {
    const p = item.appProperties ?? {};
    if (p.cc === 'retired') return;
    const internal = isInternalFolder(item);
    const body = {
      ...(!internal && item.name ? { name: item.name + this.env.labels().mergingSuffix } : {}),
      appProperties: { cc: 'retired', was: p.cc ?? '', rt: String(this.env.now()), ...(keeper ? { keep: keeper.id } : {}), ...(internal ? { int: '1' } : {}) },
    };
    await this.patch(item.id, body);
    this.env.alive.delete(item.id);
  }

  /**
   * The second step of removing a folder nobody browses: after the retirement period, a retired internal folder with nothing but empty
   * internal folders inside goes to the bin. Whatever was created inside a retired folder meanwhile (a device that had not heard) moves
   * to the keeper first. A folder that is not internal is never trashed, only left renamed.
   */
  async sweepRetired(minAgeMs: number): Promise<number> {
    let trashed = 0;
    const labels = this.env.labels();
    for (const r of await this.listAll({ cc: 'retired' }, ITEM_FIELDS)) {
      const p = r.appProperties ?? {};
      if (p.keep) {
        const keeper = await this.get(p.keep);
        if (keeper) await this.mergeAppFiles(keeper.id, r.id);
      }
      const old = this.env.now() - (Number(p.rt) || 0) >= minAgeMs;
      const empty = await this.onlyEmptyInternalOrNothing(r.id);
      if (p.int === '1') {
        if (old && empty) {
          await this.trash(r.id);
          trashed++;
        }
        continue;
      }
      // A twin that is not internal is never binned. It says "being merged" while a device that has not heard may still file there; once
      // nothing the app made is left in it for a whole look interval it says it can be deleted, and after a few more looks it is left alone.
      if (empty && old) {
        const ae = Number(p.ae) || 0;
        if (r.name?.endsWith(labels.mergingSuffix)) await this.patch(r.id, { name: r.name.slice(0, -labels.mergingSuffix.length) + labels.duplicateSuffix, appProperties: { ae: '1' } });
        else if (ae >= RETIRED_EMPTY_LOOKS) await this.patch(r.id, { appProperties: { cc: 'retireddone' } });
        else await this.patch(r.id, { appProperties: { ae: String(ae + 1) } });
      } else if (!empty && Number(p.ae)) await this.patch(r.id, { appProperties: { ae: null } });
    }
    return trashed;
  }

  /** No app-visible children at all (a retired duplicate of a patient folder that was merged away). */
  private async onlyEmptyInternalOrNothing(id: string): Promise<boolean> {
    // A retired twin inside it (already dealt with) does not count as something the app still needs there.
    for (const k of await this.children(id, 'id,mimeType,name,appProperties')) {
      if (k.appProperties?.cc === 'retired' || k.appProperties?.cc === 'retireddone') continue;
      if (!isFolder(k) || !(isInternalFolder(k))) return false;
      if (!(await this.onlyEmptyInternal(k.id))) return false;
    }
    return true;
  }

  /** Nothing the app can see is inside, apart from empty folders of its own. */
  private async onlyEmptyInternal(id: string): Promise<boolean> {
    for (const k of await this.children(id, 'id,mimeType,name,appProperties')) {
      if (!isFolder(k) || !(isInternalFolder(k) || (k.appProperties?.cc === 'retired' && k.appProperties.int === '1'))) return false;
      if (!(await this.onlyEmptyInternal(k.id))) return false;
    }
    return true;
  }

  /** The folder if it is still there and carries these tags: remembered id (or `hint`) first, then a search. Null when there is none. */
  async liveItem(key: string, props: Props, hint?: string | null): Promise<DriveItem | null> {
    const known = (await this.cache.get(key)) ?? hint ?? undefined;
    if (known) {
      const item = await this.get(known);
      // A remembered id must still be THIS folder (not one that was recycled, retired, or a wrong hint).
      if (item && Object.entries(props).every(([k, v]) => item.appProperties?.[k] === v)) return item;
      await this.cache.delete(key);
      this.env.alive.delete(known);
    }
    const found = await this.findItem(props);
    if (found) await this.cache.set(key, found.id);
    return found;
  }

  /* ---- the specialty folder and the patient's folder ---- */

  /**
   * The specialty's folder: found by its tag, else made with the name given (the app's language at that moment). Never renamed
   * afterwards, except once: a folder made from a stand-in name (the specialty was not known yet) takes the real name.
   */
  ensureSpecialtyDir(specialtyId: string, name: string, provisional = false): Promise<DriveItem> {
    const tag = specialtyTag(specialtyId);
    const props = { cc: 'specialtydir', specialty: tag };
    const key = `specdir:${tag}`;
    return this.once(`sp:${tag}`, async (c) => {
      const item = await c.liveItem(key, props);
      if (item) {
        if (item.appProperties?.src === 'fallback' && !provisional) return { ...item, ...(await c.patch(item.id, { name, appProperties: { src: null } })) };
        return item;
      }
      const made = await c.withParent(ROOT, (pid) => c.createFolder(name, { ...props, ...(provisional ? { src: 'fallback' } : {}) }, pid), binned);
      const keep = await c.settleTwins(props, made);
      await c.cache.set(key, keep.id);
      return keep;
    });
  }

  /**
   * After a twin of a case folder was merged away: a keeper that took "Ali (2)" only because its own twin was called "Ali" gets "Ali"
   * back, when the name is ours (its tag says so) and nothing else uses it. Only called after a merge, so a suffix stays stable otherwise.
   */
  async dropSuffix(item: DriveItem): Promise<DriveItem> {
    const m = /^(.*) \((\d+)\)$/.exec(item.name ?? '');
    const parent = item.parents?.[0];
    if (!m || !parent || nameTag(m[1]!) !== item.appProperties?.nm) return item;
    if (await this.nameTaken(parent, m[1]!, item.id)) return item;
    return { ...item, ...(await this.patch(item.id, { name: m[1]! })) };
  }

  /** Is a name taken by something in this folder (other than `exceptId`)? (A file the dentist added by hand is not seen: the app cannot know.) */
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
   * hand is left alone otherwise). `fresh` says it was made now; `hadMemory` that this device (or the case's record) remembered one.
   */
  ensureCaseDir(caseId: string, display?: CaseDisplay, hint?: string | null): Promise<DriveItem & { fresh?: boolean; hadMemory?: boolean }> {
    return this.once(`case:${caseId}`, async (c) => {
      if (display) c.env.displays.set(caseId, display);
      const d = display ?? c.env.displays.get(caseId);
      const key = `casedir:${caseId}`;
      const props = { cc: 'casedir', caseId };
      const known = (await c.cache.get(key)) ?? hint ?? undefined;
      const hadMemory = !!known;
      const item = await c.liveItem(key, props, hint);
      // The folder this device remembered is not the one found (gone, binned, or another one): what it remembers below it is wrong too.
      if (known && item?.id !== known) {
        await c.forgetCaseFolders(caseId);
        c.env.recreated.add(caseId);
      }
      if (!item) {
        await c.forgetCaseFolders(caseId);
        const want = d ?? fallbackDisplay(caseId);
        const made = await c.createCaseDir(caseId, want);
        const settled = await c.settleTwins(props, made);
        // A name that only took "(2)" because of a twin that is now merged away is given back.
        const keep = await c.dropSuffix(settled);
        await c.cache.set(key, keep.id);
        if (keep.id === made.id) return { ...made, ...keep, fresh: true, hadMemory };
        // A twin made elsewhere at the same moment is the older one: it stays; make it right below.
        return { ...(d ? await c.alignCaseDir(keep, caseId, d) : keep), hadMemory };
      }
      return { ...(d ? await c.alignCaseDir(item, caseId, d) : item), hadMemory };
    });
  }

  private async createCaseDir(caseId: string, want: CaseDisplay): Promise<DriveItem> {
    const sp = await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName, want.provisional);
    const name = await this.freeCaseName(sp.id, want.folderName, null, caseId);
    const tags = { cc: 'casedir', caseId, nm: nameTag(want.folderName), sp: specialtyTag(want.specialtyId), lay: LAYOUT };
    const make = (parentId: string) => this.createFolder(name, tags, parentId);
    const again = async (): Promise<DriveItem> => {
      // The specialty folder was retired or removed meanwhile: find or make it again.
      await this.cache.delete(`specdir:${specialtyTag(want.specialtyId)}`);
      return make((await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName, want.provisional)).id);
    };
    let made: DriveItem;
    try {
      made = await make(sp.id);
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      return again();
    }
    // A folder made inside a folder that went to the bin a moment ago is in the bin too: check once.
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
    if (move) parent = (await this.ensureSpecialtyDir(want.specialtyId, want.specialtyName, want.provisional)).id;
    const moving = move && parent !== null && parent !== oldParent;
    let name: string | undefined;
    if (rename) name = parent ? await this.freeCaseName(parent, want.folderName, item.id, caseId) : want.folderName;
    else if (moving && item.name && (await this.nameTaken(parent!, item.name, item.id))) name = await this.freeCaseName(parent!, want.folderName, item.id, caseId);
    const body = { ...(name ? { name } : {}), appProperties: { ...(rename || have.nm === undefined ? { nm: wantNm } : {}), ...(move || have.sp === undefined ? { sp: wantSp } : {}) } };
    const updated = await this.patch(item.id, body, moving ? { add: parent!, remove: item.parents ?? [] } : undefined);
    const next = { ...item, ...updated };
    await this.cache.set(`casedir:${caseId}`, item.id);
    if (rename && name) await this.renameExports(item.id, caseId, want.folderName);
    // The folder a case left (a specialty folder) is NOT removed, even when it looks empty: the app cannot see what the dentist keeps there.
    return next;
  }

  /**
   * The exported files of a case follow a renamed patient ("<Patient>.<ext>"). Each carries the tag of the name last applied: a file
   * the dentist renamed by hand is left alone (only an export made by an older app version, still called "<Name>_CaseCapture.<ext>", is renamed).
   */
  async renameExports(folderId: string, caseId: string, base: string): Promise<void> {
    const tag = nameTag(base);
    for (const f of await this.listAll({ cc: 'export', caseId }, 'id,name,parents,appProperties')) {
      if (f.parents && !f.parents.includes(folderId)) continue;
      const nm = f.appProperties?.nm;
      if (nm === tag) continue;
      const machine = /_CaseCapture\.[A-Za-z0-9]+$/.test(f.name ?? '');
      if (nm === undefined && !machine) {
        await this.patch(f.id, { appProperties: { nm: tag } });
        continue;
      }
      await this.patch(f.id, { name: exportFileName(base, extensionOf(f.name ?? '', 'pdf')), appProperties: { nm: tag } });
    }
  }

  /**
   * The pictures' names follow the case: a picture whose position or kind changed is renamed (a rename only, never a new upload).
   * One the dentist renamed by hand is left alone (a picture made by an older app version, with a name that is not the machine name,
   * only gets our tag). One an older app version put its machine name back over is named again. Two files for one picture (made by
   * two devices at once): the newer stays the real one, the older is kept as a copy.
   */
  async syncPhotoNames(caseId: string, names: Record<string, string>, facts?: Record<string, { full: number; thumb: number; stamp: number }>, stale?: Set<string>): Promise<Set<string>> {
    if (Object.keys(names).length === 0) return new Set();
    const files = await this.listAll({ cc: 'photo', caseId }, `id,name,size,parents,${withTimes('appProperties')}`);
    const byPhoto = new Map<string, DriveItem[]>();
    for (const f of files) {
      const id = f.appProperties?.photoId;
      if (id) byPhoto.set(id, [...(byPhoto.get(id) ?? []), f]);
    }
    const present = new Set<string>();
    for (const [photoId, copies] of byPhoto) {
      const fact = facts?.[photoId];
      // Which copy is real: by the content stamp. Copies sent by an older app version have none: the one whose size is the size of the
      // picture the device holds wins; with nothing to go by, the one changed last.
      const fits = (f: DriveItem) => fact !== undefined && Number(f.size) === fact.full;
      const [real, ...older] = [...copies].sort((x, y) => {
        const both = Number.isFinite(Number(x.appProperties?.st)) && Number.isFinite(Number(y.appProperties?.st));
        if (!both && fits(x) !== fits(y)) return fits(x) ? -1 : 1;
        return isNewer(x, y) ? -1 : isNewer(y, x) ? 1 : 0;
      });
      for (const o of older) await this.supersede(o, o.parents?.[0] ?? '');
      if (real) present.add(photoId);
      if (!real) continue;
      // The only copy was sent by an older app version (no stamp) and is not the size of the picture the device holds: it must be sent again, which stamps it.
      if (stale && real.appProperties?.st === undefined && fact !== undefined && real.size !== undefined && !fits(real)) stale.add(photoId);
      const props: Record<string, string> = {};
      // A picture sent by an older app version gets its stamp on first contact (one small metadata change), when it is the picture the device holds.
      if (real.appProperties?.st === undefined && fact !== undefined && fits(real)) props.st = String(fact.stamp);
      const want = names[photoId];
      let name: string | undefined;
      if (want) {
        const tag = nameTag(want);
        const have = real.appProperties?.nm;
        const machine = looksMachineNamed(real.name ?? '', photoId);
        const next = `${want}.${extensionOf(real.name ?? '', 'jpg')}`;
        if (have !== tag || machine) {
          props.nm = tag;
          // The dentist's own name (no tag of ours, not the machine name) is kept and only remembered as what we last saw.
          if (!(have === undefined && !machine) && real.name !== next) name = next;
        }
      }
      if (Object.keys(props).length > 0) await this.patch(real.id, { ...(name ? { name } : {}), appProperties: props });
    }
    return present;
  }

  /** Deletes a file for good (nothing to delete is fine). Used only for the pictures of a case the dentist deleted for good. */
  async deleteFile(id: string): Promise<void> {
    try {
      await this.send(`${DRIVE_API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
    }
  }

  /** Writes a file's content and details in place (and optionally moves it). False when the file does not exist (or is in the bin). */
  async patchContent(id: string, meta: unknown, media: Blob | string, mime: string, move?: { add: string; remove: readonly string[] }): Promise<boolean> {
    return (await this.patchContentItem(id, meta, media, mime, move)) !== null;
  }

  /** Like `patchContent`, and gives back what Drive says about the file afterwards (its tags, so a caller can tell a file that was kept as an older copy). Null when it does not exist or is in the bin. */
  async patchContentItem(id: string, meta: unknown, media: Blob | string, mime: string, move?: { add: string; remove: readonly string[] }): Promise<DriveItem | null> {
    const { body, contentType } = multipart(meta, media, mime);
    const moveQuery = move ? `&addParents=${encodeURIComponent(move.add)}${move.remove.length ? `&removeParents=${encodeURIComponent(move.remove.join(','))}` : ''}` : '';
    try {
      const res = await this.send(`${DRIVE_UPLOAD}/files/${encodeURIComponent(id)}?uploadType=multipart&fields=id,trashed,appProperties${moveQuery}`, { method: 'PATCH', headers: { 'Content-Type': contentType }, body });
      const item = (await res.json()) as DriveItem;
      return item.trashed ? null : item;
    } catch (e) {
      if (e instanceof NotFound) return null;
      throw e;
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

  /**
   * A case deleted for good: the app folder that held its backup is retired (to go to the bin after the retirement period, once only
   * empty internal folders are left in it). The patient's folder and Photos are NOT touched: the dentist's exported files and anything
   * they added by hand live there, and the app cannot see them. Returns the patient's folder (null when there is none).
   */
  async retireBackupFolders(caseId: string): Promise<DriveItem | null> {
    for (const b of await this.listAll({ cc: 'backupdir', caseId }, ITEM_FIELDS, { size: 10 })) await this.retire(b, null);
    for (const k of ['backupdir', 'thumbsdir', 'originalsdir']) await this.cache.delete(`${k}:${caseId}`);
    return this.findItem({ cc: 'casedir', caseId });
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

/** Fields plus the two times Drive gives (to order twins and copies). */
export const withTimes = (fields: string): string => (fields.includes('createdTime') ? fields : `${fields},createdTime,modifiedTime`);

/** Do two folders stand for the same thing (the same tags apart from the ones that record a name, a place or a version)? */
function sameFolder(a: DriveItem, b: DriveItem): boolean {
  const pa = a.appProperties ?? {};
  const pb = b.appProperties ?? {};
  return pa.cc === pb.cc && pa.caseId === pb.caseId && pa.specialty === pb.specialty;
}
