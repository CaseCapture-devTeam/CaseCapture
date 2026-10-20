import { z } from 'zod';
import { DEFAULT_TIME_ZONE, addCalendarDays } from './dates.js';

/**
 * Share links: a dentist shares one case as an encrypted web page. The DEVICE builds the page and encrypts it (AES-GCM; the key lives only in the
 * link's `#fragment`, which browsers never send to a server) and uploads only the ciphertext. The server therefore knows nothing about the case:
 * no case id, no name, no specialty, no text. Constants and the lifetime rule live here so server and web agree.
 */

/**
 * A link stays open while people keep opening it: it dies this many days after its LAST open (every open renews it), or this many days after it was made if nobody ever
 * opened it. The owner can stop it any time; deleting the case stops it too.
 */
export const SHARE_IDLE_DAYS = 7;
/**
 * The server keeps a link alive this many days MORE than the 7 it promises. The date the dentist reads is 7 CALENDAR days after the last open at the same clock time in their own
 * time zone, which is up to an hour later than 7 x 24 hours when the clocks change in between; the link must never stop before the moment the dentist was shown.
 */
export const SHARE_SERVER_SLACK_DAYS = 1;
/** How many dentists may follow one shared case. */
export const SHARE_FOLLOWERS_MAX = 500;
/** How many shared cases one dentist may follow. */
export const SHARE_FOLLOWS_MAX = 200;
/** At most one "a case you follow was updated" notice per follower per link in this many hours. */
export const SHARE_UPDATE_NOTICE_HOURS = 12;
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
/**
 * The file store forgets the bytes by itself after this long (a backstop for bytes nobody purged). Every upload and every renewal starts it again, and a renewal happens
 * at most a day after the open that keeps the link alive, so the bytes always outlive the link by at least a day.
 */
export const SHARE_TTL_SECONDS = (SHARE_IDLE_DAYS + SHARE_SERVER_SLACK_DAYS + 2) * 86400;
/** An open renews the stored bytes' expiry only when the last renewal is older than this (one store write per link per day at most). */
export const SHARE_TTL_RENEW_MS = 86_400_000;

const DAY_MS = 86_400_000;

/**
 * When a link stops working as the DENTIST reads it (ms epoch): 7 calendar days after its LAST open, or after creation if nobody ever opened it, at the same clock time in
 * the dentist's time zone `tz`. Updating the copy does not renew it. (A stopped link is dead earlier; that is stored separately.)
 */
export function shareDiesAt(share: { createdAt: number; lastOpenedAt: number | null }, tz: string = DEFAULT_TIME_ZONE): number {
  return addCalendarDays(share.lastOpenedAt ?? share.createdAt, SHARE_IDLE_DAYS, tz);
}

/** When the SERVER really stops the link (ms epoch): never earlier than {@link shareDiesAt} in any time zone (a day of room, see {@link SHARE_SERVER_SLACK_DAYS}). */
export function shareStopsAt(share: { createdAt: number; lastOpenedAt: number | null }): number {
  return (share.lastOpenedAt ?? share.createdAt) + (SHARE_IDLE_DAYS + SHARE_SERVER_SLACK_DAYS) * DAY_MS;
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
  /** When the owner last replaced the shared copy; null = never. (The three fields below are always sent by the server; a client that talks to an older server must cope without them.) */
  updatedAt?: number | null;
  /** How many times the copy was replaced (0 = the first copy). */
  rev?: number;
  /** How many dentists follow this case. */
  followers?: number;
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

// ---------------------------------------------------------------- follow a shared case

/** One followed case as the follower's account lists it. It says nothing about the case: the title is read from the decrypted page on the follower's device. */
export interface ShareFollowDto {
  shareId: string;
  followedAt: number;
  /** False when the link was stopped, ended or removed: "This case is no longer shared". */
  alive: boolean;
  /** How many times the owner replaced the copy; the follower's app compares it with what it last opened. */
  rev: number;
  updatedAt: number | null;
}
/** `GET /v1/share/follows`: the follows of the signed-in dentist whose link row still exists (a link that was purged is simply missing: the app reads that as "no longer shared"). */
export interface ShareFollowsResponse {
  follows: ShareFollowDto[];
}
/** `POST /v1/share/:id/follow` and `DELETE /v1/share/:id/follow`. */
export interface ShareFollowResponse {
  ok: true;
  /** How many dentists follow it now (after a follow). */
  followers?: number;
}
/** Error codes of the follow routes. */
export const SHARE_FOLLOW_ERROR = { gone: 'share_gone', own: 'share_follow_own', followersFull: 'share_followers_full', followsFull: 'share_follows_full' } as const;
/** `PUT /v1/share/:id` answer: the link after the copy was replaced. */
export interface UpdateShareResponse {
  share: ShareDto;
}
