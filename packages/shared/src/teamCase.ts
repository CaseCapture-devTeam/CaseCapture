import { DEFAULT_TIME_ZONE, addCalendarDays } from './dates.js';
import { z } from 'zod';
import { isEmail } from './phone.js';

/**
 * Team cases: a dentist (the LEAD) shares one case with colleagues (MEMBERS, a `contributor` or a `viewer`), end-to-end encrypted.
 *
 * Privacy: every readable word about the patient or the case lives only on the devices that hold the case key. The key is made on the lead's
 * device, travels only in the invite link's `#fragment` (browsers never send a fragment to a server) and is never sent to us, logged, put in a
 * query string or counted in a usage event. The server keeps ciphertext and bookkeeping only:
 *   - ENCRYPTED (AES-GCM-256, per-case key, wire format "CCS1" + iv(12) + ciphertext): the case body, every photo, every journal entry's `data`,
 *     every `stageGrant` and the `teaser`;
 *   - READABLE to the server by design: the lead's id, the members' ids and roles, sizes, counts, times, an entry's `kind` (one of six words)
 *     and the anonymous `chargeRef` UUID the lead's export ledger already holds.
 * Ciphertext travels and is stored as base64url TEXT (never a BLOB: the two database drivers return BLOBs differently); bodies and photos
 * travel as raw `application/octet-stream` bytes.
 *
 * A colleague picked INSIDE the app gets the key without a link, through a lock per DEVICE: every device makes an RSA-OAEP 2048 key pair (the private half
 * never leaves the device) and registers the public half here; a device that holds a case key locks it for another device (a "box": 256 bytes, base64url,
 * 342 characters). The server stores and hands out boxes and public keys; it cannot open a box, so it still never holds a usable case key.
 *
 * Naming: in the server the word "team" alone means CONSOLE STAFF. This feature is always "team cases": paths `/v1/team-cases...`,
 * `/v1/team-invites/...`, `/v1/public/team-invite/:id`.
 *
 * This file is only the CONTRACT (constants, shapes, error codes) the API and the web app both code against. It imports nothing from either.
 */

// ---------------------------------------------------------------- ids and limits

/** A team case id, an invite id and a blob id: 16 URL-safe characters (12 random bytes, base64url), the same shape as a share id. */
export const TEAM_CASE_ID_RE = /^[A-Za-z0-9_-]{16}$/;
/** A journal entry id: the 12 random URL-safe characters the writer's device made (entries are told apart and de-duplicated by this alone). */
export const TEAM_ENTRY_ID_RE = /^[A-Za-z0-9_-]{12}$/;
/** base64url text: the only alphabet ciphertext may use on the wire in a JSON field. */
export const TEAM_BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
/** A device id: the 12 random URL-safe characters a device made for itself the first time it needed a lock (the same shape as an entry id). */
export const TEAM_DEVICE_ID_RE = /^[A-Za-z0-9_-]{12}$/;

/** A team case stays open this many days after its last activity (`activeAt`); any entry, publish or join starts the 180 days again. */
export const TEAM_CASE_DAYS = 180;
/** An invite link works this many days. */
export const TEAM_INVITE_DAYS = 14;
/** How many colleagues one invite admits (the schema allows up to {@link TEAM_INVITE_MAX_USES_LIMIT} for later). */
export const TEAM_INVITE_MAX_USES = 1;
export const TEAM_INVITE_MAX_USES_LIMIT = 20;

/** The largest encrypted case body the server accepts (route PUT body). */
export const TEAM_BODY_MAX_BYTES = 1024 * 1024;
/** The largest encrypted photo (blob) the server accepts. */
export const TEAM_BLOB_MAX_BYTES = 700 * 1024;
/** The most blobs, and the most blob bytes, one team case may hold. */
export const TEAM_BLOBS_MAX = 80;
export const TEAM_BLOBS_MAX_BYTES = 32 * 1024 * 1024;
/** The most photos the lead's device puts in the body's photo manifest, and how it shrinks them. */
export const TEAM_PHOTOS_MAX = 60;
export const TEAM_PHOTO_PX = 1600;
export const TEAM_PHOTO_QUALITY = 0.78;
export const TEAM_THUMB_PX = 200;

/** An entry's `data` (base64url ciphertext) is at least this long (a "CCS1" frame is already 32 bytes) and at most this long. */
export const TEAM_ENTRY_DATA_MIN = 40;
export const TEAM_ENTRY_DATA_MAX = 12_000;
/** The most entries one case may hold, and the most one author may write to one case in a rolling day. */
export const TEAM_ENTRIES_MAX = 5_000;
export const TEAM_ENTRIES_PER_DAY = 300;
/** How many entries one `GET /team-cases/:id` answer carries (`more: true` says there are further pages). */
export const TEAM_ENTRIES_PAGE = 300;

/** The most colleagues in one case (the lead is not counted), the most live cases one lead may have, and a contributor's daily photo uploads. */
export const TEAM_MEMBERS_MAX = 20;
export const TEAM_CASES_LIVE_MAX = 200;
export const TEAM_CONTRIBUTOR_BLOBS_PER_DAY = 10;
/** The most invite links one case may have alive at the same time (not revoked and not expired); a lead who reaches it revokes one (429 `team_invite_limit`, a code local to the API). */
export const TEAM_INVITES_LIVE_MAX = 50;
/** The most ids one "delete blobs" call names. */
export const TEAM_BLOB_DELETE_MAX = 40;
/** "It is your turn" (round 7): most colleagues one `turn` call may notify. */
export const TEAM_TURN_MAX_RECIPIENTS = 5;
/** Most @mentions one comment entry may carry. */
export const TEAM_MENTIONS_MAX = 5;
/** Most OPEN colleague suggestions one case may hold at a time. */
export const TEAM_SUGGESTIONS_OPEN_MAX = 10;
/** Most LIVE (not accepted, not revoked, not expired) invitations by e-mail one case may hold. */
export const TEAM_EMAIL_INVITES_LIVE_MAX = 20;
/** Most e-mail invitations one lead may send per UTC day. */
export const TEAM_EMAIL_INVITES_PER_DAY = 10;
/** An invitation by e-mail lives this many days. */
export const TEAM_EMAIL_INVITE_DAYS = 14;

