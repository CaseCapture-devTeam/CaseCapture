import type { RequestReason } from '@casecapture/shared';

/**
 * What the sync tells about its own requests, for the "Sync details" screen: which KIND of request it was, how long it took and how it ended.
 * Never the address, never a query, never a token or a name: only the kind, the time, the status, the answer in short words, the size and our own error code.
 */

/** 'token' = our server's Google access pass, 'refresh' = our server's session renewal, 'lock' = waiting for another window to finish ITS session renewal (not a request: the time is the wait), 'server' = anything else to our server. */
export type RequestKind = 'list' | 'details' | 'download' | 'upload' | 'write' | 'token' | 'refresh' | 'lock' | 'server' | 'other';

/** How a request ended when it did not come back with an answer. */
export type RequestFailure = 'timeout' | 'offline' | 'cancelled';

export interface RequestNote {
  kind: RequestKind;
  /** How long it took, in milliseconds. */
  ms: number;
  /** The HTTP status, or null when there was no answer. */
  status: number | null;
  failure?: RequestFailure;
  /** The answer in short words ("rate limited", "sign-in expired", "timed out", "no connection" ...): never a body, never an address. */
  reason?: RequestReason;
  /** Our own server's error code (`validation_failed`, `rate_limited` ...), never its message. */
  code?: string;
  /** Bytes moved: the size of the body sent, else the size of the answer, when the browser said. */
  bytes?: number;
  /** The reason it was tried again after this answer (a rate limit, a Google problem, ...); the retry is the next request of the same kind. */
  retried?: RequestReason;
}

/** A request that is tried again after a wait: why, how long the wait is, and which try this was. */
export interface RetryNote {
  kind: RequestKind;
  reason: RequestReason;
  waitMs: number;
  attempt: number;
}

/** Our own server's requests (the rest go to Google Drive). */
export const isOurServer = (kind: RequestKind): boolean => kind === 'token' || kind === 'refresh' || kind === 'server' || kind === 'lock';

/** The answer in short words from a status or a failure. `google` = the answer came from Google Drive (a 5xx is then "Google problem", else "our server problem"). */
export function reasonOf(status: number | null, failure: RequestFailure | undefined, google: boolean): RequestReason {
  if (failure === 'timeout') return 'timed_out';
  if (failure === 'offline') return 'no_connection';
  if (failure === 'cancelled') return 'cancelled';
  if (status === null) return 'other';
  if (status >= 200 && status < 400) return 'ok';
  if (status === 401) return 'sign_in_expired';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timed_out';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return google ? 'google_problem' : 'our_server_problem';
  return 'refused';
}

/** The kind of a Google Drive request, from its method and address (the address itself is never kept). */
export function driveRequestKind(method: string | undefined, url: string): RequestKind {
  const m = (method ?? 'GET').toUpperCase();
  if (url.includes('/upload/drive/') || m === 'PUT') return 'upload';
  if (m !== 'GET') return 'write';
  if (url.includes('alt=media')) return 'download';
  return /\/files(\?|$)/.test(url) ? 'list' : 'details';
}

/** A clock for timing a request (milliseconds; monotonic where the browser has one). */
export const clockMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
