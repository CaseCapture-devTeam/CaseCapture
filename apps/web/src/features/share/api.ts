import { SHARE_ID_RE, type CreateShareResponse, type ListSharesResponse, type ShareDto } from '@casecapture/shared';
import { authedCall, authedFile, isApiError, toApiError } from '@/features/auth/api';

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

/** Upload the encrypted page. The answer is the link's server side: its id and when it dies. */
export async function createShare(bytes: Uint8Array): Promise<ShareDto> {
  try {
    const res = await authedFile<CreateShareResponse>('POST', '/share', new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), 'application/octet-stream');
    return res.share;
  } catch (e) {
    const reason = isApiError(e) ? CREATE_CODES[e.code] : undefined;
    if (reason) throw new ShareCreateError(reason);
    throw e;
  }
}

/** The dentist's links that are alive, with how many there are and the most allowed. */
export const listShares = (): Promise<ListSharesResponse> => authedCall<ListSharesResponse>('GET', '/share');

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

/**
 * What anyone with the link downloads: the encrypted bytes, or `'gone'` when the link is dead (expired, revoked, never existed, or not a link at all).
 * No sign-in and no cookies are sent, and nothing is cached. A network failure throws (the viewer then offers "try again").
 */
export async function fetchPublicShare(id: string): Promise<Uint8Array | 'gone'> {
  if (!SHARE_ID_RE.test(id)) return 'gone';
  const res = await fetch(`/v1/public/share/${id}`, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/octet-stream' } });
  if (res.status === 404) return 'gone';
  if (!res.ok) throw await toApiError(res);
  return new Uint8Array(await res.arrayBuffer());
}
