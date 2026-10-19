import {
  SHARE_CASE_HEADER,
  SHARE_HIDE_PATIENT_HEADER,
  SHARE_ID_RE,
  SHARE_KEY_BOX_HEADER,
  SHARE_KEY_BOX_RE,
  SHARE_REPLACE_HEADER,
  SHARE_SCOPE_HEADER,
  type CreateShareResponse,
  type ListSharesResponse,
  type ShareBeaconBody,
  type ShareDto,
  type ShareFollowDto,
  type ShareFollowResponse,
  type ShareFollowsResponse,
  type ShareForCaseResponse,
  type ShareScopeName,
  type UpdateShareResponse,
} from '@casecapture/shared';
import { authedCall, authedFile, isApiError, toApiError } from '@/features/auth/api';
import { readBodyBytes } from '@/lib/bodyProgress';

/**
 * The share-link calls of the server (`/v1/share`, `/v1/public/share/:id`). Only the ENCRYPTED page goes up; nothing here carries a case id,
 * a name or a specialty. Patient data is protected by the key in the link's `#fragment`, which no request ever contains.
 */

export type ShareCreateFailure = 'too_large' | 'limit_active' | 'limit_daily';

/** The server refused to make the link for a reason the dentist can act on (too big, or too many links). Any other failure is the usual `ApiError`. */
export class ShareCreateError extends Error {
  readonly reason: ShareCreateFailure;
  constructor(reason: ShareCreateFailure) {
    super(`share_${reason}`);
    this.name = 'ShareCreateError';
    this.reason = reason;
  }
}

const CREATE_CODES: Record<string, ShareCreateFailure> = {
  share_too_large: 'too_large',
  share_limit_active: 'limit_active',
  share_limit_daily: 'limit_daily',
};

/**
 * What a create tells the server besides the encrypted page. ONE CASE = ONE LINK on every device: the case's anonymous id, the link key LOCKED for the dentist's account
 * (`keyBox`; never the key itself) and the two choices. `replace` = "make a new link": the server stops the case's other alive links in the same step.
 */
export interface ShareCreateMeta {
  caseRef: string;
  keyBox: string | null;
  scope: ShareScopeName;
  hidePatient: boolean;
  replace: boolean;
}

/** Upload the encrypted page. The answer is the link's server side: its id and when it dies. */
export async function createShare(bytes: Uint8Array, meta?: ShareCreateMeta): Promise<ShareDto> {
  const headers: Record<string, string> | undefined = meta
    ? {
        [SHARE_CASE_HEADER]: meta.caseRef,
        ...(meta.keyBox ? { [SHARE_KEY_BOX_HEADER]: meta.keyBox } : {}),
        [SHARE_SCOPE_HEADER]: meta.scope,
        [SHARE_HIDE_PATIENT_HEADER]: meta.hidePatient ? '1' : '0',
        ...(meta.replace ? { [SHARE_REPLACE_HEADER]: '1' } : {}),
      }
    : undefined;
  try {
    const res = await authedFile<CreateShareResponse>('POST', '/share', new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), 'application/octet-stream', headers);
    return res.share;
  } catch (e) {
    const reason = isApiError(e) ? CREATE_CODES[e.code] : undefined;
    if (reason) throw new ShareCreateError(reason);
    throw e;
  }
}

/** The dentist's links that are alive, with how many there are and the most allowed. */
export const listShares = (): Promise<ListSharesResponse> => authedCall<ListSharesResponse>('GET', '/share');

/**
 * The dentist's ALIVE links of one case (newest first) with their locked keys, from any device. An answer that does not look like links, and a server that does not know the route, count as
 * "none". Other failures (offline...) throw.
 */
export async function listSharesForCase(ref: string): Promise<ShareDto[]> {
  try {
    const res = await authedCall<ShareForCaseResponse | undefined>('GET', `/share/case/${ref}`);
    const shares = Array.isArray(res?.shares) ? res.shares : [];
    return shares
      .filter((s) => !!s && typeof s.id === 'string' && SHARE_ID_RE.test(s.id))
      .map((s) => ({ ...s, keyBox: typeof s.keyBox === 'string' && SHARE_KEY_BOX_RE.test(s.keyBox) ? s.keyBox : null }));
  } catch (e) {
    if (isApiError(e) && e.status === 404) return [];
    throw e;
  }
}

/** Stop a link for good. Resolves true when it was stopped, false when the server no longer knew it (already dead or revoked). Other failures (offline...) throw. */
export async function revokeShare(id: string): Promise<boolean> {
  if (!SHARE_ID_RE.test(id)) return false;
  try {
    await authedCall<unknown>('DELETE', `/share/${id}`);
    return true;
  } catch (e) {
    if (isApiError(e) && e.status === 404) return false;
    throw e;
  }
}

