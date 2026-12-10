import type {
  AcceptInviteInput,
  AppConfigResponse,
  ClinicType,
  ContentResponse,
  DriveTokenRequest,
  DriveTokenResponse,
  Governorate,
  LegalDocResponse,
  LicenceClaims,
  ConfirmEmailResponse,
  MfaEnableResponse,
  MfaRequiredResponse,
  MfaSetupResponse,
  ProfileInput,
  Role,
  SyncRequest,
  PostIssuesAnswer,
  PostIssuesBody,
  PostSorterExamplesAnswer,
  PostSorterExamplesBody,
  SorterModel,
  ChargeRequest,
  ChargeResponse,
  SyncResponse,
} from '@casecapture/shared';
import { AUTH_CALL_HEADER } from '@casecapture/shared';
import { FILE_BASE_MS, SMALL_CALL_MS, SyncTimeoutError, fetchLimited, fileLimitMs } from '@/lib/timeLimit';
import { clockMs, reasonOf, type RequestNote } from '@/features/drive/netLog';
import { currentSessionId, currentTraceId, startTrace } from '@/features/diagnostics/session';
import { recordEvent } from '@/features/diagnostics/buffer';
import { traceOp } from '@/features/diagnostics/criticalOps';

/** Everything the web app knows about the CaseCapture server's sign-in API (all calls go to `/v1`). */

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  emailVerified: boolean;
  createdAt: string;
  /** "About your practice" answers. Missing (undefined) on a copy remembered before they existed on this device. */
  governorate?: Governorate | null;
  city?: string | null;
  mainSpecialty?: string | null;
  clinicType?: ClinicType | null;
  marketingOptIn?: boolean;
  /** When the account's Google Drive backup was last confirmed (ISO), or null. Missing on a copy remembered before it existed. A hint only, never a token. */
  driveConnectedAt?: string | null;
  /** The Google e-mail the account's backup uses, so another device can pick the same one. */
  driveAccountHint?: string | null;
}

export interface AuthPayload {
  user: UserDto;
  /** Short-lived pass (15 min). Kept in memory only — never written to storage. */
  accessToken: string;
  /** Signed licence card (JWT) — verified on the device with the public key. */
  licence: string;
  /** Staff only: two-step login is not switched on yet, so the console stays locked until it is. */
  mfaSetupRequired?: boolean;
}

/** What a login answers: a normal sign-in, or (staff with two-step login) "now enter your code". */
export type LoginResult = AuthPayload | MfaRequiredResponse;
export const isMfaRequired = (r: LoginResult): r is MfaRequiredResponse => 'mfaRequired' in r && r.mfaRequired === true;

export type MfaProof = { code: string; recoveryCode?: undefined } | { recoveryCode: string; code?: undefined };

export interface RegisterBody {
  name: string;
  phone: string;
  email: string;
  password: string;
  /** Invite code of the colleague who shared the link (optional; an unknown code is ignored by the server). */
  ref?: string;
  /** Where the dentist first met us: 'share' = opened a shared case link, 'file' = received an exported file, 'invite_step' = a colleague named them specialist of a stage, 'team' = a colleague invited them to a shared team case. */
  src?: 'share' | 'file' | 'invite_step' | 'team' | 'portfolio';
}

/**
 * A failed API call. `code` is a stable machine word (invalid_credentials, email_taken, offline, …) that the UI
 * translates; `fields` maps a form field to its own error code (from a 422 validation answer).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  /** For `invalid_event` answers: position of the refused event in the batch that was sent. */
  readonly index: number | null;
  /** Set to `'timeout'` when the request was given up on because the server did not answer in time (the code is still `offline`, so every screen treats it as "could not reach the server"). */
  reason: 'timeout' | null = null;

  constructor(status: number, code: string, message = code, fields: Record<string, string> = {}, index: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.index = index;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** The server sends validation problems as [{path, code}] (or a {field: code} map) — normalise to a map. */
function normaliseFields(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const item of raw as { path?: unknown; code?: unknown }[]) {
      if (typeof item?.path === 'string' && typeof item.code === 'string' && !(item.path in out)) out[item.path] = item.code;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/** Turn a non-2xx response into an ApiError. An empty / non-JSON server error means the server isn't answering properly. */
export async function toApiError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: unknown; message?: unknown; fields?: unknown; index?: unknown } } | null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const e = body?.error;
  if (typeof e?.code === 'string') {
    const index = typeof e.index === 'number' && Number.isInteger(e.index) && e.index >= 0 ? e.index : null;
    return new ApiError(res.status, e.code, typeof e.message === 'string' ? e.message : e.code, normaliseFields(e.fields), index);
  }
  return new ApiError(res.status, res.status >= 500 ? 'offline' : 'unknown', `HTTP ${res.status}`);
}

