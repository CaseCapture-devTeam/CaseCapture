import type { LicenceClaims, SyncRequest, SyncResponse } from '@casecapture/shared';

/** Everything the web app knows about the CaseCapture server's sign-in API (all calls go to `/v1`). */

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'user' | 'admin';
  emailVerified: boolean;
  createdAt: string;
}

export interface AuthPayload {
  user: UserDto;
  /** Short-lived pass (15 min). Kept in memory only — never written to storage. */
  accessToken: string;
  /** Signed licence card (JWT) — verified on the device with the public key. */
  licence: string;
}

export interface RegisterBody {
  name: string;
  phone: string;
  email: string;
  password: string;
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

async function send(path: string, init: { method: string; body?: unknown; bearer?: string | null }): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bearer) headers.Authorization = `Bearer ${init.bearer}`;
  try {
    return await fetch(`/v1${path}`, {
      method: init.method,
      headers,
      credentials: 'include',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    // fetch only rejects when the request could not be made at all: no internet, server down, blocked.
    throw new ApiError(0, 'offline', 'Network unavailable');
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
 * Swap the 30-day "stay signed in" cookie for a fresh access pass. Concurrent callers share ONE request: the
 * server rotates the cookie on every use, so two parallel refreshes would make the second look like a stolen key.
 */
export function refreshSession(): Promise<AuthPayload> {
  inflight ??= (async () => {
    try {
      const payload = await call<AuthPayload>('POST', '/auth/refresh');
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
}

/** A call that needs the access pass: on a 401 it refreshes once (shared) and retries once. */
async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!accessToken) await refreshSession();
  const used = accessToken;
  let res = await send(path, { method, body, bearer: used });
  if (res.status === 401) {
    // If another caller already refreshed while this request was in flight, just retry with the new pass.
    if (accessToken === used) await refreshSession();
    res = await send(path, { method, body, bearer: accessToken });
  }
  return parse<T>(res);
}

/* ------------------------------ endpoints ------------------------------ */

export const api = {
  async register(body: RegisterBody): Promise<AuthPayload> {
    const p = await call<AuthPayload>('POST', '/auth/register', body);
    accessToken = p.accessToken;
    return p;
  },
  async login(identifier: string, password: string): Promise<AuthPayload> {
    const p = await call<AuthPayload>('POST', '/auth/login', { identifier, password });
    accessToken = p.accessToken;
    return p;
  },
  refresh: refreshSession,
  async logout(): Promise<void> {
    accessToken = null;
    await call<void>('POST', '/auth/logout');
  },
  forgot: (email: string) => call<{ ok: true }>('POST', '/auth/forgot', { email }),
  reset: (token: string, password: string) => call<{ ok: true }>('POST', '/auth/reset', { token, password }),
  verifyEmail: (token: string) => call<{ ok: true }>('POST', '/auth/verify-email', { token }),
  resendVerification: () => authed<{ ok: true }>('POST', '/auth/resend-verification'),
  me: () => authed<{ user: UserDto }>('GET', '/me'),
  licence: () => authed<{ licence: string }>('GET', '/licence'),
  /** Send a batch of anonymous usage events; the answer carries a fresh licence card. */
  sync: (body: SyncRequest) => authed<SyncResponse>('POST', '/sync', body),
};

export type { LicenceClaims };
