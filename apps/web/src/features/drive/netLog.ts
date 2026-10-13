/**
 * What the sync tells about its own requests, for the "Sync details" screen: which KIND of request it was, how long it took and how it ended.
 * Never the address, never a query, never a token or a name: only the kind, the time and the status.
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
