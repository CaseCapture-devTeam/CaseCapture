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
/**
 * How many alive links one dentist may have at the same time, by what they pay for: the free trial 2, a wallet-only dentist 3, Basic 5, Pro 15 (the owner can change each in the Console:
 * a plan's own number is `features.shareLinks`; the trial's and the wallet's are two settings). `SHARE_MAX_ACTIVE` is the old fixed limit (Basic's number), kept for code that has no plan to ask.
 */
export const SHARE_MAX_ACTIVE = 5;
export const SHARE_LINKS_DEFAULTS = { trial: 2, wallet: 3, basic: 5, pro: 15 } as const;
export type SharePlanKind = keyof typeof SHARE_LINKS_DEFAULTS;
export const SHARE_LINKS_MIN = 1;
export const SHARE_LINKS_MAX = 200;
/** The app_settings keys of the trial's and the wallet-only dentist's number of live links. */
export const SHARE_LINKS_TRIAL_KEY = 'share_links_trial';
export const SHARE_LINKS_WALLET_KEY = 'share_links_wallet';
/** The plan's own number of live links when the plan does not say (by its code; any other paid plan counts like Basic). */
export function shareLinksFor(kind: SharePlanKind): number {
  return SHARE_LINKS_DEFAULTS[kind];
}
/** "One more link": 1 credit keeps one extra link for this many days; renewing is another credit for another 30 days. */
export const SHARE_EXTRA_DAYS = 30;
/** In the wallet ledger the credit of an extra link / of a link's PDF download is a 'charge' row with these cycles (an export's start at 1, a page 0, a team case -1, the video -2, the clean video -3). */
export const SHARE_EXTRA_WALLET_CYCLE = -4;
export const SHARE_DOWNLOAD_WALLET_CYCLE = -5;
/** The largest encrypted PDF a link may carry (its own limit, besides the page's). */
export const SHARE_PDF_MAX_BYTES = 15 * 1024 * 1024;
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
  /** Pro: the readable name in the address (`/dr/<handle>/<slug>`); null/missing = the plain `/s/<id>` address. */
  slug?: string | null;
  /** The portfolio handle the readable address starts with (sent with `slug`); null when the dentist has none. */
  handle?: string | null;
  /** Pro: this link never ends by itself (the 7-days-after-the-last-open rule is off). */
  noExpiry?: boolean;
  /** The link asks for a password: it opens WITHOUT the key part of the address (the key is wrapped by the password on the dentist's device). */
  hasPassword?: boolean;
  /** "One more link": when this link rides on a paid extra, when that extra ends (ms); null/missing = a link of the plan. */
  extraEndsAt?: number | null;
  /** The viewer may download the case as a PDF (the page's second encrypted file is there). */
  download?: boolean;
}

/** `PUT /v1/share/:id/options` (Pro): any of these may be sent; `null` clears. */
export interface ShareOptionsBody {
  /** The readable name (see {@link SHARE_SLUG_RE}); the dentist needs a portfolio address first. */
  slug?: string | null;
  noExpiry?: boolean;
  /** The page key wrapped by a password-made key (see {@link SHARE_PW_BOX_RE}); `null` = no password any more. */
  pwBox?: string | null;
}

/** The readable name of a link in its address: lower-case letters, digits and single dashes, 1 to 60 characters. */
export const SHARE_SLUG_MAX = 60;
export const SHARE_SLUG_RE = /^[a-z0-9](?:-?[a-z0-9]){0,59}$/;
/** Words that can never be a link's name (they would shadow the app's own addresses). */
const SHARE_SLUG_RESERVED = new Set(['pic', 'report', 'new', 'edit', 'admin', 'api']);
export function isShareSlug(x: unknown): x is string {
  return typeof x === 'string' && SHARE_SLUG_RE.test(x) && !SHARE_SLUG_RESERVED.has(x);
}
/** A readable name from the case's own title ("Class II case" -> "class-ii-case"); '' when nothing usable is left. Latin letters and digits only (an Arabic title falls back to the caller's default). */
export function shareSlugFrom(text: string): string {
  const base = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SHARE_SLUG_MAX)
    .replace(/-+$/, '');
  return isShareSlug(base) ? base : '';
}
/**
 * A password-locked page key as the server stores it and the viewer fetches it: `v1.<PBKDF2 rounds>.<salt, 22 characters>.<the 32-byte page key sealed by the password-made key, 86 characters>`.
 * The server stores it as it comes (it can open nothing). At least 210,000 rounds of PBKDF2-SHA256.
 */