/* ------------------------------ transport ------------------------------ */

let accessToken: string | null = null;
export const setAccessToken = (t: string | null) => {
  accessToken = t;
};
export const getAccessToken = () => accessToken;

interface SendInit {
  method: string;
  body?: unknown;
  /** A multipart body (file upload). The browser sets the Content-Type with its boundary itself. */
  form?: FormData;
  /** A raw file as the whole body (for example the clinic logo, `image/png`). */
  raw?: { body: Blob; type: string };
  bearer?: string | null;
  accept?: string;
  /** Extra request headers (for example `If-Match`). */
  headers?: Record<string, string>;
  /** The time limit of this call (default: 30 s for a plain call, more when a file moves). */
  limitMs?: number;
}

/**
 * Told how long each request to OUR server took and how it ended (the kind, never the address): the sync's "Sync details" log hears it while a pass runs.
 * 'token' = the Google access pass, 'refresh' = the session renewal, 'lock' = time spent waiting for another window's renewal, 'server' = anything else.
 */
let observe: ((n: RequestNote) => void) | null = null;
export function setServerRequestObserver(fn: ((n: RequestNote) => void) | null): void {
  observe = fn;
}
/** Others who want to hear about every request to our server (the problem reports' daily tally). They are told the same notes, once each. */
const requestListeners = new Set<(n: RequestNote) => void>();
export function onServerRequest(fn: (n: RequestNote) => void): () => void {
  requestListeners.add(fn);
  return () => requestListeners.delete(fn);
}
const tellAll = (n: RequestNote): void => {
  try {
    observe?.(n);
  } catch {
    /* a note that cannot be kept never breaks a request */
  }
  for (const fn of requestListeners) {
    try {
      fn(n);
    } catch {
      /* a listener never breaks a request */
    }
  }
};
const kindOfPath = (path: string): RequestNote['kind'] => (path.startsWith('/drive/token') ? 'token' : path.startsWith('/auth/refresh') ? 'refresh' : 'server');

/** The `error.code` of one of our own error answers (a short word such as `validation_failed`), or undefined. The answer itself is left unread for the caller. */
async function errorCodeOf(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.clone().json()) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    return typeof code === 'string' && /^[a-z0-9_]{1,40}$/.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

async function send(path: string, init: SendInit): Promise<Response> {
  const headers: Record<string, string> = { Accept: init.accept ?? 'application/json', ...init.headers };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.raw) headers['Content-Type'] = init.raw.type;
  if (init.bearer) headers.Authorization = `Bearer ${init.bearer}`;
  // The two calls that use the sign-in cookie carry a header only our own app sends: it makes the browser ask first (CORS), and our server answers that question for our own address only,
  // so no other site can make a browser use the cookie for them.
  if (path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/mfa') || path.startsWith('/auth/refresh') || path.startsWith('/auth/logout')) headers[AUTH_CALL_HEADER] = '1';
  // No call may hang for ever: 30 s for a plain call, 120 s + 10 s per MB when a file goes up (a form's size is not known: 120 s), 120 s for a download.
  const limitMs = init.limitMs ?? (init.raw ? fileLimitMs(init.raw.body.size) : init.form ? FILE_BASE_MS : SMALL_CALL_MS);
  const started = clockMs();
  const kind = kindOfPath(path);
  const traceId = currentTraceId() ?? startTrace();
  headers['X-Session-Id'] = currentSessionId();
  headers['X-Client-Trace-Id'] = traceId;
  // (The problem reports' own send is not counted in the log or the totals, or it would count itself.)
  const tell = path.startsWith('/issues') ? () => undefined : tellAll;
  try {
    const res = await fetchLimited(
      (...a) => fetch(...a),
      `/v1${path}`,
      {
        method: init.method,
        headers,
        credentials: 'include',
        body: init.raw?.body ?? init.form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      },
      limitMs,
    );
    const ms = Math.round(clockMs() - started);
    const sent = init.raw ? init.raw.body.size : undefined;
    const answered = Number(res.headers?.get?.('content-length'));
    const bytes = sent ?? (Number.isFinite(answered) && answered > 0 ? answered : undefined);
    const serverTraceId = res.headers?.get?.('X-Trace-Id') ?? undefined;
    // Our own error code (never its message) says why a refusal happened; only read when the answer was an error.
    const code = res.ok ? undefined : await errorCodeOf(res);
    tell({ kind, ms, status: res.status, reason: code === 'rate_limited' ? 'rate_limited' : reasonOf(res.status, undefined, false), ...(code ? { code } : {}), ...(bytes ? { bytes } : {}) });
    recordEvent({ name: `api.${kind}`, status: res.ok ? 'ok' : 'error', serverTraceId, durationMs: ms });
    return res;
  } catch (e) {
    const failure = e instanceof SyncTimeoutError ? 'timeout' : 'offline';
    tell({ kind, ms: Math.round(clockMs() - started), status: null, failure, reason: reasonOf(null, failure, false) });
    recordEvent({ name: `api.${kind}`, status: failure === 'offline' ? 'offline' : 'error', durationMs: Math.round(clockMs() - started), detail: failure });
    // fetch only rejects when the request could not be made at all: no internet, server down, blocked; or it was given up on (too slow).
    const err = new ApiError(0, 'offline', e instanceof SyncTimeoutError ? 'Timed out' : 'Network unavailable');
    if (e instanceof SyncTimeoutError) err.reason = 'timeout';
    throw err;
  }
}

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    return undefined as T;
  }
}

