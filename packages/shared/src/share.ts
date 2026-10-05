/**
 * Share links: a dentist shares one case as an encrypted web page. The DEVICE builds the page and encrypts it (AES-GCM; the key lives only in the
 * link's `#fragment`, which browsers never send to a server) and uploads only the ciphertext. The server therefore knows nothing about the case:
 * no case id, no name, no specialty, no text. Constants and the lifetime rule live here so server and web agree.
 */

/** A link nobody has opened dies after this many days. */
export const SHARE_UNOPENED_DAYS = 7;
/** Once someone opens a link it lives this many hours more (a second person's open does not restart the clock). */
export const SHARE_OPEN_WINDOW_HOURS = 24;
/** The largest encrypted page the server accepts. */
export const SHARE_MAX_BYTES = 10 * 1024 * 1024;
/** How many alive links one dentist may have at the same time. */
export const SHARE_MAX_ACTIVE = 5;
/** How many links one dentist may create in any 24 hours. */
export const SHARE_DAILY_CREATE_LIMIT = 10;
/** A share id: 16 URL-safe characters (12 random bytes, base64url). */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/** The file store forgets the bytes by itself after this long (a backstop: the longest possible life is 7 days). */
export const SHARE_TTL_SECONDS = 8 * 86400;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * When a link stops working (ms epoch): 7 days after creation if nobody opened it, otherwise 24 hours after the FIRST open.
 * There is no way to extend a link. (A revoked link is dead earlier; that is stored separately.)
 */
export function shareDiesAt(share: { createdAt: number; firstOpenedAt: number | null }): number {
  return share.firstOpenedAt !== null ? share.firstOpenedAt + SHARE_OPEN_WINDOW_HOURS * HOUR_MS : share.createdAt + SHARE_UNOPENED_DAYS * DAY_MS;
}

/** What the owner sees of one link. Nothing here describes the case. */
export interface ShareDto {
  id: string;
  createdAt: number;
  firstOpenedAt: number | null;
  diesAt: number;
  size: number;
  openCount: number;
  lastOpenedAt: number | null;
}

export interface CreateShareResponse {
  share: ShareDto;
}

export interface ListSharesResponse {
  shares: ShareDto[];
  /** How many links are alive now. */
  active: number;
  /** The most alive links allowed at once. */
  max: number;
}