export const SHARE_PW_ITERATIONS = 310_000;
export const SHARE_PW_ITERATIONS_MIN = 210_000;
export const SHARE_PW_ITERATIONS_MAX = 2_000_000;
export const SHARE_PW_MIN_CHARS = 6;
export const SHARE_PW_BOX_RE = /^v1\.\d{6,7}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{86}$/;
/** Whether a password box asks for enough PBKDF2 rounds (and not an absurd number that would freeze a viewer's phone). */
export function sharePwRoundsOk(pwBox: string): boolean {
  const n = Number(pwBox.split('.')[1]);
  return Number.isInteger(n) && n >= SHARE_PW_ITERATIONS_MIN && n <= SHARE_PW_ITERATIONS_MAX;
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
  /** The most alive links allowed at once, paid extras included (`baseMax` + `extras`). */
  max: number;
  /** What the plan itself holds (without extras). Missing from an older server: `max` stands. */
  baseMax?: number;
  /** What the dentist pays for, which decides the number: 'trial' | 'wallet' | 'basic' | 'pro'. Missing from an older server. */
  plan?: SharePlanKind;
  /** Paid extras alive now (each adds one to the cap). */
  extras?: number;
  /** The Pro-only things are available (readable address, no expiry, password, insights, questions, PDF included). */
  pro?: boolean;
}

/**
 * `POST /v1/share/extras`: "One more link" (1 credit, 30 days). `id` is made by the device (a UUID) so a retry never charges twice. With `shareId` the new 30 days are added to that link's
 * extra (a renewal: it starts when the old one ends, or now when it already ended).
 */