/**
 * Device locks. A device's public key is an RSA-2048 SPKI in base64url (392 characters; a little room is allowed either way). A box is the case key
 * locked with RSA-OAEP for one device: 256 bytes, which is exactly 342 base64url characters without padding. One account may register this many devices.
 */
export const TEAM_DEVICE_KEY_MIN = 380;
export const TEAM_DEVICE_KEY_MAX = 420;
export const TEAM_DEVICES_MAX = 8;
export const TEAM_BOX_CHARS = 342;
/** The most boxes one "store boxes" call carries. */
export const TEAM_BOXES_PER_CALL_MAX = 40;
/** The request header that tells the server which of the caller's devices is asking (so the answer can carry that device's box). The value is a device id. */
export const TEAM_DEVICE_HEADER = 'X-Team-Device';

/** The longest base64url `teaser` and `stageGrant` (both ciphertext). */
export const TEAM_TEASER_MAX = 12_000;
export const TEAM_STAGE_GRANT_MAX = 2_000;
/** A ciphertext is never shorter than this (a "CCS1" frame is 32 bytes, 43 base64url characters). */
export const TEAM_CIPHERTEXT_MIN = 40;

/** The first N team cases of every dentist are free (owner setting rules.teamCaseFree); after that a shared case costs one case, once per case. */
export const TEAM_CASE_FREE_DEFAULT = 2;
export const TEAM_CASE_FREE_MIN = 0;
export const TEAM_CASE_FREE_MAX = 20;
/**
 * In the wallet ledger a team case is a 'charge' row with this cycle (an export's cycles start at 1, a patient page uses 0), so one case can hold
 * its export charge, its page charge and its team charge.
 */
export const TEAM_CASE_WALLET_CYCLE = -1;

/**
 * The six words an entry's `kind` can be (the only readable thing about an entry), and which of them each role may write. `chart` (migration 0029) is a
 * colleague's edit of the two tooth charts, waiting for the lead's approval; the server only knows the word, never what the edit says.
 */
