import { z } from 'zod';
import { TEAM_BOX_CHARS } from './teamCase.js';

/**
 * LINK FOR ANOTHER APP (migration 0047, table `team_links`). A dentist makes an editable link of a case that another company's system can show inside a frame:
 * `https://<site>/e/<linkId>#<caseKey>`. VERSION 2: the link opens ONLY on a device that is signed in to the dentist's own CaseCapture account. There is no PIN and no edit token any more;
 * the server serves the link only when the request's access token belongs to the account that made it (everybody else gets the one 404 `team_link_gone`).
 *
 * Privacy: the link works like a team member, nothing more. The case key lives only in the link's `#fragment` (a browser never sends it to a server) and, locked for the dentist's account,
 * in `link_box` (only the dentist's own devices can open it). Our server stores which account made the link and the locked box, never the key or a word about the patient, and it still sees
 * only ciphertext. (The columns `token_hash` and `pin_hash` of version 1 stay in the table, unused and empty.)
 *
 * The link's entries are written under the LEAD's account id (the table that holds entries points at accounts) and carry `via: "link"` inside the sealed text; the apps read them as written
 * by the pseudo colleague {@link TEAM_LINK_AUTHOR_ID}. Only the lead's own account can ever be the row's author, so a colleague cannot forge a link entry.
 */

/** A link id: 16 URL-safe characters the dentist's device makes (the same shape as a case id). */
export const TEAM_LINK_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/**
 * The header that marks a call to the sign-in cookie's routes (`/auth/refresh`, `/auth/logout`) as made by our own app. A custom header forces a CORS pre-flight that the answers of those
 * routes refuse to every origin but ours, so another site can never make the browser call them with the cookie.
 */
export const AUTH_CALL_HEADER = 'X-CC-Auth';
/** The sealed text of the account box: the case key (and, in boxes made by version 1, a token and a PIN after it). */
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
  /** 404: unknown, stopped, expired, its case is gone, or it belongs to another account. The same answer for all of them. */
  gone: 'team_link_gone',
  /** 409 on create: the link id is taken (the device makes another). */
  idTaken: 'team_link_id_taken',
} as const;
export type TeamLinkErrorCode = (typeof TEAM_LINK_ERROR)[keyof typeof TEAM_LINK_ERROR];

/** `POST /v1/team-cases/:id/app-link` (lead): make the link record (older links of the case die in the same step). */
export const createTeamLinkBodySchema = z.strictObject({
  linkId: z.string('team_link_id_invalid').regex(TEAM_LINK_ID_RE, 'team_link_id_invalid'),
  /** The case key locked for the dentist's account, so the dentist's other devices can show the link again. Ciphertext the server cannot open. */
  linkBox: z.string('team_link_box_invalid').regex(TEAM_LINK_BOX_RE, 'team_link_box_invalid').optional(),
});
export type CreateTeamLinkBody = z.infer<typeof createTeamLinkBodySchema>;

/** What the lead sees of the case's current link. */
export const teamLinkDtoSchema = z.strictObject({
  id: z.string().regex(TEAM_LINK_ID_RE),
  createdAt: z.number().int().min(0),
  lastUsedAt: z.number().int().min(0).nullable(),
  linkBox: z.string().regex(TEAM_LINK_BOX_RE).nullable(),
});
export type TeamLinkDto = z.infer<typeof teamLinkDtoSchema>;

export const teamLinkResponseSchema = z.strictObject({ link: teamLinkDtoSchema.nullable() });
export type TeamLinkResponse = z.infer<typeof teamLinkResponseSchema>;
