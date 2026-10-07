import { z } from 'zod';

/**
 * Team cases: a dentist (the LEAD) shares one case with colleagues (MEMBERS, a `contributor` or a `viewer`), end-to-end encrypted.
 *
 * Privacy: every readable word about the patient or the case lives only on the devices that hold the case key. The key is made on the lead's
 * device, travels only in the invite link's `#fragment` (browsers never send a fragment to a server) and is never sent to us, logged, put in a
 * query string or counted in a usage event. The server keeps ciphertext and bookkeeping only:
 *   - ENCRYPTED (AES-GCM-256, per-case key, wire format "CCS1" + iv(12) + ciphertext): the case body, every photo, every journal entry's `data`,
 *     every `stageGrant` and the `teaser`;
 *   - READABLE to the server by design: the lead's id, the members' ids and roles, sizes, counts, times, an entry's `kind` (one of five words)
 *     and the anonymous `chargeRef` UUID the lead's export ledger already holds.
 * Ciphertext travels and is stored as base64url TEXT (never a BLOB: the two database drivers return BLOBs differently); bodies and photos
 * travel as raw `application/octet-stream` bytes.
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
/** The most invite links one case may have alive at the same time (not revoked and not expired); a lead who reaches it revokes one. */
export const TEAM_INVITES_LIVE_MAX = 50;
/** The most ids one "delete blobs" call names. */
export const TEAM_BLOB_DELETE_MAX = 40;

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

/** The five words an entry's `kind` can be (the only readable thing about an entry), and which of them each role may write. */
export const TEAM_ENTRY_KINDS = ['step', 'comment', 'proposal', 'decision', 'photo'] as const;
export type TeamEntryKind = (typeof TEAM_ENTRY_KINDS)[number];
export const TEAM_MEMBER_ROLES = ['contributor', 'viewer'] as const;
export type TeamMemberRole = (typeof TEAM_MEMBER_ROLES)[number];
/** Every role a caller can have in a case ('lead' is the dentist who shared it; the lead is NOT a `team_members` row). */
export const TEAM_ROLES = ['lead', 'contributor', 'viewer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
/** Which entry kinds each role may write (enforced in SQL by the server; a viewer writes nothing). */
export const TEAM_ENTRY_KINDS_BY_ROLE: Record<TeamRole, readonly TeamEntryKind[]> = {
  lead: ['step', 'comment', 'decision', 'photo'],
  contributor: ['step', 'comment', 'proposal', 'photo'],
  viewer: [],
};

/** The `Content-Type` of the raw body and blob bytes. */
export const TEAM_BYTES_CONTENT_TYPE = 'application/octet-stream';

const DAY_MS = 86_400_000;

/** When a case stops being reachable (ms epoch) if nothing happens before: {@link TEAM_CASE_DAYS} after its last activity. (Stopping it is earlier and DELETES the row.) */
export function teamCaseEndsAt(activeAt: number): number {
  return activeAt + TEAM_CASE_DAYS * DAY_MS;
}

/** When an invite link stops working (ms epoch): {@link TEAM_INVITE_DAYS} after it was made. */
export function teamInviteEndsAt(createdAt: number): number {
  return createdAt + TEAM_INVITE_DAYS * DAY_MS;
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
  /** 429 on invite: the case already has the most live invite links ({@link TEAM_INVITES_LIVE_MAX}). */
  inviteLimit: 'team_invite_limit',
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
export const TEAM_INVITE_LIMIT = TEAM_ERROR.inviteLimit;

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

const caseId = z.string('team_id_invalid').regex(TEAM_CASE_ID_RE, 'team_id_invalid');
const entryId = z.string('team_entry_id_invalid').regex(TEAM_ENTRY_ID_RE, 'team_entry_id_invalid');
const userIdText = z.string().min(1).max(64);
const ms = z.number().int().min(0);
const count = z.number().int().min(0);
/** A lead or member name as the roster shows it (`users.name`): never a phone number or an e-mail address. */
const personName = z.string().min(1).max(200);

export const teamRoleSchema = z.enum(TEAM_ROLES);
export const teamMemberRoleSchema = z.enum(TEAM_MEMBER_ROLES);
export const teamEntryKindSchema = z.enum(TEAM_ENTRY_KINDS);
export const teamCaseIdSchema = caseId;
export const teamEntryIdSchema = entryId;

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
});
export type TeamInviteDto = z.infer<typeof teamInviteDtoSchema>;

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
export const TEAM_NOTICE_TYPES = ['shared_joined', 'shared_activity', 'shared_removed', 'shared_invited'] as const;
export type TeamNoticeType = (typeof TEAM_NOTICE_TYPES)[number];

/**
 * The `data` of every team notice is exactly this and nothing else: no patient data, no case title. `fromName` is the account name of whoever
 * caused it; `kind` is the entry kind on a `shared_activity` notice.
 */
export const teamNoticeDataSchema = z.strictObject({
  teamCaseId: caseId,
  fromName: personName,
  kind: teamEntryKindSchema.optional(),
});
export type TeamNoticeData = z.infer<typeof teamNoticeDataSchema>;