export const TEAM_ENTRY_KINDS = ['step', 'comment', 'proposal', 'decision', 'photo', 'chart'] as const;
export type TeamEntryKind = (typeof TEAM_ENTRY_KINDS)[number];
export const TEAM_MEMBER_ROLES = ['contributor', 'viewer'] as const;
export type TeamMemberRole = (typeof TEAM_MEMBER_ROLES)[number];
/** Every role a caller can have in a case ('lead' is the dentist who shared it; the lead is NOT a `team_members` row). */
export const TEAM_ROLES = ['lead', 'contributor', 'viewer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
/** Which entry kinds each role may write (enforced in SQL by the server; a viewer writes nothing). */
export const TEAM_ENTRY_KINDS_BY_ROLE: Record<TeamRole, readonly TeamEntryKind[]> = {
  lead: ['step', 'comment', 'decision', 'photo'],
  // The lead does not write `chart`: his own chart edits change the real case, and his answer to a colleague's edit is a `decision`.
  contributor: ['step', 'comment', 'proposal', 'photo', 'chart'],
  viewer: [],
};

/** The `Content-Type` of the raw body and blob bytes. */
export const TEAM_BYTES_CONTENT_TYPE = 'application/octet-stream';

const DAY_MS = 86_400_000;

/**
 * The server keeps a shared case alive this many days MORE than the {@link TEAM_CASE_DAYS} it promises: the date a person reads is that many CALENDAR days after the last activity
 * at the same clock time in their own time zone, which is up to an hour later than that many x 24 hours when the clocks change in between. A case must never stop before the date shown.
 */
export const TEAM_CASE_SERVER_SLACK_DAYS = 1;

/** When a case stops being reachable as a person reads it (ms epoch) if nothing happens before: {@link TEAM_CASE_DAYS} calendar days after its last activity, in time zone `tz`. (Stopping it is earlier and DELETES the row.) */
export function teamCaseEndsAt(activeAt: number, tz: string = DEFAULT_TIME_ZONE): number {
  return addCalendarDays(activeAt, TEAM_CASE_DAYS, tz);
}

/** When the SERVER really stops a case (ms epoch): never earlier than {@link teamCaseEndsAt} in any time zone. */
export function teamCaseStopsAt(activeAt: number): number {
  return activeAt + (TEAM_CASE_DAYS + TEAM_CASE_SERVER_SLACK_DAYS) * DAY_MS;
}

/** When an invite link stops working (ms epoch): {@link TEAM_INVITE_DAYS} calendar days after it was made, at the same clock time in `tz` (Egypt's unless the caller knows better). This instant is stored and is the real cut. */
export function teamInviteEndsAt(createdAt: number, tz: string = DEFAULT_TIME_ZONE): number {
  return addCalendarDays(createdAt, TEAM_INVITE_DAYS, tz);
}

// ---------------------------------------------------------------- error codes (the `error.code` of a refusal)

/**
 * Every "not a member / removed / expired / unknown id / wrong role where existence would leak" answers the SAME 404 with this code, so ids cannot
 * be probed. Invites answer {@link TEAM_ERROR.inviteGone}.
 */
export const TEAM_ERROR = {
  /** 404: not a member, removed, expired, unknown or stopped. */
  caseGone: 'team_case_gone',
  /** 404: the invite is unknown, revoked, expired, or its case is dead. */
  inviteGone: 'team_invite_gone',
  /** 402 on create: the lead has no team-case charge for this case yet. */
  caseUnpaid: 'team_case_unpaid',
  /** 409 on create: this lead already shared this case; `fields` carries the existing id (see {@link TEAM_ERROR_FIELD}). */
  caseExists: 'team_case_exists',
  /** 429 on create: the lead has too many live cases. */
  caseLimit: 'team_case_limit',
  /** 409 on invite: no body has been published yet. */
  caseNotReady: 'team_case_not_ready',
  /** 412 on publish: `If-Match` does not equal the current revision; `fields` carries the current one. */
  bodyConflict: 'team_body_conflict',
  /** 428 on publish: no `If-Match` header. */
  bodyPrecondition: 'team_body_precondition',
  /** 403: a viewer tried to write. */
  readOnly: 'team_read_only',
  /** 403: this role may not write this entry kind. */
  kindForbidden: 'team_kind_forbidden',
  /** 429: the case holds the most blobs / bytes allowed, or a contributor reached the daily upload cap. */
  blobLimit: 'team_blob_limit',
  /** 429: the case holds the most entries allowed, or the author reached the daily cap. */
  entryLimit: 'team_entry_limit',
  /** 409 on accept: the case already has the most members. */
  full: 'team_full',
  /** 400: a device id or a device public key has the wrong shape, or the account already has the most devices. */
  deviceInvalid: 'team_device_invalid',
  /** 409 on add member: that colleague already is an active member of this case. */
  memberExists: 'team_member_exists',
  /** 400/404 on add member: the person is not an active dentist who can be added (unknown, inactive, staff, the lead themself). */
  memberNotDentist: 'team_member_invalid',
  /** 403 on boxes: the caller may not store boxes for this case (not its lead or an active member), or a box is for someone who is not a member. */
  boxForbidden: 'team_box_forbidden',
  /** 409 on suggest: that colleague (or e-mail) already has an OPEN suggestion on this case, or is already an active member. */
  suggestionExists: 'team_suggestion_exists',
  /** 429 on suggest: the case already holds {@link TEAM_SUGGESTIONS_OPEN_MAX} open suggestions. */
  suggestionsFull: 'team_suggestions_full',
  /** 429 on e-mail invite: the case already holds {@link TEAM_EMAIL_INVITES_LIVE_MAX} live invitations by e-mail. */
  emailInvitesFull: 'team_email_invites_full',
  /** 429 on e-mail invite: the lead already sent {@link TEAM_EMAIL_INVITES_PER_DAY} invitations by e-mail today (UTC). */
  emailInviteDaily: 'team_email_invite_daily',
} as const;
export type TeamErrorCode = (typeof TEAM_ERROR)[keyof typeof TEAM_ERROR];

export const TEAM_CASE_GONE = TEAM_ERROR.caseGone;
export const TEAM_INVITE_GONE = TEAM_ERROR.inviteGone;
export const TEAM_CASE_UNPAID = TEAM_ERROR.caseUnpaid;
export const TEAM_CASE_EXISTS = TEAM_ERROR.caseExists;
export const TEAM_CASE_LIMIT = TEAM_ERROR.caseLimit;
export const TEAM_CASE_NOT_READY = TEAM_ERROR.caseNotReady;
export const TEAM_BODY_CONFLICT = TEAM_ERROR.bodyConflict;
export const TEAM_BODY_PRECONDITION = TEAM_ERROR.bodyPrecondition;
export const TEAM_READ_ONLY = TEAM_ERROR.readOnly;
export const TEAM_KIND_FORBIDDEN = TEAM_ERROR.kindForbidden;
export const TEAM_BLOB_LIMIT = TEAM_ERROR.blobLimit;
export const TEAM_ENTRY_LIMIT = TEAM_ERROR.entryLimit;
export const TEAM_FULL = TEAM_ERROR.full;
export const TEAM_DEVICE_INVALID = TEAM_ERROR.deviceInvalid;
export const TEAM_MEMBER_EXISTS = TEAM_ERROR.memberExists;
export const TEAM_MEMBER_NOT_DENTIST = TEAM_ERROR.memberNotDentist;
export const TEAM_BOX_FORBIDDEN = TEAM_ERROR.boxForbidden;
export const TEAM_SUGGESTION_EXISTS = TEAM_ERROR.suggestionExists;
export const TEAM_SUGGESTIONS_FULL = TEAM_ERROR.suggestionsFull;
export const TEAM_EMAIL_INVITES_FULL = TEAM_ERROR.emailInvitesFull;
export const TEAM_EMAIL_INVITE_DAILY = TEAM_ERROR.emailInviteDaily;

/**
 * Some refusals carry ONE fact in `error.fields` (`[{ path, code }]`, the shape of every API error): the `path` names the fact and the `code` holds
 * its value as text. `existingId` on a 409 {@link TEAM_ERROR.caseExists} (the second lead device adopts it); `rev` on a 412
 * {@link TEAM_ERROR.bodyConflict} (the current revision, as a decimal string).
 */
export const TEAM_ERROR_FIELD = { existingId: 'existingId', rev: 'rev' } as const;

/** The request header of the optimistic-lock on a publish: `If-Match: "<rev>"` (a quoted decimal). The answer's `ETag` has the same shape. */
export const TEAM_IF_MATCH_HEADER = 'If-Match';

// ---------------------------------------------------------------- base64url ciphertext validators

const base64url = (min: number, max: number, code: string) => z.string(code).min(min, code).max(max, code).regex(TEAM_BASE64URL_RE, code);

/** A journal entry's encrypted JSON (40..12,000 base64url characters). */
export const teamEntryDataSchema = base64url(TEAM_ENTRY_DATA_MIN, TEAM_ENTRY_DATA_MAX, 'team_data_invalid');
/** The encrypted teaser an invitee may read before signing up (at most 12,000 base64url characters). */
export const teamTeaserSchema = base64url(TEAM_CIPHERTEXT_MIN, TEAM_TEASER_MAX, 'team_teaser_invalid');
/** The encrypted list of stage ids a member owns (at most 2,000 base64url characters). */
export const teamStageGrantSchema = base64url(TEAM_CIPHERTEXT_MIN, TEAM_STAGE_GRANT_MAX, 'team_stage_grant_invalid');

/** A device's RSA-2048 public key (SPKI, base64url). Public by nature: it can only LOCK a case key for that device, never open one. */
export const teamDeviceKeySchema = base64url(TEAM_DEVICE_KEY_MIN, TEAM_DEVICE_KEY_MAX, 'team_device_invalid');
/** One box: the case key locked (RSA-OAEP 2048) for one device, exactly 342 base64url characters. Ciphertext the server cannot open. */
export const teamBoxSchema = base64url(TEAM_BOX_CHARS, TEAM_BOX_CHARS, 'team_box_invalid');
/** A device id: exactly 12 URL-safe characters. */
export const teamDeviceIdSchema = z.string('team_device_invalid').regex(TEAM_DEVICE_ID_RE, 'team_device_invalid');

const caseId = z.string('team_id_invalid').regex(TEAM_CASE_ID_RE, 'team_id_invalid');
const entryId = z.string('team_entry_id_invalid').regex(TEAM_ENTRY_ID_RE, 'team_entry_id_invalid');
const userIdText = z.string().min(1).max(64);
const ms = z.number().int().min(0);
const count = z.number().int().min(0);
/** A lead or member name as the roster shows it (`users.name`): never a phone number or an e-mail address. */
const personName = z.string().min(1).max(200);
/** A stage id as the journal uses it (`p:1`, `x:abc`): structural, never a stage name. */
export const TEAM_STAGE_ID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
export const teamStageIdSchema = z.string('team_stage_invalid').regex(TEAM_STAGE_ID_RE, 'team_stage_invalid');
/** A dentist's account id as the team routes take it. */
const teamUserId = z.uuid('team_user_invalid');
/** An e-mail address as the register form takes it: trimmed, lower-cased, then checked (`email_invalid`), at most 254 characters. */
export const teamEmailSchema = z
  .string('email_invalid')
  .trim()
  .toLowerCase()
  .max(254, 'email_invalid')
  .pipe(z.string().refine((value) => isEmail(value), { message: 'email_invalid' }));
/** The `@mentions` of an entry: at most {@link TEAM_MENTIONS_MAX} different account ids. */
export const teamMentionsSchema = z
  .array(teamUserId, 'team_mentions_invalid')
  .max(TEAM_MENTIONS_MAX, 'team_mentions_invalid')
  .refine((list) => new Set(list).size === list.length, 'team_mentions_invalid');

export const teamRoleSchema = z.enum(TEAM_ROLES);
export const teamMemberRoleSchema = z.enum(TEAM_MEMBER_ROLES);
export const teamEntryKindSchema = z.enum(TEAM_ENTRY_KINDS);
export const teamCaseIdSchema = caseId;
export const teamEntryIdSchema = entryId;

// ---------------------------------------------------------------- device locks

/** One device of one account as the server shows it: the id the device made and its PUBLIC key. */
export const teamDevicePublicSchema = z.strictObject({ deviceId: teamDeviceIdSchema, publicKey: teamDeviceKeySchema });
export type TeamDevicePublic = z.infer<typeof teamDevicePublicSchema>;

/** `PUT /v1/team-devices` (the caller registers, or refreshes, one of their own devices). Idempotent: the same device id and key again only moves `seen_at`. */
export type PutTeamDeviceBody = z.infer<typeof teamDevicePublicSchema>;
export const putTeamDeviceResponseSchema = z.strictObject({ deviceId: teamDeviceIdSchema });
export type PutTeamDeviceResponse = z.infer<typeof putTeamDeviceResponseSchema>;

/** The answer of "the devices of dentist X": at most {@link TEAM_DEVICES_MAX} public keys. */
export const teamDevicesResponseSchema = z.strictObject({ devices: z.array(teamDevicePublicSchema).max(TEAM_DEVICES_MAX) });
export type TeamDevicesResponse = z.infer<typeof teamDevicesResponseSchema>;

/** A box in a request: the case key locked for ONE device of ONE account. */
export const teamBoxInSchema = z.strictObject({ userId: z.uuid('team_user_invalid'), deviceId: teamDeviceIdSchema, box: teamBoxSchema });
export type TeamBoxIn = z.infer<typeof teamBoxInSchema>;

/** A device of an active member that still has no box for a case: the public key is what a key holder locks the case key with. */
export const teamNeedsBoxSchema = z.strictObject({ userId: z.uuid('team_user_invalid'), deviceId: teamDeviceIdSchema, publicKey: teamDeviceKeySchema });
export type TeamNeedsBox = z.infer<typeof teamNeedsBoxSchema>;

// ---------------------------------------------------------------- DTOs (what the server shows)

/** One case as its lead or a member sees it. Nothing here describes the patient or the case. */
export const teamCaseDtoSchema = z.strictObject({
  id: caseId,
  leadId: userIdText,
  leadName: personName,
  /** The CALLER's role in this case. */
  role: teamRoleSchema,
  allowExport: z.boolean(),
  /** 0 until the lead published the first body. */
  bodyRev: count,
  bodySize: count,
  entryCount: count,
  /** Active members, the lead not counted. */
  memberCount: count,
  createdAt: ms,
  activeAt: ms,
  changedAt: ms,
  /** {@link teamCaseEndsAt} of `activeAt`. */
  endsAt: ms,
  /** The highest entry `seq` of this case (0 when there is none). */
  lastSeq: count,
  /** The case key locked for the CALLING device (the {@link TEAM_DEVICE_HEADER} header), when the server holds one. Absent: no header, or nobody locked it for this device yet. */
  box: teamBoxSchema.optional(),
  /** The case key locked for the ACCOUNT lock of the caller (see "the account lock" below), when the server holds one: it opens on any device the dentist signs in on. */
  accountBox: teamBoxSchema.optional(),
});
export type TeamCaseDto = z.infer<typeof teamCaseDtoSchema>;

/** One person on the roster. The roster lists the LEAD first (`role: 'lead'`) and removed members with `removedAt`, so the app can place a removal in time. */
export const teamMemberDtoSchema = z.strictObject({
  userId: userIdText,
  name: personName,
  /** `users.main_specialty`, a code. */
  specialty: z.string().min(1).max(60).nullable(),
  role: teamRoleSchema,
  /** Base64url ciphertext: the stage ids the member owns (written by the lead). */
  stageGrant: teamStageGrantSchema.nullable(),
  joinedAt: ms,
  removedAt: ms.nullable(),
  /** True when at least one of the member's devices already has a box for this case (so the member can open it). Absent on older servers. */
  keyReady: z.boolean().optional(),
});
export type TeamMemberDto = z.infer<typeof teamMemberDtoSchema>;

/**
 * One journal entry. `authorId` (from the login token) is the ONLY truth about who wrote it: every member holds the same key, so a name or id
 * inside `data` proves nothing. `createdAt` is the server's clock.
 */
export const teamEntryDtoSchema = z.strictObject({
  seq: z.number().int().min(1),
  id: entryId,
  authorId: userIdText,
  kind: teamEntryKindSchema,
  data: teamEntryDataSchema,
  createdAt: ms,
});
export type TeamEntryDto = z.infer<typeof teamEntryDtoSchema>;

/** One stored photo (lead only sees the list). */
export const teamBlobDtoSchema = z.strictObject({
  id: caseId,
  size: z.number().int().min(1),
  addedBy: userIdText.nullable(),
  createdAt: ms,
});
export type TeamBlobDto = z.infer<typeof teamBlobDtoSchema>;

/** One invite link (lead only sees the list). The link itself (with the key in its fragment) is built on the lead's device, never here. */
export const teamInviteDtoSchema = z.strictObject({
  id: caseId,
  role: teamMemberRoleSchema,
  stageGrant: teamStageGrantSchema.nullable(),
  forUserId: userIdText.nullable(),
  uses: count,
  maxUses: z.number().int().min(1).max(TEAM_INVITE_MAX_USES_LIMIT),
  createdAt: ms,
  expiresAt: ms,
  revokedAt: ms.nullable(),
  /**
   * Who used the link (the first member row tied to it) and when they joined, so the lead can see that a used link was used and by whom. Lead only (the
   * invite list is the lead's). A name the roster already shows the lead; never the key, never anything about the patient. Absent or null: nobody yet.
   */
  usedBy: z.strictObject({ userId: userIdText, name: personName, joinedAt: ms }).nullable().optional(),
});
export type TeamInviteDto = z.infer<typeof teamInviteDtoSchema>;

// ---------------------------------------------------------------- round 7: suggestions and invitations by e-mail

/**
 * "Colleagues suggest, the lead approves" (migration 0027, table `team_suggestions`). A member (not the lead) suggests ONE dentist, found in the
 * dentist search (`userId`) or typed as an e-mail address (`email`, lower-cased). READABLE to the server by design: who suggested whom and a status,
 * nothing about the patient or the case.
 */
export const TEAM_SUGGESTION_STATUSES = ['open', 'approved', 'declined'] as const;
export type TeamSuggestionStatus = (typeof TEAM_SUGGESTION_STATUSES)[number];
export const teamSuggestionStatusSchema = z.enum(TEAM_SUGGESTION_STATUSES);

/** One OPEN suggestion as the LEAD sees it. `specialty` / `governorate` come from the dentist directory (codes; absent or null = not known). */
export const teamSuggestionDtoSchema = z.strictObject({
  id: z.uuid(),
  by: z.strictObject({ userId: userIdText, name: personName }),
  target: z.union([
    z.strictObject({ userId: userIdText, name: personName, specialty: z.string().min(1).max(60).nullable().optional(), governorate: z.string().min(1).max(40).nullable().optional() }),
    z.strictObject({ email: teamEmailSchema }),
  ]),
  createdAt: ms,
});
export type TeamSuggestionDto = z.infer<typeof teamSuggestionDtoSchema>;

/** What the CALLING member suggested and where it stands (`open` = waiting for the lead). */
export const teamMySuggestionSchema = z.strictObject({ id: z.uuid(), status: teamSuggestionStatusSchema });
export type TeamMySuggestion = z.infer<typeof teamMySuggestionSchema>;

/**
 * One invitation by e-mail that is still LIVE (not accepted, revoked or expired), as the LEAD sees it ("Invited by e-mail, waiting"). The e-mail
 * holds NO case key and no patient data.
 */
export const teamEmailInviteDtoSchema = z.strictObject({
  id: z.uuid(),
  email: teamEmailSchema,
  role: teamMemberRoleSchema,
  createdAt: ms,
  expiresAt: ms,
});
export type TeamEmailInviteDto = z.infer<typeof teamEmailInviteDtoSchema>;

// ---------------------------------------------------------------- routes

/** `GET /v1/team-cases`: every case I lead and every case I actively belong to. Also purges MY expired led cases. */
export const listTeamCasesResponseSchema = z.strictObject({ led: z.array(teamCaseDtoSchema), joined: z.array(teamCaseDtoSchema) });
export type ListTeamCasesResponse = z.infer<typeof listTeamCasesResponseSchema>;

/** `POST /v1/team-cases`. `chargeFor` is the lead case's anonymous `syncId` (a proof handle only; it must already hold a `team_case` charge). */
export const createTeamCaseBodySchema = z.strictObject({
  chargeFor: z.uuid('charge_for_invalid'),
  teaser: teamTeaserSchema.optional(),
  allowExport: z.boolean('allow_export_invalid').optional(),
});
export type CreateTeamCaseBody = z.infer<typeof createTeamCaseBodySchema>;
/** 201. */
export const createTeamCaseResponseSchema = z.strictObject({ case: teamCaseDtoSchema });
export type CreateTeamCaseResponse = z.infer<typeof createTeamCaseResponseSchema>;

/** Query of `GET /v1/team-cases/:id`: only entries with a `seq` above `after` (default 0). */
export const openTeamCaseQuerySchema = z.strictObject({ after: z.coerce.number('after_invalid').int('after_invalid').min(0, 'after_invalid').optional() });
export type OpenTeamCaseQuery = z.infer<typeof openTeamCaseQuerySchema>;
/** `GET /v1/team-cases/:id`. `blobs` and `invites` are for the lead only. `more: true` = ask again with `after` = the last `seq` received. */
export const openTeamCaseResponseSchema = z.strictObject({
  case: teamCaseDtoSchema,
  role: teamRoleSchema,
  members: z.array(teamMemberDtoSchema),
  entries: z.array(teamEntryDtoSchema).max(TEAM_ENTRIES_PAGE),
  more: z.boolean(),
  blobs: z.array(teamBlobDtoSchema).max(TEAM_BLOBS_MAX).optional(),
  invites: z.array(teamInviteDtoSchema).optional(),
  /** Devices of active members that still have no box for this case, for a caller that holds the key to lock it for them. Absent on older servers. */
  needsBoxes: z.array(teamNeedsBoxSchema).optional(),
  /** Round 7, LEAD only: the OPEN colleague suggestions (newest first, at most {@link TEAM_SUGGESTIONS_OPEN_MAX}). Absent on older servers. */
  suggestions: z.array(teamSuggestionDtoSchema).max(TEAM_SUGGESTIONS_OPEN_MAX).optional(),
  /** Round 7, a MEMBER (not the lead): what the caller suggested and where it stands. Absent on older servers. */
  mySuggestions: z.array(teamMySuggestionSchema).optional(),
  /** Round 7, LEAD only: the live invitations by e-mail ("waiting"). Absent on older servers. */
  emailInvites: z.array(teamEmailInviteDtoSchema).max(TEAM_EMAIL_INVITES_LIVE_MAX).optional(),
});
export type OpenTeamCaseResponse = z.infer<typeof openTeamCaseResponseSchema>;

/** `PUT /v1/team-cases/:id/body` answers 200 with the new revision (the bytes are the request body, the `If-Match` header is required). */
export const putTeamBodyResponseSchema = z.strictObject({ rev: z.number().int().min(1) });
export type PutTeamBodyResponse = z.infer<typeof putTeamBodyResponseSchema>;

/** `PATCH /v1/team-cases/:id` (lead). At least one key. */
export const patchTeamCaseBodySchema = z
  .strictObject({
    allowExport: z.boolean('allow_export_invalid').optional(),
    teaser: teamTeaserSchema.optional(),
  })
  .refine((d) => d.allowExport !== undefined || d.teaser !== undefined, { message: 'team_patch_empty', path: ['allowExport'] });
export type PatchTeamCaseBody = z.infer<typeof patchTeamCaseBodySchema>;
export const patchTeamCaseResponseSchema = z.strictObject({ case: teamCaseDtoSchema });
export type PatchTeamCaseResponse = z.infer<typeof patchTeamCaseResponseSchema>;

/** `DELETE /v1/team-cases/:id` (lead; stop sharing). Idempotent. */
export const deleteTeamCaseResponseSchema = z.strictObject({ ok: z.literal(true) });
export type DeleteTeamCaseResponse = z.infer<typeof deleteTeamCaseResponseSchema>;

/** `POST /v1/team-cases/:id/blobs` (lead or contributor) answers 201 with the server-made blob id (the bytes are the request body). */
export const addTeamBlobResponseSchema = z.strictObject({ id: caseId });
export type AddTeamBlobResponse = z.infer<typeof addTeamBlobResponseSchema>;

/** `POST /v1/team-cases/:id/blobs/delete` (lead). */
export const deleteTeamBlobsBodySchema = z.strictObject({ ids: z.array(caseId).min(1, 'team_ids_invalid').max(TEAM_BLOB_DELETE_MAX, 'team_ids_invalid') });
export type DeleteTeamBlobsBody = z.infer<typeof deleteTeamBlobsBodySchema>;
export const deleteTeamBlobsResponseSchema = z.strictObject({ deleted: count });
export type DeleteTeamBlobsResponse = z.infer<typeof deleteTeamBlobsResponseSchema>;

/** `POST /v1/team-cases/:id/entries` (lead or contributor). `id` is the writer's own 12-character entry id (a retry of the same id is answered, not written twice). */
export const appendTeamEntryBodySchema = z.strictObject({
  id: entryId,
  kind: teamEntryKindSchema,
  data: teamEntryDataSchema,
  /** Round 7: the active members this entry @mentions (at most {@link TEAM_MENTIONS_MAX}, no repeats). Each gets a `shared_mention` bell notice (with the stage id when `stageId` is sent). Ids only: the words stay inside `data`. */
  mentions: teamMentionsSchema.optional(),
  /** Round 7: the stage a mention belongs to (`p:1`, `x:abc`; structural, not patient data). Only used for the bell link of the mention notices; ignored without `mentions`. */
  stageId: teamStageIdSchema.optional(),
});
export type AppendTeamEntryBody = z.infer<typeof appendTeamEntryBodySchema>;
/** 201 `{ seq }`, or 200 `{ seq, duplicate: true }` when that entry id was already stored. */
export const appendTeamEntryResponseSchema = z.strictObject({ seq: z.number().int().min(1), duplicate: z.literal(true).optional() });
export type AppendTeamEntryResponse = z.infer<typeof appendTeamEntryResponseSchema>;

/** `POST /v1/team-cases/:id/invites` (lead). `forUserId` (a colleague found with the dentist search) means only that account may accept, and notifies them. */
export const createTeamInviteBodySchema = z.strictObject({
  role: teamMemberRoleSchema,
  stageGrant: teamStageGrantSchema.optional(),
  forUserId: z.uuid('for_user_invalid').optional(),
  /** Round 7: the colleague suggestion this named invitation approves. */
  suggestionId: z.uuid('team_suggestion_invalid').optional(),
});
export type CreateTeamInviteBody = z.infer<typeof createTeamInviteBodySchema>;
/** 201. */
export const createTeamInviteResponseSchema = z.strictObject({ invite: teamInviteDtoSchema });
export type CreateTeamInviteResponse = z.infer<typeof createTeamInviteResponseSchema>;

/** `DELETE /v1/team-cases/:id/invites/:inviteId` (lead). Idempotent. */
export const revokeTeamInviteResponseSchema = z.strictObject({ ok: z.literal(true) });
export type RevokeTeamInviteResponse = z.infer<typeof revokeTeamInviteResponseSchema>;

/** `POST /v1/team-invites/:inviteId/accept` (no body). `already: true` = the caller already was an active member (the link works as an unlock link for them). */
export const acceptTeamInviteResponseSchema = z.strictObject({ teamCaseId: caseId, role: teamMemberRoleSchema, already: z.boolean() });
export type AcceptTeamInviteResponse = z.infer<typeof acceptTeamInviteResponseSchema>;

/** `PATCH /v1/team-cases/:id/members/:userId` (lead). At least one key; `stageGrant: null` clears the member's stages. */
export const patchTeamMemberBodySchema = z
  .strictObject({
    role: teamMemberRoleSchema.optional(),
    stageGrant: teamStageGrantSchema.nullable().optional(),
  })
  .refine((d) => d.role !== undefined || d.stageGrant !== undefined, { message: 'team_patch_empty', path: ['role'] });
export type PatchTeamMemberBody = z.infer<typeof patchTeamMemberBodySchema>;
export const patchTeamMemberResponseSchema = z.strictObject({ member: teamMemberDtoSchema });
export type PatchTeamMemberResponse = z.infer<typeof patchTeamMemberResponseSchema>;

/** `DELETE /v1/team-cases/:id/members/:userId` (lead, or the member themself with the literal `me`). Idempotent. */
export const removeTeamMemberResponseSchema = z.strictObject({ ok: z.literal(true) });
export type RemoveTeamMemberResponse = z.infer<typeof removeTeamMemberResponseSchema>;

/**
 * `POST /v1/team-cases/:id/members` (lead): adds a colleague picked by name, with no link. `boxes` carry the case key locked for each of the
 * colleague's devices (none when the colleague has no device yet: they get theirs later, from `needsBoxes` of the open answer); every box must be
 * for `userId`. 201.
 */
export const addTeamMemberBodySchema = z
  .strictObject({
    userId: z.uuid('team_user_invalid'),
    role: teamMemberRoleSchema,
    stageGrant: teamStageGrantSchema.optional(),
    boxes: z.array(teamBoxInSchema).max(TEAM_DEVICES_MAX, 'team_boxes_invalid'),
    /** Round 7: the colleague suggestion this approves; it is marked `approved` in the same batch. */
    suggestionId: z.uuid('team_suggestion_invalid').optional(),
  })
  .superRefine((d, ctx) => {
    d.boxes.forEach((b, i) => {
      if (b.userId !== d.userId) ctx.addIssue({ code: 'custom', message: 'team_box_user_invalid', path: ['boxes', i, 'userId'] });
    });
  });
export type AddTeamMemberBody = z.infer<typeof addTeamMemberBodySchema>;
export const addTeamMemberResponseSchema = z.strictObject({ member: teamMemberDtoSchema });
export type AddTeamMemberResponse = z.infer<typeof addTeamMemberResponseSchema>;

/** `PUT /v1/team-cases/:id/boxes` (lead, or an active member who holds the key): stores boxes for members' devices. Idempotent per (case, user, device). */
export const putTeamBoxesBodySchema = z.strictObject({ boxes: z.array(teamBoxInSchema).min(1, 'team_boxes_invalid').max(TEAM_BOXES_PER_CALL_MAX, 'team_boxes_invalid') });
export type PutTeamBoxesBody = z.infer<typeof putTeamBoxesBodySchema>;
export const putTeamBoxesResponseSchema = z.strictObject({ stored: count });
export type PutTeamBoxesResponse = z.infer<typeof putTeamBoxesResponseSchema>;

/**
 * `GET /v1/public/team-invite/:id` (PUBLIC, no login, IP rate limited): what an invitee sees before signing up. `teaser` is ciphertext only the
 * link's key can open (the lead's device puts the specialty, the photo count and blurred thumbnails in it).
 */
export const publicTeamInviteResponseSchema = z.strictObject({
  leadName: personName,
  teaser: teamTeaserSchema.nullable(),
  used: z.boolean(),
});
export type PublicTeamInviteResponse = z.infer<typeof publicTeamInviteResponseSchema>;

// ---------------------------------------------------------------- notices

/** The notice types this feature writes (they are also in `NOTIFICATION_TYPES`). */
export const TEAM_NOTICE_TYPES = ['shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested'] as const;
export type TeamNoticeType = (typeof TEAM_NOTICE_TYPES)[number];

/**
 * The `data` of every team notice is exactly this and nothing else: no patient data, no case title. `fromName` is the account name of whoever
 * caused it; `kind` is the entry kind on a `shared_activity` notice. Round 7 adds three notice types with the same shape:
 *   - `shared_turn`: "it is your turn" (a colleague finished a stage and you are next); `{ teamCaseId, fromName }`;
 *   - `shared_mention`: "Dr X mentioned you" in a comment; `{ teamCaseId, fromName, stageId? }`;
 *   - `shared_suggested`: "Dr X suggests adding a colleague", for the lead; `{ teamCaseId, fromName }` (WHO is suggested is read from the case, not the notice).
 */
export const teamNoticeDataSchema = z.strictObject({
  teamCaseId: caseId,
  fromName: personName,
  kind: teamEntryKindSchema.optional(),
  /** `shared_mention` only: the stage whose comments hold the mention (a structural id such as `p:1` or `x:abc`, never a stage name), so the bell can open it. */
  stageId: teamStageIdSchema.optional(),
  /** `shared_invited` only: the one-use invitation this dentist must accept (never a key or a patient detail). */
  inviteId: z.string().regex(/^[A-Za-z0-9_-]{16}$/).optional(),
});
export type TeamNoticeData = z.infer<typeof teamNoticeDataSchema>;

/* ------------------------------ the account lock ------------------------------ */

/**
 * The account lock: ONE key pair per account, so the cases shared with a dentist open on ANY device right after they sign in. The private half is made on
 * a device and locked there with a key derived from the dentist's password (PBKDF2-SHA256); only that locked form (`wrappedKey`) is stored on the server,
 * which cannot open it. The public half is also listed among the account's team devices under the reserved id `TEAM_ACCOUNT_DEVICE_ID`, so every rule
 * about boxes (who may store one, who still needs one) covers the account lock with no second mechanism: a box for (case, user, that id) is the
 * `accountBox` of the case DTO. A password that was reset cannot open the old lock: the device then makes a new one, the server drops the old account
 * boxes, and the devices that still hold the cases box them again by themselves.
 */
export const TEAM_ACCOUNT_DEVICE_ID = '__account___';
/** PBKDF2-SHA256 rounds a new lock is made with, and the range a stored one may have. */
export const TEAM_ACCOUNT_KDF_ITERATIONS = 600_000;
export const TEAM_ACCOUNT_KDF_MIN = 100_000;
export const TEAM_ACCOUNT_KDF_MAX = 5_000_000;
/** 16 random bytes as base64url without padding. */
export const TEAM_ACCOUNT_SALT_CHARS = 22;
/** The locked private key: a 12-byte IV, then the PKCS#8 of the RSA-2048 key under AES-256-GCM; base64url (about 1,660 characters). */
export const TEAM_ACCOUNT_WRAPPED_MIN = 1500;
export const TEAM_ACCOUNT_WRAPPED_MAX = 2400;

export const teamAccountLockSchema = z.strictObject({
  publicKey: teamDeviceKeySchema,
  wrappedKey: base64url(TEAM_ACCOUNT_WRAPPED_MIN, TEAM_ACCOUNT_WRAPPED_MAX, 'team_account_invalid'),
  salt: base64url(TEAM_ACCOUNT_SALT_CHARS, TEAM_ACCOUNT_SALT_CHARS, 'team_account_invalid'),
  iterations: z.number('team_account_invalid').int('team_account_invalid').min(TEAM_ACCOUNT_KDF_MIN, 'team_account_invalid').max(TEAM_ACCOUNT_KDF_MAX, 'team_account_invalid'),
});
export type TeamAccountLock = z.infer<typeof teamAccountLockSchema>;

/** `PUT /v1/me/team-account`: store (or replace) the account lock. Replacing it with another public key drops the account's old boxes. */
export type PutTeamAccountBody = z.infer<typeof teamAccountLockSchema>;
/** `GET /v1/me/team-account` and the answer of the PUT: the caller's own lock, or null when the account has none yet. */
export const teamAccountResponseSchema = z.strictObject({ lock: teamAccountLockSchema.nullable() });
export type TeamAccountResponse = z.infer<typeof teamAccountResponseSchema>;

/* ------------------------------ round 7: the team as a network ------------------------------ */

/**
 * `POST /v1/team-cases/:id/turn` (an active member or the lead): "it is their turn". Writes one `shared_turn` notice per recipient (at most one unread
 * per recipient per case per hour) and queues at most one e-mail each per case per day. The recipients must be active members (not the caller).
 */
export const teamTurnBodySchema = z.strictObject({
  userIds: z
    .array(teamUserId, 'team_turn_invalid')
    .min(1, 'team_turn_invalid')
    .max(TEAM_TURN_MAX_RECIPIENTS, 'team_turn_invalid')
    .refine((list) => new Set(list).size === list.length, 'team_turn_invalid'),
});
export type TeamTurnBody = z.infer<typeof teamTurnBodySchema>;
/** 200: how many colleagues were notified (the ones already notified lately are not counted). */
export const teamTurnResponseSchema = z.strictObject({ notified: count });
export type TeamTurnResponse = z.infer<typeof teamTurnResponseSchema>;

/**
 * `POST /v1/team-cases/:id/suggestions` (any ACTIVE member except the lead): suggest a colleague, by account (`userId`) or by e-mail (`email`, lower-cased).
 * Exactly one of the two. Writes a `shared_suggested` notice for the lead. 201 `{ id }`.
 */
export const teamSuggestionBodySchema = z.union([z.strictObject({ userId: teamUserId }), z.strictObject({ email: teamEmailSchema })]);
export type TeamSuggestionBody = z.infer<typeof teamSuggestionBodySchema>;
export const teamSuggestionResponseSchema = z.strictObject({ id: z.uuid() });
export type TeamSuggestionResponse = z.infer<typeof teamSuggestionResponseSchema>;

/** `POST /v1/team-cases/:id/suggestions/:suggestionId/decline` (lead; no body). Idempotent. Approval is NOT a route: the lead adds the colleague (member add or e-mail invite) with `suggestionId`. */
export const declineTeamSuggestionResponseSchema = z.strictObject({ ok: z.literal(true) });
export type DeclineTeamSuggestionResponse = z.infer<typeof declineTeamSuggestionResponseSchema>;

/**
 * `POST /v1/team-cases/:id/email-invites` (lead): invite a dentist by e-mail, with or without an account. `stageGrant` is CIPHERTEXT made on the lead's
 * device, as in the member add; `suggestionId` marks that suggestion approved in the same batch. The answer is ALWAYS `{ sent: true }`, so nobody can
 * learn whether an address has an account.
 */
export const teamEmailInviteBodySchema = z.strictObject({
  email: teamEmailSchema,
  role: teamMemberRoleSchema,
  stageGrant: teamStageGrantSchema.optional(),
  suggestionId: z.uuid('team_suggestion_invalid').optional(),
});
export type TeamEmailInviteBody = z.infer<typeof teamEmailInviteBodySchema>;
export const teamEmailInviteResponseSchema = z.strictObject({ sent: z.literal(true) });
export type TeamEmailInviteResponse = z.infer<typeof teamEmailInviteResponseSchema>;

/** `DELETE /v1/team-cases/:id/email-invites/:inviteId` (lead). Idempotent. */
export const revokeTeamEmailInviteResponseSchema = z.strictObject({ ok: z.literal(true) });
export type RevokeTeamEmailInviteResponse = z.infer<typeof revokeTeamEmailInviteResponseSchema>;

/**
 * The synced account preference `teamEmails` (see `PREF_SCHEMAS` in prefs.ts): "E-mail me about shared cases", default ON. The server reads it with ONE
 * look-up: `SELECT value FROM user_prefs WHERE user_id = ? AND key = 'teamEmails'`. The value is JSON text: `'false'` means OFF (send no team e-mail to that
 * account); `'true'`, NO row, or anything that is not exactly `'false'` means ON. The preference never applies to an invitation sent to an e-mail
 * address that has no account (that dentist has no preference yet).
 */
export const TEAM_EMAILS_PREF_KEY = 'teamEmails';
/** The `user_prefs.value` text that means "do not e-mail me". */
export const TEAM_EMAILS_PREF_OFF = 'false';