/** "Update the shared copy": the new encrypted page replaces the old one under the SAME link (same id, same key). False when the link is gone (it ended or was stopped). Other failures throw. */
export async function updateShareCopy(id: string, bytes: Uint8Array): Promise<ShareDto | 'gone'> {
  if (!SHARE_ID_RE.test(id)) return 'gone';
  try {
    const res = await authedFile<UpdateShareResponse>('PUT', `/share/${id}`, new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), 'application/octet-stream');
    return res.share;
  } catch (e) {
    if (isApiError(e) && e.status === 404) return 'gone';
    if (isApiError(e) && e.code === 'share_too_large') throw new ShareCreateError('too_large');
    throw e;
  }
}

/**
 * "Lock the key of an older link": this device holds the key of a link the server has no locked key for; it sends the key locked for the ACCOUNT (never the key itself) and the case's
 * anonymous id, so every other device of the dentist can show the same link. Resolves with the link as the server now has it, or null when the link is gone. Other failures throw.
 */
export async function putShareKeyBox(id: string, caseRef: string, keyBox: string): Promise<ShareDto | null> {
  if (!SHARE_ID_RE.test(id)) return null;
  try {
    const res = await authedCall<UpdateShareResponse>('PUT', `/share/${id}/box`, undefined, { [SHARE_CASE_HEADER]: caseRef, [SHARE_KEY_BOX_HEADER]: keyBox });
    return res.share;
  } catch (e) {
    if (isApiError(e) && e.status === 404) return null;
    throw e;
  }
}

/** The failures of a follow the follower can act on. */
export type ShareFollowFailure = 'gone' | 'own' | 'followers_full' | 'follows_full';
export class ShareFollowError extends Error {
  readonly reason: ShareFollowFailure;
  constructor(reason: ShareFollowFailure) {
    super(`share_follow_${reason}`);
    this.name = 'ShareFollowError';
    this.reason = reason;
  }
}
const FOLLOW_CODES: Record<string, ShareFollowFailure> = { share_gone: 'gone', share_follow_own: 'own', share_followers_full: 'followers_full', share_follows_full: 'follows_full' };

/** "Follow this case" (signed in). Idempotent. Resolves with how many dentists follow it now. */
export async function followShareLink(id: string): Promise<number> {
  try {
    const res = await authedCall<ShareFollowResponse>('POST', `/share/${id}/follow`);
    return res.followers ?? 0;
  } catch (e) {
    const reason = isApiError(e) ? FOLLOW_CODES[e.code] : undefined;
    if (reason) throw new ShareFollowError(reason);
    throw e;
  }
}

/** Stop following. Idempotent. */
export async function unfollowShareLink(id: string): Promise<void> {
  if (!SHARE_ID_RE.test(id)) return;
  await authedCall<ShareFollowResponse>('DELETE', `/share/${id}/follow`);
}

/** The signed-in dentist's follows the server still knows (a link that was purged is simply missing). */
export async function listFollowedShares(): Promise<ShareFollowDto[]> {
  const res = await authedCall<ShareFollowsResponse | undefined>('GET', '/share/follows');
  return Array.isArray(res?.follows) ? res.follows.filter((f) => !!f && typeof f.shareId === 'string' && SHARE_ID_RE.test(f.shareId)) : [];
}

/**
 * What anyone with the link downloads: the encrypted bytes, or `'gone'` when the link is dead (expired, revoked, never existed, or not a link at all).
 * No sign-in and no cookies are sent, and nothing is cached. A network failure throws (the viewer then offers "try again").
 */
export async function fetchPublicShare(id: string, onProgress?: (fraction: number | null) => void): Promise<Uint8Array | 'gone'> {
  if (!SHARE_ID_RE.test(id)) return 'gone';
  const res = await fetch(`/v1/public/share/${id}`, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/octet-stream' } });
  if (res.status === 404) return 'gone';
  if (!res.ok) throw await toApiError(res);
  return readBodyBytes(res, onProgress);
}

/**
 * "Somebody opened this link": the anonymous visit id of this browser (see visit.ts), once per page view. Nothing else is sent: no key, no page. Any
 * failure is ignored (a visit that could not be counted must never get in the reader's way).
 */
export async function postShareVisit(id: string, visitor: string): Promise<void> {
  if (!SHARE_ID_RE.test(id)) return;
  try {
    await fetch(`/v1/public/share/${id}/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitor }),
      cache: 'no-store',
      credentials: 'omit',
      keepalive: true,
    });
  } catch {
    /* offline or blocked: the visit is simply not counted */
  }
}

/**
 * The progress of a visit (seconds on the page, furthest scroll, a tapped button). `navigator.sendBeacon` survives a closing tab; where it is missing
 * or refuses, a `keepalive` request does the same job. The body is plain text holding the JSON, which the server accepts for exactly this reason.
 * Fire and forget: never throws, never waits.
 */
export function sendShareBeacon(id: string, body: ShareBeaconBody): void {
  if (!SHARE_ID_RE.test(id)) return;
  const url = `/v1/public/share/${id}/beacon`;
  const json = JSON.stringify(body);
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url, json)) return;
  } catch {
    /* fall through to fetch */
  }
  try {
    void fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: json, cache: 'no-store', credentials: 'omit', keepalive: true }).catch(() => undefined);
  } catch {
    /* nothing more to try */
  }
}