export interface BuyShareExtraBody {
  id: string;
  shareId?: string;
}
export interface ShareExtraDto {
  id: string;
  shareId: string | null;
  startsAt: number;
  endsAt: number;
}
export interface BuyShareExtraResponse {
  extra: ShareExtraDto;
  /** The limits after the purchase. */
  active: number;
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
export const SHARE_CTAS = ['signup', 'login', 'signup_end', 'signup_nudge', 'forward', 'ask', 'download'] as const;
export type ShareCta = (typeof SHARE_CTAS)[number];

/** What the public page may report: the same names that are stored. */
export const SHARE_BEACON_CTAS = SHARE_CTAS;
/** The two taps that are NOT sign-up taps and never replace one in the funnel (the last sign-up tap stays counted): "Ask Dr ..." and "Download this case (PDF)". They have their own counters. */
export const SHARE_SIDE_CTAS = ['ask', 'download'] as const;

/** The three places that invite a visitor to sign up (the Insights "tapped sign-up" number is the sum of all three). */
export const SHARE_SIGNUP_CTAS = ['signup', 'signup_end', 'signup_nudge'] as const;

/**
 * `POST /v1/public/share/:id/beacon` body (sent with `navigator.sendBeacon`, so usually `text/plain` holding this JSON). `seconds` is the time on
 * the page so far, `scroll` the furthest point reached (percent of the page), `cta` the button tapped, if any.
 */
export const SHARE_DEVICES = ['phone', 'tablet', 'pc'] as const;
export type ShareDevice = (typeof SHARE_DEVICES)[number];
/** The label of a picture a visitor opened full screen: the plain name of its group ("Frontal smile"), at most this long. Never a patient's words (the page labels pictures by their group). */
export const SHARE_ZOOM_LABEL_MAX = 40;
/** At most this many different picture labels are counted per link. */
export const SHARE_ZOOM_LABELS_MAX = 40;
export const shareBeaconBodySchema = z.strictObject({
  visitor: z.string().regex(SHARE_VISITOR_RE),
  seconds: z.number().int().min(0).max(SHARE_VISIT_MAX_SECONDS),
  scroll: z.number().int().min(0).max(100),
  cta: z.enum(SHARE_BEACON_CTAS).optional(),
  /** What kind of screen the visitor has (from the browser's own width and touch): counted for the owner's "12 phone, 4 PC". */
  device: z.enum(SHARE_DEVICES).optional(),
  /** The pictures the visitor opened full screen since the last beacon (labels, at most 3 per beacon). */
  zoomed: z.array(z.string().trim().min(1).max(SHARE_ZOOM_LABEL_MAX)).max(3).optional(),
});
export type ShareBeaconBody = z.infer<typeof shareBeaconBodySchema>;

/** Answer of the visit route. Nothing else is ever echoed. */
export interface ShareVisitResponse {
  ok: true;
}

/**
 * Answer of the "/meta" routes of an open page (a patient page, a shared case, a readable link): the version of the page right now. It only ever grows, so an open page that holds an older
 * number knows there is a newer copy and fetches it. It says nothing about the case.
 */
export interface PublicPageMetaResponse {
  rev: number;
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

// ---------------------------------------------------------------- Pro: link insights

/** `GET /v1/share/:id/insights` (Pro): what happened to one link, in numbers. No visitor is named and no address is kept. */
export interface ShareInsightsDto {
  /** How many times the link was opened (the link's own counter: repeats from one address in an hour count once). */
  opens: number;
  /** How many different browsers opened it. */
  people: number;
  /** The most common places (city, else region; with the country), at most 3. */
  places: { name: string; country: string | null; count: number }[];
  /** How many of the people had a phone, a tablet or a computer (a browser that did not say is left out). */
  devices: { phone: number; tablet: number; pc: number };
  /** How many people read to the end (scrolled to 90% or more). */
  readToEnd: number;
  /** Pictures opened full screen, most first, at most 3. */
  zoomed: { label: string; count: number }[];
  /** Opens in each of the last 14 days, oldest first (14 numbers). */
  days: number[];
  /** How many asked a question / downloaded the PDF. */
  asked: number;
  downloaded: number;
}
export const SHARE_INSIGHT_DAYS = 14;
/** A visitor counts as having "read to the end" at this scroll depth. */
export const SHARE_READ_TO_END_PCT = 90;

// ---------------------------------------------------------------- Pro: a viewer's question (a lead)

export const SHARE_ASK_QUESTION_MAX = 500;
/** A WhatsApp number as a viewer types it: digits, an optional leading +, spaces and dashes (8 to 16 digits). */
export const SHARE_ASK_PHONE_RE = /^\+?[0-9][0-9 -]{6,22}[0-9]$/;
/** The locked question: `<342-character account box of a fresh 32-byte key>.<the question's encrypted text, base64url>`. The server stores it as it comes and can open nothing. */
export const SHARE_ASK_BOX_MAX = 5000;
export const SHARE_ASK_BOX_RE = /^[A-Za-z0-9_-]{342}\.[A-Za-z0-9_-]{40,}$/;
/** At most this many questions one link keeps, and one dentist keeps in all; a question is forgotten after 90 days. */
export const SHARE_ASKS_PER_LINK_MAX = 50;
export const SHARE_ASKS_PER_OWNER_MAX = 200;
export const SHARE_ASK_RETENTION_DAYS = 90;
export const shareAskBodySchema = z.strictObject({
  visitor: z.string().regex(SHARE_VISITOR_RE),
  box: z.string().max(SHARE_ASK_BOX_MAX).regex(SHARE_ASK_BOX_RE),
});
export type ShareAskBody = z.infer<typeof shareAskBodySchema>;
/** What the viewer page needs to lock a question for the dentist: the dentist's ACCOUNT public key (not a secret); null when this dentist cannot receive questions. */
export interface ShareAskKeyResponse {
  publicKey: string | null;
}
/** One locked question as the dentist's device lists it (it opens `box` with the account lock). */
export interface ShareAskDto {
  id: string;
  shareId: string;
  box: string;
  createdAt: number;
}
export interface ShareAsksResponse {
  asks: ShareAskDto[];
}

/** `PUT /v1/share/:id/pdf` answer. */
export interface SharePdfResponse {
  share: ShareDto;
}

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/**
 * The anonymous reference a link's PDF-download charge carries in `POST /v1/charges` (`caseRef` must be a UUID): made from the link's own id, so one link = one charge on every device and no case information is involved.
 * The 96 bits of the 16-character id fill 24 of the UUID's 30 free hex digits; the rest is fixed. Not a secret (the id is public). Pure: the server and the app agree.
 */
export function shareDownloadRef(shareId: string): string {
  let hex = '';
  let acc = 0;
  let bits = 0;
  for (const ch of shareId) {
    const v = B64URL_ALPHABET.indexOf(ch);
    if (v < 0) return '00000000-0000-4000-8000-000000000000';
    acc = (acc << 6) | v;
    bits += 6;
    while (bits >= 4) {
      bits -= 4;
      hex += ((acc >> bits) & 15).toString(16);
    }
    acc &= (1 << bits) - 1;
  }
  hex = hex.padEnd(24, '0').slice(0, 24);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(12, 15)}-8${hex.slice(15, 18)}-${'646c64'}${hex.slice(18, 24)}`;
}

/** The response headers of the public page download that tell the viewer what the link offers (nothing about the case). */
export const SHARE_ID_HEADER = 'x-share-id';
export const SHARE_PW_HEADER = 'x-share-pw';
export const SHARE_PDF_HEADER = 'x-share-pdf';
/** The version of the page just downloaded (the same number the `.../meta` routes answer): an open page compares it with the meta answer to know there is a newer copy. */
export const PAGE_REV_HEADER = 'x-page-rev';

export const shareOptionsBodySchema = z.strictObject({
  slug: z.string().max(SHARE_SLUG_MAX).nullable().optional(),
  noExpiry: z.boolean().optional(),
  pwBox: z.string().max(300).nullable().optional(),
});
export const buyShareExtraBodySchema = z.strictObject({ id: z.uuid(), shareId: z.string().regex(SHARE_ID_RE).optional() });