/** A call that needs no sign-in. */
function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  return send(path, { method, body }).then((r) => parse<T>(r));
}

/* ------------------------------ silent refresh ------------------------------ */

type PayloadListener = (p: AuthPayload) => void;
const listeners = new Set<PayloadListener>();
/** Be told whenever a refresh (from any caller) returns a fresh user + licence. */
export function onAuthPayload(fn: PayloadListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let inflight: Promise<AuthPayload> | null = null;

/**
 * Take turns with the other tabs of this browser: only one tab swaps the cookie at a time. A tab that waited still
 * makes its own refresh afterwards (it needs its own access pass); the server forgives the quick repeat. Where the
 * Web Locks API is missing the call simply runs.
 */
export function withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks || typeof locks.request !== 'function') return run();
  const asked = clockMs();
  return locks.request('cc-refresh', () => {
    // (Another window may be renewing at the moment: the time spent waiting for it is told to the Sync details log.)
    const waited = Math.round(clockMs() - asked);
    if (waited >= 50) tellAll({ kind: 'lock', ms: waited, status: null });
    return run();
  }) as Promise<T>;
}

/**
 * Swap the 30-day "stay signed in" cookie for a fresh access pass. Concurrent callers share ONE request: the
 * server rotates the cookie on every use, so two parallel refreshes would make the second look like a stolen key.
 */
