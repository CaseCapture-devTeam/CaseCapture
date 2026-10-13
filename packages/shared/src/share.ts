import { z } from 'zod';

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
/**
 * One case = one link on every device. The server remembers which CASE a link was made for (the case's anonymous sync id, a random UUID that tells nothing about
 * the patient), a LOCKED copy of the link key (a "box" only a device holding the dentist's account lock can open, so the server can never read the key) and the
 * dentist's two choices. A second device asks "which links does this case have?" and shows the same link instead of making another.
 */
/** On create: the case (its sync id, a UUID) this link is for. */
export const SHARE_CASE_HEADER = 'x-share-case';
/** On create: the link key locked for the dentist's account (see `SHARE_KEY_BOX_RE`). The server stores it and can never open it. */
export const SHARE_KEY_BOX_HEADER = 'x-share-key-box';
/** On create: what the page holds, 'highlights' or 'full'. */
export const SHARE_SCOPE_HEADER = 'x-share-scope';
/** On create: `1` = the patient's name is left off the page, `0` = it is on. */
export const SHARE_HIDE_PATIENT_HEADER = 'x-share-hide-patient';
/** On create: `1` = "make a NEW link for this case": the dentist's other alive links of this case are stopped in the same step (on every device). */
export const SHARE_REPLACE_HEADER = 'x-share-replace';
/** A locked key as the header carries it: 342 characters (RSA-OAEP 2048), base64url. The same shape as a patient page's box. */
export const SHARE_KEY_BOX_RE = /^[A-Za-z0-9_-]{342}$/;
/** What a share link can hold. */
export const SHARE_SCOPES = ['highlights', 'full'] as const;
export type ShareScopeName = (typeof SHARE_SCOPES)[number];

/** A share id: 16 URL-safe characters (12 random bytes, base64url). */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/**
 * The anonymous visit id an OUTSIDER's browser makes up (16-32 URL-safe random characters) when it opens a share link. It identifies nothing
 * about the person: it is not derived from anything, it is stored only in that browser, and it is the only thing the visit funnel keys on.
 */
export const SHARE_VISITOR_RE = /^[A-Za-z0-9_-]{16,32}$/;
/** Visit rows are deleted after this many days (lazily, when the owner opens Insights). */
export const SHARE_VISIT_RETENTION_DAYS = 180;
/** The longest time on the page a beacon may report (24 hours, in seconds). */
export const SHARE_VISIT_MAX_SECONDS = 86_400;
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

/** What the owner sees of one link. Nothing here describes the case: `caseRef` is its anonymous id and `keyBox` an opaque locked key only the owner's devices can open. */
export interface ShareDto {
  id: string;
  createdAt: number;
  firstOpenedAt: number | null;
  diesAt: number;
  size: number;
  openCount: number;
  lastOpenedAt: number | null;
  /** The case (its anonymous sync id) this link was made for; null for a link made before links knew their case. */
  caseRef: string | null;
  /** The link key locked for the dentist's account; null for a link made without one. */
  keyBox: string | null;
  /** What the page holds; null when not told. */
  scope: ShareScopeName | null;
  /** Whether the patient's name is left off; null when not told. */
  hidePatient: boolean | null;
}

export interface CreateShareResponse {
  share: ShareDto;
}

/** `GET /v1/share/case/:ref`: the dentist's alive links of one case, newest first (empty when there are none). */
export interface ShareForCaseResponse {
  shares: ShareDto[];
}

export interface ListSharesResponse {
  shares: ShareDto[];
  /** How many links are alive now. */
  active: number;
  /** The most alive links allowed at once. */
  max: number;
}

// ---------------------------------------------------------------- anonymous visit funnel (what an outsider's browser reports)

/** `POST /v1/public/share/:id/visit` body: the browser's random visit id. */
export const shareVisitBodySchema = z.strictObject({ visitor: z.string().regex(SHARE_VISITOR_RE) });
export type ShareVisitBody = z.infer<typeof shareVisitBodySchema>;

/**
 * The button a visitor tapped, as stored in `share_visits.cta` (the column has a CHECK on exactly these names; migration 0037 widened it).
 * The invitation to sign up has three places: the top bar (`signup`), the card at the end of the case (`signup_end`) and the bar that slides up
 * while reading (`signup_nudge`). `login` is the "Log in" button. `forward` is the quiet "Forward" button (the visitor passed the case on): it is NOT a sign-up tap, so the
 * sign-up numbers never include it (migration 0038 widened the column's CHECK).
 */
export const SHARE_CTAS = ['signup', 'login', 'signup_end', 'signup_nudge', 'forward'] as const;
export type ShareCta = (typeof SHARE_CTAS)[number];

/** What the public page may report: the same names that are stored. */
export const SHARE_BEACON_CTAS = SHARE_CTAS;

/** The three places that invite a visitor to sign up (the Insights "tapped sign-up" number is the sum of all three). */
export const SHARE_SIGNUP_CTAS = ['signup', 'signup_end', 'signup_nudge'] as const;

/**
 * `POST /v1/public/share/:id/beacon` body (sent with `navigator.sendBeacon`, so usually `text/plain` holding this JSON). `seconds` is the time on
 * the page so far, `scroll` the furthest point reached (percent of the page), `cta` the button tapped, if any.
 */
export const shareBeaconBodySchema = z.strictObject({
  visitor: z.string().regex(SHARE_VISITOR_RE),
  seconds: z.number().int().min(0).max(SHARE_VISIT_MAX_SECONDS),
  scroll: z.number().int().min(0).max(100),
  cta: z.enum(SHARE_BEACON_CTAS).optional(),
});
export type ShareBeaconBody = z.infer<typeof shareBeaconBodySchema>;

/** Answer of the visit route. Nothing else is ever echoed. */
export interface ShareVisitResponse {
  ok: true;
}
