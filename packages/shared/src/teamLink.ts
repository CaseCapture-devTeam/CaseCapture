import { z } from 'zod';
import { TEAM_BOX_CHARS } from './teamCase.js';

/**
 * LINK FOR ANOTHER APP (migration 0047, table `team_links`). A dentist makes an editable link of a case that another company's system can show inside a frame:
 * `https://<site>/e/<linkId>#<caseKey>.<editToken>`. Whoever opens it types a 4-digit PIN once per browser and then works on the case like a colleague who owns every stage.
 *
 * Privacy: the link works like a team member, nothing more. The case key and the edit token live only in the link's `#fragment` (a browser never sends it to a server) and, locked for the
 * dentist's account, in `link_box` (only the dentist's own devices can open it). Our server stores the SHA-256 of the token and a keyed hash of the PIN's proof, never the token, the key
 * or the PIN, and it still sees only ciphertext. Requests carry the token and the PIN's proof in HEADERS (never in an address or a body).
 *
 * The PIN's proof is made in the browser: PBKDF2-SHA256 over `token:PIN` with the link id as salt, so the slow part never runs on our server. The server keeps HMAC(pepper, proof),
 * counts wrong proofs and locks the link after {@link TEAM_LINK_MAX_WRONG_PINS} of them: a locked link stays locked until the dentist makes a new one.
 *
 * The link's entries are written under the LEAD's account id (the table that holds entries points at accounts) and carry `via: "link"` inside the sealed text; the apps read them as written
 * by the pseudo colleague {@link TEAM_LINK_AUTHOR_ID}. Only the lead's own account can ever be the row's author, so a colleague cannot forge a link entry.
 */

/** A link id: 16 URL-safe characters the dentist's device makes (the same shape as a case id). */
export const TEAM_LINK_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/** The edit token: 32 random bytes, base64url without padding. */
export const TEAM_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** What the server keeps of the token (SHA-256, base64url) and what the browser sends as the PIN's proof (PBKDF2, 32 bytes, base64url). */
export const TEAM_LINK_HASH_RE = /^[A-Za-z0-9_-]{43}$/;
/** The PIN: four digits. */
export const TEAM_LINK_PIN_RE = /^[0-9]{4}$/;
/** The request headers that carry the credentials (never an address, never a body). */
export const TEAM_LINK_TOKEN_HEADER = 'X-Link-Token';
export const TEAM_LINK_PIN_HEADER = 'X-Link-Pin';
/** Five wrong proofs lock the link for good. */
export const TEAM_LINK_MAX_WRONG_PINS = 5;
/** PBKDF2 rounds of the PIN's proof (made in the browser). */
export const TEAM_LINK_PIN_ROUNDS = 100_000;
/** The salt prefix of the PIN's proof (the link id follows). */
export const TEAM_LINK_PIN_SALT = 'casecapture-link-pin:';
/** The sealed text of the account box: `<caseKey>.<token>.<pin>` (about 92 characters; an RSA-2048 box holds up to 190 bytes). */
export const TEAM_LINK_BOX_RE = new RegExp(`^[A-Za-z0-9_-]{${TEAM_BOX_CHARS}}$`);

/** The pseudo colleague the apps show for what a link did. It is a journal author id only; no account has it. */
export const TEAM_LINK_AUTHOR_ID = 'clinic-link';
/** The name stored with it (screens print a translated name for this id). */
export const TEAM_LINK_AUTHOR_NAME = 'Clinic system link';
/** The most photos a link may add to one case per rolling day. */
export const TEAM_LINK_BLOBS_PER_DAY = 10;
/** Which entry kinds a link may write: ticks, comments, plan edits (suggestions the lead's device accepts at once) and pictures. Never a decision or a tooth chart. */
export const TEAM_LINK_ENTRY_KINDS = ['step', 'comment', 'proposal', 'photo'] as const;

export const TEAM_LINK_ERROR = {
  /** 404: unknown, stopped, expired, its case is gone, or the token is not the link's. The same answer for all of them. */
  gone: 'team_link_gone',
  /** 401: the PIN's proof is wrong (`fields[0].code` = the tries left, as text). */
  pin: 'team_link_pin',
  /** 423: five wrong proofs: the link is locked until the dentist makes a new one. */
  locked: 'team_link_locked',
  /** 409 on create: the link id is taken (the device makes another). */
  idTaken: 'team_link_id_taken',
} as const;
export type TeamLinkErrorCode = (typeof TEAM_LINK_ERROR)[keyof typeof TEAM_LINK_ERROR];

const base64url = (len: number, code: string) => z.string(code).regex(new RegExp(`^[A-Za-z0-9_-]{${len}}$`), code);

/** `POST /v1/team-cases/:id/app-link` (lead): make the link record (older links of the case die in the same step). */
export const createTeamLinkBodySchema = z.strictObject({
  linkId: z.string('team_link_id_invalid').regex(TEAM_LINK_ID_RE, 'team_link_id_invalid'),
  /** SHA-256 of the edit token, base64url. */
  tokenHash: base64url(43, 'team_link_token_invalid'),
  /** The PIN's proof (PBKDF2), base64url. */
  pinProof: base64url(43, 'team_link_pin_invalid'),
  /** `<caseKey>.<token>.<pin>` locked for the dentist's account, so the dentist's other devices can show the link again. Ciphertext the server cannot open. */
  linkBox: z.string('team_link_box_invalid').regex(TEAM_LINK_BOX_RE, 'team_link_box_invalid').optional(),
});
export type CreateTeamLinkBody = z.infer<typeof createTeamLinkBodySchema>;

/** What the lead sees of the case's current link. */
export const teamLinkDtoSchema = z.strictObject({
  id: z.string().regex(TEAM_LINK_ID_RE),
  createdAt: z.number().int().min(0),
  lastUsedAt: z.number().int().min(0).nullable(),
  /** Set once five wrong proofs locked the link. */
  lockedAt: z.number().int().min(0).nullable(),
  wrongPins: z.number().int().min(0),
  linkBox: z.string().regex(TEAM_LINK_BOX_RE).nullable(),
});
export type TeamLinkDto = z.infer<typeof teamLinkDtoSchema>;

export const teamLinkResponseSchema = z.strictObject({ link: teamLinkDtoSchema.nullable() });
export type TeamLinkResponse = z.infer<typeof teamLinkResponseSchema>;