export function refreshSession(): Promise<AuthPayload> {
  return traceOp('auth.refresh', async () => {
    inflight ??= (async () => {
      try {
        const payload = await withRefreshLock(() => call<AuthPayload>('POST', '/auth/refresh'));
        accessToken = payload.accessToken;
        listeners.forEach((fn) => fn(payload));
        return payload;
      } catch (e) {
        if (isApiError(e) && e.status === 401) accessToken = null;
        throw e;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  });
}

/** A call that needs the access pass: on a 401 it refreshes once (shared) and retries once. */
async function authedRaw(method: string, path: string, opts: { body?: unknown; form?: FormData; raw?: { body: Blob; type: string }; accept?: string; headers?: Record<string, string>; limitMs?: number } = {}): Promise<Response> {
  if (!accessToken) await refreshSession();
  const used = accessToken;
  let res = await send(path, { method, ...opts, bearer: used });
  if (res.status === 401) {
    // If another caller already refreshed while this request was in flight, just retry with the new pass.
    if (accessToken === used) await refreshSession();
    res = await send(path, { method, ...opts, bearer: accessToken });
  }
  return res;
}

async function authed<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  return parse<T>(await authedRaw(method, path, { body, ...(headers ? { headers } : {}) }));
}

/* Building blocks for the other API clients (billing, admin): same pass handling and same errors. */

/** JSON call that needs no sign-in. */
export const publicCall = call;
/** JSON call with the access pass (one shared silent refresh + one retry on a 401). Optional extra request headers as the 4th argument. */
export const authedCall = authed;
/** Multipart upload with the access pass. */
export async function authedForm<T>(method: string, path: string, form: FormData): Promise<T> {
  return parse<T>(await authedRaw(method, path, { form }));
}
/** Upload one raw file (the whole body) with the access pass; the answer is JSON. */
export async function authedFile<T>(method: string, path: string, body: Blob, type: string, headers?: Record<string, string>): Promise<T> {
  return parse<T>(await authedRaw(method, path, { raw: { body, type }, headers }));
}
/** The whole response of a call with the access pass (same silent refresh + one retry on a 401), for a caller that reads headers or a status itself (ETag, 304). Network trouble still throws `offline`; a non-2xx answer is returned as it is. */
export const authedResponse = authedRaw;
/** Download a protected file (needs the Bearer header, so it cannot be an <img src>). */
export async function authedBlob(path: string): Promise<Blob> {
  const res = await authedRaw('GET', path, { accept: '*/*', limitMs: fileLimitMs() });
  if (!res.ok) throw await toApiError(res);
  return res.blob();
}

/* ------------------------------ endpoints ------------------------------ */

export const api = {
  async register(body: RegisterBody): Promise<AuthPayload> {
    const p = await call<AuthPayload>('POST', '/auth/register', body);
    accessToken = p.accessToken;
    return p;
  },
  async login(identifier: string, password: string, remember = true): Promise<LoginResult> {
    const p = await call<LoginResult>('POST', '/auth/login', { identifier, password, remember });
    if (!isMfaRequired(p)) accessToken = p.accessToken;
    return p;
  },
  /** Second step of a staff login: the 6-digit authenticator code, or one of the saved recovery codes. */
  async mfa(mfaToken: string, proof: MfaProof): Promise<AuthPayload> {
    const p = await call<AuthPayload>('POST', '/auth/mfa', { mfaToken, ...proof });
    accessToken = p.accessToken;
    return p;
  },
  mfaStatus: () => authed<{ enabled: boolean; required: boolean }>('GET', '/auth/mfa/status'),
  mfaSetup: () => authed<MfaSetupResponse>('POST', '/auth/mfa/setup'),
  mfaEnable: (code: string) => authed<MfaEnableResponse>('POST', '/auth/mfa/enable', { code }),
  acceptInvite: (body: AcceptInviteInput) => call<{ ok?: true }>('POST', '/auth/accept-invite', body),
  appConfig: () => call<AppConfigResponse>('GET', '/app-config'),
  legal: (doc: 'terms' | 'privacy') => call<LegalDocResponse>('GET', `/legal/${doc}`),
  updateProfile: (input: ProfileInput) => authed<{ user: UserDto }>('PATCH', '/me/profile', input),
  refresh: refreshSession,
  async logout(): Promise<void> {
    accessToken = null;
    await call<void>('POST', '/auth/logout');
  },
  forgot: (email: string) => call<{ ok: true }>('POST', '/auth/forgot', { email }),
  reset: (token: string, password: string) => call<{ ok: true }>('POST', '/auth/reset', { token, password }),
  verifyEmail: (token: string) => call<{ ok: true }>('POST', '/auth/verify-email', { token }),
  /** "Change my email": a confirmation link goes to the NEW address; nothing changes until it is opened. A wrong password is a 403 `invalid_credentials`. */
  requestEmailChange: (newEmail: string, password: string) => authed<{ ok: true }>('POST', '/me/email-change', { newEmail, password }),
  /** The link of the mail above: the account moves to the new address. */
  confirmEmail: (token: string) => call<ConfirmEmailResponse>('POST', '/auth/confirm-email', { token }),
  /** The link at the bottom of a marketing email: stops tips and offers by email. No sign-in; the token in the link is the proof. Safe to repeat. */
  unsubscribe: (token: string) => call<{ ok: true }>('POST', `/public/unsubscribe?token=${encodeURIComponent(token)}`),
  resendVerification: () => authed<{ ok: true }>('POST', '/auth/resend-verification'),
  me: () => authed<{ user: UserDto }>('GET', '/me'),
  /** "This account backs up to Google Drive" with the Google e-mail as a hint (never a token). `null` clears it. */
  setDriveHint: (email: string | null) => authed<{ ok: true }>('PUT', '/me/drive', { email }),
  clearDriveHint: () => authed<{ ok: true }>('DELETE', '/me/drive'),
  licence: () => authed<{ licence: string }>('GET', '/licence'),
  /** Send a batch of anonymous usage events; the answer carries a fresh licence card. */
  sync: (body: SyncRequest) => authed<SyncResponse>('POST', '/sync', body),
  /** A device hands in its problem reports and request tallies (features/issues). */
  issues: (body: PostIssuesBody) => authed<PostIssuesAnswer>('POST', '/issues', body),
  /** A device hands in what the dentist's sorting taught the photo sorter: fingerprints and kinds only, never a photo or any text (features/photos/sorter/share.ts). */
  sorterExamples: (body: PostSorterExamplesBody) => authed<PostSorterExamplesAnswer>('POST', '/sorter/examples', body),
  /** The shared photo-sorting model (a few prototype fingerprints per kind). */
  sorterModel: () => authed<SorterModel>('GET', '/sorter/model'),
  /** Ask the server to take one case (a new charge cycle) while online. 402 `no_allowance` = nothing covers it. Safe to repeat. */
  charge: (body: ChargeRequest) => authed<ChargeResponse>('POST', '/charges', body),
  /** Swap a Google sign-in code or refresh key for an access pass (our server holds the Google secret). Nothing is stored or logged there. */
  driveToken: (body: DriveTokenRequest) => authed<DriveTokenResponse>('POST', '/drive/token', body),
  /** The published dental content. `since` = the version this device holds; resolves undefined (HTTP 204) when it is up to date. */
  content: (since?: number) => authed<ContentResponse | undefined>('GET', since === undefined ? '/content' : `/content?since=${since}`),
};

export type { LicenceClaims };
