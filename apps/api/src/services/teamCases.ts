import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { timeZoneValueSql, zoneFromValue } from './timeZone.js';
import {
  TEAM_ACCOUNT_DEVICE_ID,
  TEAM_BLOBS_MAX,
  TEAM_BLOBS_MAX_BYTES,
  TEAM_BLOB_MAX_BYTES,
  TEAM_BODY_MAX_BYTES,
  TEAM_BOXES_PER_CALL_MAX,
  TEAM_CASES_LIVE_MAX,
  TEAM_CASE_DAYS,
  TEAM_CASE_SERVER_SLACK_DAYS,
  TEAM_CONTRIBUTOR_BLOBS_PER_DAY,
  TEAM_DEVICES_MAX,
  TEAM_ENTRIES_MAX,
  TEAM_ENTRIES_PAGE,
  TEAM_ENTRIES_PER_DAY,
  TEAM_ENTRY_KINDS_BY_ROLE,
  type TeamEntryKind,
  TEAM_ERROR,
  TEAM_EMAIL_INVITES_LIVE_MAX,
  TEAM_ERROR_FIELD,
  TEAM_INVITES_LIVE_MAX,
  TEAM_INVITE_MAX_USES,
  TEAM_MEMBERS_MAX,
  TEAM_SUGGESTIONS_OPEN_MAX,
  teamCaseEndsAt,
  teamInviteEndsAt,
  type AcceptTeamInviteResponse,
  type AddTeamMemberBody,
  type AppendTeamEntryBody,
  type CreateTeamCaseBody,
  type OpenTeamCaseResponse,
  type PublicTeamInviteResponse,
  type PutTeamAccountBody,
  type PutTeamDeviceBody,
  type TeamAccountLock,
  type TeamBlobDto,
  type TeamBoxIn,
  type TeamCaseDto,
  type TeamDevicePublic,
  type TeamEmailInviteDto,
  type TeamEntryDto,
  type TeamInviteDto,
  type TeamMemberDto,
  type TeamMemberRole,
  type TeamMySuggestion,
  type TeamNeedsBox,
  type TeamRole,
  type TeamSuggestionDto,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { rowsOfBatchEntry, sqlValues, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { activeColleagueSql } from './dentistDirectory.js';
import { newStorageKey, type FileStorage } from './files.js';
import { commentPushStmt, noticePushStmt, pushRowsOf, type PushRow } from './pushNotify.js';
import { newShareId } from './share.js';
import { emitNudge } from './live.js';

/**
 * TEAM CASES (server half). A lead shares one case with colleagues, end-to-end encrypted: the device encrypts (AES-GCM, the key only in the invite link's
 * #fragment and on the devices of the people in the case) and uploads ONLY ciphertext. Nothing in this file ever looks inside a body, a photo, an entry,
 * a teaser or a stage grant, and no table has a column that could hold anything readable about a patient or a case: ids, roles, sizes, counts, times,
 * an entry's `kind` (one of five words), and base64url ciphertext text. NOTHING that is, or comes from, ciphertext is ever logged.
 *
 * Every "no" about a case (unknown, expired, not a member, removed, stopped, wrong role on a lead-only route) is the SAME 404 `team_case_gone`, and every
 * "no" about an invite the same 404 `team_invite_gone`, so ids cannot be probed.
 *
 * Every route costs ONE database call (a read, or one guarded batch): a select inside the batch reports what the batch found and the writes are
 * conditional `insert ... select` / `update ... where` statements, so every cap is a SQL condition that sees exactly the data it counts and a batch cannot
 * be interleaved with another request. Nothing aborts a batch; the probe select says why nothing was written.
 */

export interface TeamCaseDeps {
  db: Db;
  storage: FileStorage;
}

type Row = Record<string, unknown>;

export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// ---------------------------------------------------------------- the shared conditions (one definition each, used by every query)

/** The instant before which a case is dead: `active_at` at or before this means gone. */
const deadLine = (now: number): number => now - (TEAM_CASE_DAYS + TEAM_CASE_SERVER_SLACK_DAYS) * DAY_MS;

/** alive: `active_at` is less than 180 days (plus a day of room, see TEAM_CASE_SERVER_SLACK_DAYS) old. `alias` is the `team_cases` alias (or the table name inside an UPDATE). */
export function aliveSql(alias: string, now: number): SQL {
  return sql`${sql.raw(alias)}.active_at > ${deadLine(now)}`;
}

/** `me` is an ACTIVE member (not removed) of the case. */
export function activeMemberSql(alias: string, me: string): SQL {
  return sql`exists (select 1 from team_members tm where tm.team_case_id = ${sql.raw(alias)}.id and tm.user_id = ${me} and tm.removed_at is null)`;
}

/** access(caller): the case is alive AND the caller leads it or is an active member. */
export function accessSql(alias: string, me: string, now: number): SQL {
  return sql`(${aliveSql(alias, now)} and (${sql.raw(alias)}.lead_id = ${me} or ${activeMemberSql(alias, me)}))`;
}

/** role(caller): 'lead', else the caller's active member role (NULL for a stranger). */
export function roleSql(alias: string, me: string): SQL {
  return sql`case when ${sql.raw(alias)}.lead_id = ${me} then 'lead' else (select tm.role from team_members tm where tm.team_case_id = ${sql.raw(alias)}.id and tm.user_id = ${me} and tm.removed_at is null) end`;
}

/** Every write needs the caller's account to be active (read inside the batch itself). */
export function activeUserSql(me: string): SQL {
  return sql`exists (select 1 from users su where su.id = ${me} and su.status = 'active')`;
}

/** The case `id` is alive and led by `me`. */
export function leadAliveSql(id: string, me: string, now: number): SQL {
  return sql`exists (select 1 from team_cases lc where lc.id = ${id} and lc.lead_id = ${me} and ${aliveSql('lc', now)})`;
}

/** The case `id` can be reached by `me` (lead or active member, alive). */
function accessExistsSql(id: string, me: string, now: number): SQL {
  return sql`exists (select 1 from team_cases ac where ac.id = ${id} and ${accessSql('ac', me, now)})`;
}

export const gone = () => new ApiError(404, TEAM_ERROR.caseGone, 'This shared case is no longer available.');
const inviteGone = () => new ApiError(404, TEAM_ERROR.inviteGone, 'This invitation is no longer available.');
export const inactive = () => new ApiError(403, 'forbidden', 'This account cannot do this.');

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/** Run a batch of statements as one database call; the raw entries come back so the caller reads only the `db.all` ones. */
export async function runBatch(db: Db, items: BatchItem<'sqlite'>[]): Promise<unknown[]> {
  return (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
}

/** Who a team batch tells through the live line (see `teamBatch`). */
export interface TeamNudge {
  /** The case (an id, or a SQL expression that gives it). */
  caseId: string | SQL;
  /** The caller: its devices are told about the case, but it gets no bell nudge (it wrote no notice for itself). */
  me: string;
  /** People who are told although they may not be in the case after the batch (the one just removed) or are only known by id (the one just added). */
  extra?: readonly string[];
  /** Read the people BEFORE the batch changes the case (a removal, or stopping the sharing, deletes what the select would read afterwards). */
  before?: boolean;
}

/**
 * `runBatch` for a batch that changes a team case: ONE statement is added to the same batch (so the number of database calls does not change) that reads who
 * can see the case (the lead and the active members), and once the batch has run each of them is nudged on the live line: `team` (the case moved) and, for
 * everybody but the caller, `bell` (a notice was written for them). The extra statement is taken out of the result again, so the caller reads the entries
 * exactly as before. Ids never leave the server: a nudge names only the part (see services/live.ts).
 */
export async function teamBatch(nudge: TeamNudge, db: Db, items: BatchItem<'sqlite'>[]): Promise<unknown[]> {
  const audience = db.all(
    sql`select lead_id as user_id from team_cases where id = ${nudge.caseId}
      union select user_id from team_members where team_case_id = ${nudge.caseId} and removed_at is null`,
  ) as unknown as BatchItem<'sqlite'>;
  const raw = (await db.batch((nudge.before ? [audience, ...items] : [...items, audience]) as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const read = nudge.before ? raw.shift() : raw.pop();
  const people = new Set<string>([nudge.me, ...(nudge.extra ?? []), ...rowsOfBatchEntry(read).map((r) => String(r.user_id))]);
  for (const person of people) {
    emitNudge(person, 'team');
    if (person !== nudge.me) emitNudge(person, 'bell');
  }
  return raw;
}

// ---------------------------------------------------------------- the case as the caller sees it

const CASE_FROM = sql.raw('team_cases c join users lu on lu.id = c.lead_id');

/**
 * `device`: the caller's device (the `X-Team-Device` header), so the case can carry the box locked for it; null = none asked.
 * The box locked for the caller's ACCOUNT lock (the reserved device id) is always carried, with or without a device.
 */
function caseColumns(me: string, device: string | null = null): SQL {
  const box = device === null ? sql`null` : sql`(select kb.box from team_key_boxes kb where kb.team_case_id = c.id and kb.user_id = ${me} and kb.device_id = ${device})`;
  const accountBox = sql`(select kb.box from team_key_boxes kb where kb.team_case_id = c.id and kb.user_id = ${me} and kb.device_id = ${TEAM_ACCOUNT_DEVICE_ID})`;
  return sql`c.id as id, c.lead_id as lead_id, lu.name as lead_name, lu.main_specialty as lead_specialty, ${roleSql('c', me)} as my_role, c.allow_export as allow_export,
    c.body_rev as body_rev, c.body_size as body_size, c.entry_count as entry_count,
    (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) as member_count,
    c.created_at as created_at, c.active_at as active_at, c.changed_at as changed_at, ${timeZoneValueSql(sql`${me}`)} as tz,
    (select coalesce(max(te.seq), 0) from team_entries te where te.team_case_id = c.id) as last_seq, ${box} as box, ${accountBox} as account_box`;
}

function toTeamCaseDto(r: Row): TeamCaseDto {
  const activeAt = num(r.active_at);
  return {
    id: String(r.id),
    leadId: String(r.lead_id),
    leadName: String(r.lead_name),
    role: String(r.my_role) as TeamRole,
    allowExport: num(r.allow_export) === 1,
    bodyRev: num(r.body_rev),
    bodySize: num(r.body_size),
    entryCount: num(r.entry_count),
    memberCount: num(r.member_count),
    createdAt: num(r.created_at),
    activeAt,
    changedAt: num(r.changed_at),
    endsAt: teamCaseEndsAt(activeAt, zoneFromValue(r.tz)),
    lastSeq: num(r.last_seq),
    ...(textOrNull(r.box) === null ? {} : { box: String(r.box) }),
    ...(textOrNull(r.account_box) === null ? {} : { accountBox: String(r.account_box) }),
  };
}

// ---------------------------------------------------------------- the trash (blobs are stored with NO expiry, so every key that stops being needed is queued)

/** The most keys one drain removes when a list call finds trash, and when a cron firing drains. */
export const TEAM_TRASH_DRAIN_LIST = 20;
export const TEAM_TRASH_DRAIN_CRON = 40;
/** The most expired cases one cron firing purges. */
const TEAM_PURGE_CRON = 25;

/**
 * Remove up to `limit` queued keys from the file store. ONE database call: the keys are read and their rows removed in the same batch, then the bytes are
 * deleted; a key whose delete fails is queued again (a second call, only on failure). The drain is bounded and never throws.
 */
export async function drainTeamTrash(deps: TeamCaseDeps, limit: number, now: number = Date.now()): Promise<number> {
  const { db, storage } = deps;
  const n = Math.max(1, Math.min(100, Math.floor(limit)));
  try {
    const picked = sql`select storage_key from team_trash order by queued_at, storage_key limit ${n}`;
    const raw = await runBatch(db, [db.all(picked), db.run(sql`delete from team_trash where storage_key in (${picked})`)]);
    const keys = rowsOfBatchEntry(raw[0]).map((r) => String(r.storage_key));
    const failed: string[] = [];
    for (const key of keys) {
      try {
        await storage.delete(key);
      } catch {
        failed.push(key);
      }
    }
    if (failed.length > 0) {
      await db.run(sql`insert or ignore into team_trash (storage_key, queued_at) values ${sql.join(failed.map((k) => sql`(${k}, ${now})`), sql`, `)}`);
    }
    return keys.length - failed.length;
  } catch (err) {
    console.error('[team] the file clean-up failed:', err instanceof Error ? err.message : 'unknown error');
    return 0;
  }
}

/** Queue the body key and every blob key of the cases selected by `where` (a condition over `team_cases c`). Must be followed, in the same batch, by the delete of the same rows. */
export function queueCaseKeysStmt(db: Db, where: SQL, now: number): BatchItem<'sqlite'> {
  return db.run(sql`insert or ignore into team_trash (storage_key, queued_at)
    select c.body_key, ${now} from team_cases c where (${where}) and c.body_key is not null
    union all
    select b.storage_key, ${now} from team_blobs b join team_cases c on c.id = b.team_case_id where (${where})`);
}

/**
 * Purge up to `limit` expired cases of anybody (the cron): their keys are queued and their rows deleted in one batch, nothing is read first. A case
 * is expired 180 days after its last activity.
 */
export async function purgeExpiredTeamCases(deps: TeamCaseDeps, now: number, limit: number = TEAM_PURGE_CRON): Promise<void> {
  const { db } = deps;
  const picked = sql`select pc.id from team_cases pc where pc.active_at <= ${deadLine(now)} order by pc.active_at, pc.id limit ${Math.max(1, Math.min(100, Math.floor(limit)))}`;
  await runBatch(db, [queueCaseKeysStmt(db, sql`c.id in (${picked})`, now), db.run(sql`delete from team_cases where id in (${picked})`)]);
}

// ---------------------------------------------------------------- 0. claiming the invitations sent by e-mail

/**
 * CLAIMING (round 7). A lead may invite a dentist by e-mail before that dentist has an account (`team_email_invites`). The moment an account whose e-mail
 * address is VERIFIED exists, every LIVE (not accepted, not revoked, not expired) invitation for that address becomes a `team_members` row: the role and the
 * stage grant are copied, the invitation is marked accepted, a `shared_invited` notice is written and the case moves (`changed_at`) so the lead's devices
 * notice. No key box is written (the server holds no key): the colleague sees the case "almost ready" until one of the lead's devices is next online.
 *
 * Only for an ACTIVE dentist account (`role = 'user'`) with a verified address. An invitation is skipped (and stays live) when the case is dead, when the
 * address is the LEAD's own, or when the case already has the most members; one for a case the account already belongs to is only marked accepted.
 * Idempotent: once accepted an invitation is never looked at again. The statements are plain conditional writes, so they ride in any batch: the case list
 * puts them in front of its selects (the claimed case shows up in the same answer), and the e-mail verification runs them on their own.
 */
function claimEmailInviteStmts(db: Db, me: string, now: number): BatchItem<'sqlite'>[] {
  const address = sql`(select vu.email from users vu where vu.id = ${me} and vu.email_verified_at is not null and vu.role = 'user' and vu.status = 'active')`;
  const live = sql`i.email = ${address} and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${now}`;
  const claimable = sql`${live} and c.lead_id <> ${me} and ${aliveSql('c', now)}
    and (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) < ${TEAM_MEMBERS_MAX}
    and not exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me} and tm.removed_at is null)`;
  return [
    // one unread "added you" notice per case stays (a lead who removes and invites again never floods the bell)
    db.run(sql`delete from notifications where user_id = ${me} and type = 'shared_invited' and read_at is null
      and json_extract(data, '$.teamCaseId') in (select c.id from team_email_invites i join team_cases c on c.id = i.team_case_id where ${claimable})`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), ${me}, 'shared_invited', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, i.by_user_id
      from team_email_invites i join team_cases c on c.id = i.team_case_id join users a on a.id = i.by_user_id where ${claimable}`),
    db.run(sql`insert into team_members (team_case_id, user_id, role, stage_grant, invite_id, joined_at, removed_at)
      select c.id, ${me}, i.role, i.stage_grant, null, ${now}, null from team_email_invites i join team_cases c on c.id = i.team_case_id where ${claimable}
      on conflict (team_case_id, user_id) do update set role = excluded.role, stage_grant = excluded.stage_grant, invite_id = null,
        joined_at = excluded.joined_at, removed_at = null where team_members.removed_at is not null`),
    // every live invitation of this address whose case now has me as an active member is done (just added, or I already was a member)
    db.run(sql`update team_email_invites set accepted_user_id = ${me}, accepted_at = ${now}
      where email = ${address} and accepted_at is null and revoked_at is null and expires_at > ${now}
        and exists (select 1 from team_members tm where tm.team_case_id = team_email_invites.team_case_id and tm.user_id = ${me} and tm.removed_at is null)`),
    db.run(sql`update team_cases set active_at = ${now}, changed_at = ${now}
      where ${aliveSql('team_cases', now)} and id in (select i.team_case_id from team_email_invites i where i.accepted_user_id = ${me} and i.accepted_at = ${now})`),
  ];
}

/** Claim the invitations of `me` on their own (the e-mail verification calls it). ONE batch. */
export async function claimEmailInvites(db: Db, me: string, now: number): Promise<void> {
  await runBatch(db, claimEmailInviteStmts(db, me, now));
}

// ---------------------------------------------------------------- 1. list

/**
 * The cases I lead and the cases I actively belong to (alive ones). ONE batch: my own expired cases are purged in the same call (their keys are queued
 * first), and a last select tells whether any key waits in the trash so the route can drain a few (that is the only second call a route may make).
 * With `device`, every case carries the box locked for that device (when there is one) and the device's `seen_at` is refreshed in the same batch.
 * The invitations sent to my verified e-mail address are claimed first (see `claimEmailInviteStmts`), so a case I was invited to by e-mail is already in the answer.
 */
export async function listTeamCases(db: Db, me: string, now: number, device: string | null = null): Promise<{ led: TeamCaseDto[]; joined: TeamCaseDto[]; hasTrash: boolean; push: PushRow[] }> {
  const mineExpired = sql`c.lead_id = ${me} and c.active_at <= ${deadLine(now)}`;
  const claim = claimEmailInviteStmts(db, me, now);
  const o = claim.length;
  const raw = await runBatch(db, [
    ...claim,
    db.all(sql`select ${caseColumns(me, device)} from ${CASE_FROM} where c.lead_id = ${me} and ${aliveSql('c', now)} order by c.changed_at desc, c.id`),
    db.all(sql`select ${caseColumns(me, device)} from ${CASE_FROM}
      where ${aliveSql('c', now)} and c.lead_id <> ${me} and ${activeMemberSql('c', me)} order by c.changed_at desc, c.id`),
    queueCaseKeysStmt(db, mineExpired, now),
    db.run(sql`delete from team_cases where lead_id = ${me} and active_at <= ${deadLine(now)}`),
    db.all(sql`select exists (select 1 from team_trash) as has_trash`),
    // The asking device is in use: its `seen_at` moves (at most once a day), so an old, unused device is the one that gives way to a ninth.
    ...(device === null ? [] : [db.run(sql`update team_devices set seen_at = ${now} where user_id = ${me} and device_id = ${device} and device_id <> ${TEAM_ACCOUNT_DEVICE_ID} and seen_at < ${now - DAY_MS}`)]),
    // Last: the phone pushes of an invitation this very call claimed ("Dr X added you"), for my OTHER devices. One index probe, and nothing at all unless I have a phone registered.
    noticePushStmt(db, { now, recipient: me, types: ['shared_invited'] }),
  ]);
  return {
    led: rowsOfBatchEntry(raw[o]).map(toTeamCaseDto),
    joined: rowsOfBatchEntry(raw[o + 1]).map(toTeamCaseDto),
    hasTrash: num(rowsOfBatchEntry(raw[o + 4])[0]?.has_trash) === 1,
    push: pushRowsOf(raw[raw.length - 1]),
  };
}

// ---------------------------------------------------------------- 2. create

/**
 * Create a team case for the lead. ONE batch: my own expired cases are purged (keys queued), then a select reports the facts (paid, the existing case
 * for this charge, how many live cases, whether the account is active), then the row is inserted ONLY IF the case is paid for (a `team_case` ledger row
 * of mine for `chargeFor`), none exists for it yet, I have fewer than 200 live cases and my account is active.
 */
export async function createTeamCase(deps: TeamCaseDeps, me: string, body: CreateTeamCaseBody, now: number): Promise<TeamCaseDto> {
  const { db } = deps;
  const ref = body.chargeFor.toLowerCase();
  const id = newShareId();
  const allowExport = body.allowExport === false ? 0 : 1;
  const teaser = body.teaser ?? null;
  const paid = sql`exists (select 1 from quota_ledger ql where ql.user_id = ${me} and ql.case_uuid = ${ref} and ql.kind = 'team_case')`;
  const existing = sql`(select tc.id from team_cases tc where tc.lead_id = ${me} and tc.charge_ref = ${ref})`;
  const live = sql`(select count(*) from team_cases tc where tc.lead_id = ${me} and ${aliveSql('tc', now)})`;
  const raw = await runBatch(db, [
    queueCaseKeysStmt(db, sql`c.lead_id = ${me} and c.active_at <= ${deadLine(now)}`, now),
    db.run(sql`delete from team_cases where lead_id = ${me} and active_at <= ${deadLine(now)}`),
    db.all(sql`select ${activeUserSql(me)} as user_ok, (select su.name from users su where su.id = ${me}) as name, ${paid} as paid, ${existing} as existing_id, ${live} as live`),
    db.all(sql`insert into team_cases (id, lead_id, charge_ref, teaser, allow_export, created_at, active_at, changed_at)
      select ${id}, ${me}, ${ref}, ${teaser}, ${allowExport}, ${now}, ${now}, ${now}
      where ${activeUserSql(me)} and ${paid} and ${existing} is null and ${live} < ${TEAM_CASES_LIVE_MAX}
      returning id`),
  ]);
  const found = rowsOfBatchEntry(raw[2])[0];
  const inserted = rowsOfBatchEntry(raw[3]).length > 0;
  if (!found || !num(found.user_ok)) throw inactive();
  if (inserted) {
    emitNudge(me, 'team');
    return {
      id,
      leadId: me,
      leadName: String(found.name),
      role: 'lead',
      allowExport: allowExport === 1,
      bodyRev: 0,
      bodySize: 0,
      entryCount: 0,
      memberCount: 0,
      createdAt: now,
      activeAt: now,
      changedAt: now,
      endsAt: teamCaseEndsAt(now),
      lastSeq: 0,
    };
  }
  if (!num(found.paid)) throw new ApiError(402, TEAM_ERROR.caseUnpaid, 'This shared case has not been paid for yet.');
  if (found.existing_id) throw new ApiError(409, TEAM_ERROR.caseExists, 'This case is already shared.', [{ path: TEAM_ERROR_FIELD.existingId, code: String(found.existing_id) }]);
  throw new ApiError(429, TEAM_ERROR.caseLimit, 'You already have the most shared cases allowed at the same time.');
}

// ---------------------------------------------------------------- 3. open

/**
 * The case, the roster, the entries after `after` (one page), and for the lead the blobs and invites. ONE batch of selects.
 * With `device` (the caller's `X-Team-Device`): the case carries the box locked for it, and `needsBoxes` lists the devices that still have no box and that the
 * caller may fill (the lead: every device of every active member and their own other devices; a member: their own other devices; never the asking device),
 * the ones waiting longest first. The account lock of a person is one of their "devices" (the reserved id), so it is listed the same way while it has no box.
 * Every roster entry says `keyReady`: at least one of that person's devices (or their account lock) has a box.
 */
export async function openTeamCase(db: Db, me: string, id: string, after: number, now: number, device: string | null = null): Promise<OpenTeamCaseResponse> {
  const access = accessExistsSql(id, me, now);
  const lead = leadAliveSql(id, me, now);
  const needsBoxes =
    device === null
      ? []
      : [
          db.all(sql`select d.user_id as user_id, d.device_id as device_id, d.public_key as public_key
            from team_cases c
            join team_devices d on d.user_id in (select ${me} union all select tm.user_id from team_members tm where tm.team_case_id = c.id and tm.removed_at is null and c.lead_id = ${me})
            left join team_members mj on mj.team_case_id = c.id and mj.user_id = d.user_id
            where c.id = ${id} and ${accessSql('c', me, now)} and not (d.user_id = ${me} and d.device_id = ${device})
              and not exists (select 1 from team_key_boxes kb where kb.team_case_id = c.id and kb.user_id = d.user_id and kb.device_id = d.device_id)
            order by max(d.created_at, coalesce(mj.joined_at, c.created_at)), d.user_id, d.device_id limit ${TEAM_BOXES_PER_CALL_MAX}`),
        ];
  const raw = await runBatch(db, [
    db.all(sql`select ${caseColumns(me, device)}, exists (select 1 from team_key_boxes kb where kb.team_case_id = c.id and kb.user_id = c.lead_id) as lead_key_ready
      from ${CASE_FROM} where c.id = ${id} and ${accessSql('c', me, now)}`),
    db.all(sql`select tm.user_id as user_id, u.name as name, u.main_specialty as specialty, tm.role as role, tm.stage_grant as stage_grant, tm.joined_at as joined_at, tm.removed_at as removed_at,
        exists (select 1 from team_key_boxes kb where kb.team_case_id = tm.team_case_id and kb.user_id = tm.user_id) as key_ready
      from team_members tm join users u on u.id = tm.user_id where tm.team_case_id = ${id} and ${access} order by tm.joined_at, tm.user_id`),
    db.all(sql`select te.seq as seq, te.id as id, te.author_id as author_id, te.kind as kind, te.data as data, te.created_at as created_at
      from team_entries te where te.team_case_id = ${id} and te.seq > ${after} and ${access} order by te.seq limit ${TEAM_ENTRIES_PAGE + 1}`),
    db.all(sql`select tb.id as id, tb.size as size, tb.added_by as added_by, tb.created_at as created_at
      from team_blobs tb where tb.team_case_id = ${id} and ${lead} order by tb.created_at, tb.id limit ${TEAM_BLOBS_MAX}`),
    db.all(sql`select ti.id as id, ti.role as role, ti.stage_grant as stage_grant, ti.for_user_id as for_user_id, ti.uses as uses, ti.max_uses as max_uses, ti.created_at as created_at, ti.expires_at as expires_at, ti.revoked_at as revoked_at,
        um.user_id as used_by_id, uu.name as used_by_name, um.joined_at as used_at
      from team_invites ti
      left join team_members um on um.team_case_id = ti.team_case_id and um.invite_id = ti.id
        and um.user_id = (select m2.user_id from team_members m2 where m2.team_case_id = ti.team_case_id and m2.invite_id = ti.id order by m2.joined_at, m2.user_id limit 1)
      left join users uu on uu.id = um.user_id
      where ti.team_case_id = ${id} and ${lead} order by ti.created_at desc, ti.id limit 100`),
    // round 7 (lead): the OPEN colleague suggestions, who suggested whom (the dentist directory fields only); (member): what I suggested; (lead): the live e-mail invitations
    db.all(sql`select s.id as id, s.by_user_id as by_id, bu.name as by_name, s.target_user_id as target_id, tu.name as target_name, tu.main_specialty as target_specialty,
        tu.governorate as target_governorate, s.target_email as target_email, s.created_at as created_at
      from team_suggestions s join users bu on bu.id = s.by_user_id left join users tu on tu.id = s.target_user_id
      where s.team_case_id = ${id} and s.status = 'open' and ${lead} order by s.created_at desc, s.id limit ${TEAM_SUGGESTIONS_OPEN_MAX}`),
    db.all(sql`select s.id as id, s.status as status from team_suggestions s
      where s.team_case_id = ${id} and s.by_user_id = ${me} and ${access} order by s.created_at desc, s.id limit ${MY_SUGGESTIONS_SHOWN}`),
    db.all(sql`select ei.id as id, ei.email as email, ei.role as role, ei.created_at as created_at, ei.expires_at as expires_at
      from team_email_invites ei where ei.team_case_id = ${id} and ei.accepted_at is null and ei.revoked_at is null and ei.expires_at > ${now} and ${lead}
      order by ei.created_at desc, ei.id limit ${TEAM_EMAIL_INVITES_LIVE_MAX}`),
    ...needsBoxes,
  ]);
  const caseRow = rowsOfBatchEntry(raw[0])[0];
  if (!caseRow) throw gone();
  const dto = toTeamCaseDto(caseRow);
  const members: TeamMemberDto[] = [
    { userId: dto.leadId, name: dto.leadName, specialty: textOrNull(caseRow.lead_specialty), role: 'lead', stageGrant: null, joinedAt: dto.createdAt, removedAt: null, keyReady: num(caseRow.lead_key_ready) === 1 },
    ...rowsOfBatchEntry(raw[1]).map((r) => ({
      userId: String(r.user_id),
      name: String(r.name),
      specialty: textOrNull(r.specialty),
      role: String(r.role) as TeamRole,
      stageGrant: textOrNull(r.stage_grant),
      joinedAt: num(r.joined_at),
      removedAt: orNull(r.removed_at),
      keyReady: num(r.key_ready) === 1,
    })),
  ];
  const entryRows = rowsOfBatchEntry(raw[2]);
  const entries: TeamEntryDto[] = entryRows.slice(0, TEAM_ENTRIES_PAGE).map((r) => ({
    seq: num(r.seq),
    id: String(r.id),
    authorId: String(r.author_id),
    kind: String(r.kind) as TeamEntryDto['kind'],
    data: String(r.data),
    createdAt: num(r.created_at),
  }));
  const result: OpenTeamCaseResponse = { case: dto, role: dto.role, members, entries, more: entryRows.length > TEAM_ENTRIES_PAGE };
  if (dto.role === 'lead') {
    result.blobs = rowsOfBatchEntry(raw[3]).map((r): TeamBlobDto => ({ id: String(r.id), size: num(r.size), addedBy: textOrNull(r.added_by), createdAt: num(r.created_at) }));
    result.invites = rowsOfBatchEntry(raw[4]).map((r): TeamInviteDto => toInviteDto(r));
    result.suggestions = rowsOfBatchEntry(raw[5]).map(toSuggestionDto);
    result.emailInvites = rowsOfBatchEntry(raw[7]).map((r): TeamEmailInviteDto => ({ id: String(r.id), email: String(r.email), role: String(r.role) as TeamMemberRole, createdAt: num(r.created_at), expiresAt: num(r.expires_at) }));
  } else {
    result.mySuggestions = rowsOfBatchEntry(raw[6]).map((r): TeamMySuggestion => ({ id: String(r.id), status: String(r.status) as TeamMySuggestion['status'] }));
  }
  if (device !== null) result.needsBoxes = rowsOfBatchEntry(raw[8]).map((r): TeamNeedsBox => ({ userId: String(r.user_id), deviceId: String(r.device_id), publicKey: String(r.public_key) }));
  return result;
}

/** The newest suggestions a member sees of their own. */
const MY_SUGGESTIONS_SHOWN = 10;

function toSuggestionDto(r: Row): TeamSuggestionDto {
  const target: TeamSuggestionDto['target'] =
    r.target_id === null || r.target_id === undefined
      ? { email: String(r.target_email) }
      : { userId: String(r.target_id), name: String(r.target_name), specialty: textOrNull(r.target_specialty), governorate: textOrNull(r.target_governorate) };
  return { id: String(r.id), by: { userId: String(r.by_id), name: String(r.by_name) }, target, createdAt: num(r.created_at) };
}

function toInviteDto(r: Row): TeamInviteDto {
  return {
    id: String(r.id),
    role: String(r.role) as TeamMemberRole,
    stageGrant: textOrNull(r.stage_grant),
    forUserId: textOrNull(r.for_user_id),
    uses: num(r.uses),
    maxUses: num(r.max_uses),
    createdAt: num(r.created_at),
    expiresAt: num(r.expires_at),
    revokedAt: orNull(r.revoked_at),
    ...(r.used_by_id !== null && r.used_by_id !== undefined ? { usedBy: { userId: String(r.used_by_id), name: String(r.used_by_name), joinedAt: num(r.used_at) } } : {}),
  };
}

// ---------------------------------------------------------------- 4. read the body

/** The encrypted body of a case I can reach: its revision (the ETag) and the bytes; `notModified` when `ifNoneMatch` is the current revision (no read of the store). */
export async function readTeamBody(deps: TeamCaseDeps, me: string, id: string, now: number, ifNoneMatch: readonly number[]): Promise<{ rev: number; bytes: Uint8Array | null; notModified: boolean }> {
  const rows = await deps.db.all(sql`select c.body_key as body_key, c.body_rev as body_rev from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`);
  const row = rows[0] as Row | undefined;
  if (!row || num(row.body_rev) < 1 || !row.body_key) throw gone();
  const rev = num(row.body_rev);
  if (ifNoneMatch.includes(rev)) return { rev, bytes: null, notModified: true };
  const bytes = await deps.storage.get(String(row.body_key));
  if (!bytes) throw gone();
  return { rev, bytes, notModified: false };
}

// ---------------------------------------------------------------- 5. publish the body

async function deleteKeys(deps: TeamCaseDeps, keys: readonly string[]): Promise<void> {
  const failed: string[] = [];
  await Promise.all(
    keys.map(async (key) => {
      try {
        await deps.storage.delete(key);
      } catch {
        failed.push(key);
      }
    }),
  );
  // A delete that failed is queued, so the bytes cannot stay behind for good (blobs are stored with no expiry).
  if (failed.length > 0) {
    try {
      await deps.db.run(sql`insert or ignore into team_trash (storage_key, queued_at) values ${sql.join(failed.map((k) => sql`(${k}, ${Date.now()})`), sql`, `)}`);
    } catch {
      console.error('[team] could not queue a file for clean-up');
    }
  }
}

/**
 * Publish a new body (the lead only), with the optimistic lock `If-Match`. The bytes go under a NEW key first; then ONE batch: a select of the old
 * key, revision and role, and the update that points the row at the new key, adds one to the revision and restarts the 180 days, only for a row that is
 * mine, alive, at exactly the revision I named. Refused: the new bytes are removed (404 / 412 / 403); done: the old bytes are removed.
 */
export async function publishTeamBody(deps: TeamCaseDeps, me: string, id: string, bytes: Uint8Array, ifMatchRev: number, now: number): Promise<{ rev: number }> {
  const { db, storage } = deps;
  if (bytes.byteLength === 0) throw new ApiError(422, 'team_body_empty', 'There is nothing to upload.');
  if (bytes.byteLength > TEAM_BODY_MAX_BYTES) throw new ApiError(413, 'team_body_too_large', 'This case is too large to share.');

  const newKey = newStorageKey();
  await storage.put(newKey, bytes, 'application/octet-stream');
  let keep = false;
  try {
    const raw = await teamBatch({ caseId: id, me }, db, [
      db.all(sql`select c.body_key as body_key, c.body_rev as body_rev, c.lead_id as lead_id, ${activeUserSql(me)} as user_ok from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`),
      db.all(sql`update team_cases set body_key = ${newKey}, body_size = ${bytes.byteLength}, body_rev = body_rev + 1, active_at = ${now}, changed_at = ${now}
        where id = ${id} and lead_id = ${me} and ${aliveSql('team_cases', now)} and body_rev = ${ifMatchRev} and ${activeUserSql(me)} returning body_rev`),
    ]);
    const before = rowsOfBatchEntry(raw[0])[0];
    const updated = rowsOfBatchEntry(raw[1])[0];
    if (updated) {
      keep = true;
      if (before?.body_key) await deleteKeys(deps, [String(before.body_key)]);
      return { rev: num(updated.body_rev) };
    }
    // Nothing was written: every refusal removes the new bytes (the `finally`).
    if (!before || String(before.lead_id) !== me) throw gone();
    if (!num(before.user_ok)) throw inactive();
    throw new ApiError(412, TEAM_ERROR.bodyConflict, 'This shared case was changed somewhere else.', [{ path: TEAM_ERROR_FIELD.rev, code: String(num(before.body_rev)) }]);
  } finally {
    if (!keep) await deleteKeys(deps, [newKey]);
  }
}

// ---------------------------------------------------------------- 6. patch

export async function patchTeamCase(db: Db, me: string, id: string, patch: { allowExport?: boolean; teaser?: string }, now: number): Promise<TeamCaseDto> {
  const raw = await teamBatch({ caseId: id, me }, db, [
    db.run(sql`update team_cases set allow_export = case when ${patch.allowExport === undefined ? 0 : 1} = 1 then ${patch.allowExport ? 1 : 0} else allow_export end,
      teaser = case when ${patch.teaser === undefined ? 0 : 1} = 1 then ${patch.teaser ?? null} else teaser end, changed_at = ${now}
      where id = ${id} and lead_id = ${me} and ${aliveSql('team_cases', now)} and ${activeUserSql(me)}`),
    db.all(sql`select ${caseColumns(me)} from ${CASE_FROM} where c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)}`),
  ]);
  const row = rowsOfBatchEntry(raw[1])[0];
  if (!row) throw gone();
  return toTeamCaseDto(row);
}

// ---------------------------------------------------------------- 7. stop sharing

/**
 * Stop sharing (the lead only). ONE batch: the keys of the body and every photo are queued, every active member gets a `shared_removed` notice, the row
 * is deleted (members, invites, photos and entries go with it). Idempotent: a case that is gone (or not mine) changes nothing and is not an error.
 */
export async function stopTeamCase(deps: TeamCaseDeps, me: string, id: string, now: number): Promise<{ push: PushRow[] }> {
  const { db } = deps;
  const mine = sql`c.id = ${id} and c.lead_id = ${me} and ${activeUserSql(me)}`;
  const raw = await teamBatch({ caseId: id, me, before: true }, db, [
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), tm.user_id, 'shared_removed', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_cases c join users a on a.id = ${me} join team_members tm on tm.team_case_id = c.id and tm.removed_at is null
      where ${mine} and ${aliveSql('c', now)}`),
    queueCaseKeysStmt(db, mine, now),
    db.run(sql`delete from team_cases where id = ${id} and lead_id = ${me} and ${activeUserSql(me)}`),
    noticePushStmt(db, { now, actor: me, types: ['shared_removed'], caseId: id }),
  ]);
  return { push: pushRowsOf(raw[3]) };
}

// ---------------------------------------------------------------- 8. blobs

/**
 * Store one encrypted photo (the lead, or a contributor). The bytes go to the store first (no expiry), then ONE batch: a select of my role, and the
 * insert that writes the row only if the case is alive, I may write, the case holds fewer than 80 photos and 32 MiB, and a contributor has uploaded fewer
 * than 10 in the last 24 hours. A refused upload removes its bytes again.
 */
export async function addTeamBlob(deps: TeamCaseDeps, me: string, id: string, bytes: Uint8Array, now: number): Promise<{ id: string }> {
  const { db, storage } = deps;
  if (bytes.byteLength === 0) throw new ApiError(422, 'team_blob_empty', 'There is nothing to upload.');
  if (bytes.byteLength > TEAM_BLOB_MAX_BYTES) throw new ApiError(413, 'team_blob_too_large', 'This photo is too large to share.');

  const blobId = newShareId();
  const key = newStorageKey();
  await storage.put(key, bytes, 'application/octet-stream');
  let keep = false;
  try {
    const contributor = sql`exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me} and tm.role = 'contributor' and tm.removed_at is null)`;
    const raw = await runBatch(db, [
      db.all(sql`select ${roleSql('c', me)} as my_role, ${activeUserSql(me)} as user_ok from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`),
      db.all(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at)
        select c.id, ${blobId}, ${key}, ${bytes.byteLength}, ${me}, ${now} from team_cases c
        where c.id = ${id} and ${aliveSql('c', now)} and ${activeUserSql(me)} and (c.lead_id = ${me} or ${contributor})
          and (select count(*) from team_blobs tb where tb.team_case_id = c.id) < ${TEAM_BLOBS_MAX}
          and (select coalesce(sum(tb.size), 0) from team_blobs tb where tb.team_case_id = c.id) + ${bytes.byteLength} <= ${TEAM_BLOBS_MAX_BYTES}
          and (c.lead_id = ${me} or (select count(*) from team_blobs tb where tb.team_case_id = c.id and tb.added_by = ${me} and tb.created_at > ${now - DAY_MS}) < ${TEAM_CONTRIBUTOR_BLOBS_PER_DAY})
        returning id`),
    ]);
    const found = rowsOfBatchEntry(raw[0])[0];
    if (rowsOfBatchEntry(raw[1]).length > 0) {
      keep = true;
      return { id: blobId };
    }
    if (!found) throw gone();
    if (found.my_role === 'viewer') throw new ApiError(403, TEAM_ERROR.readOnly, 'You can only read this shared case.');
    if (!num(found.user_ok)) throw inactive();
    throw new ApiError(429, TEAM_ERROR.blobLimit, 'This shared case cannot hold more photos right now.');
  } finally {
    if (!keep) await deleteKeys(deps, [key]);
  }
}

/** The encrypted bytes of one photo of a case I can reach, or a 404. ONE call + one read of the store. */
export async function readTeamBlob(deps: TeamCaseDeps, me: string, id: string, blobId: string, now: number): Promise<Uint8Array> {
  const rows = await deps.db.all(sql`select tb.storage_key as storage_key from team_blobs tb where tb.team_case_id = ${id} and tb.id = ${blobId} and ${accessExistsSql(id, me, now)}`);
  const row = rows[0] as Row | undefined;
  if (!row) throw gone();
  const bytes = await deps.storage.get(String(row.storage_key));
  if (!bytes) throw gone();
  return bytes;
}

/** Delete photos (the lead only): their keys are queued and their rows removed in one batch. `deleted` is how many rows went. */
export async function deleteTeamBlobs(db: Db, me: string, id: string, ids: readonly string[], now: number): Promise<{ deleted: number }> {
  const unique = [...new Set(ids)];
  const allowed = sql`${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`;
  const raw = await runBatch(db, [
    db.all(sql`select exists (select 1 from team_cases lc where lc.id = ${id} and lc.lead_id = ${me} and ${aliveSql('lc', now)}) as ok`),
    db.run(sql`insert or ignore into team_trash (storage_key, queued_at)
      select tb.storage_key, ${now} from team_blobs tb where tb.team_case_id = ${id} and tb.id in (${sqlValues(unique)}) and ${allowed}`),
    db.all(sql`delete from team_blobs where team_case_id = ${id} and id in (${sqlValues(unique)}) and ${allowed} returning id`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.ok)) throw gone();
  return { deleted: rowsOfBatchEntry(raw[2]).length };
}

// ---------------------------------------------------------------- 11. entries

/** Which kinds each role may write, as a SQL list. */
const kindList = (role: TeamRole): SQL => sqlValues(TEAM_ENTRY_KINDS_BY_ROLE[role].length > 0 ? TEAM_ENTRY_KINDS_BY_ROLE[role] : ['']);

/**
 * Append one journal entry (the lead or a contributor). ONE batch, in this order:
 *  1. a select reports what the batch finds (my role, an entry with this id, today's count);
 *  1b. (round 7) for a COMMENT with `mentions`: one `shared_mention` notice per mentioned lead / active member other than the author (ids that match nobody are ignored);
 *  2. the `shared_activity` notices (ONE insert ... select over the lead and every active member minus the author and minus anybody just mentioned, skipping anybody who still has an
 *     UNREAD such notice for this case from the last hour) - only for a NEW entry that will be written (the same condition as the insert);
 *  3. the entry itself (every cap and the role's kinds are part of the insert; `on conflict do nothing` makes a retry of the same id harmless);
 *  4. the count, `active_at` (the 180 days start again) and `changed_at`, recomputed from the rows, so a retry can never count twice.
 */
export async function appendTeamEntry(
  db: Db,
  me: string,
  id: string,
  entry: AppendTeamEntryBody,
  now: number,
  opts: { leadKinds?: readonly TeamEntryKind[] } = {},
): Promise<{ seq: number; duplicate: boolean; push: PushRow[] }> {
  const { id: entryId, kind, data } = entry;
  const contributor = sql`exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me} and tm.role = 'contributor' and tm.removed_at is null)`;
  const canWrite = sql`c.id = ${id} and ${aliveSql('c', now)} and ${activeUserSql(me)}
    and ((c.lead_id = ${me} and ${kind} in (${opts.leadKinds ? sqlValues(opts.leadKinds) : kindList('lead')})) or (${kind} in (${kindList('contributor')}) and ${contributor}))
    and c.entry_count < ${TEAM_ENTRIES_MAX}
    and (select count(*) from team_entries te where te.team_case_id = c.id and te.author_id = ${me} and te.created_at > ${now - DAY_MS}) < ${TEAM_ENTRIES_PER_DAY}`;
  const same = sql`select te.seq, te.author_id from team_entries te where te.team_case_id = ${id} and te.id = ${entryId}`;
  // Round 7, @mentions: only a COMMENT carries them. The ids are matched against the lead and the active members (never the author) INSIDE the statement, so an
  // unknown id is simply not matched. A mentioned colleague gets ONE notice for the entry, the mention (the activity notice skips them).
  const mentions = kind === 'comment' ? (entry.mentions ?? []) : [];
  const mentionIds = JSON.stringify(mentions);
  const mentionData =
    entry.stageId === undefined ? sql`json_object('teamCaseId', c.id, 'fromName', a.name)` : sql`json_object('teamCaseId', c.id, 'fromName', a.name, 'stageId', ${entry.stageId})`;
  const recipients = sql`(select cc.lead_id as user_id from team_cases cc where cc.id = ${id}
            union select tm.user_id from team_members tm where tm.team_case_id = ${id} and tm.removed_at is null)`;
  /** 1 when the mention statement is part of the batch (it shifts the position of the entry insert). */
  const m = mentions.length === 0 ? 0 : 1;

  const raw = await teamBatch({ caseId: id, me }, db, [
    db.all(sql`select ${roleSql('c', me)} as my_role, ${activeUserSql(me)} as user_ok,
        (select te.seq from team_entries te where te.team_case_id = c.id and te.id = ${entryId}) as dup_seq,
        (select te.author_id from team_entries te where te.team_case_id = c.id and te.id = ${entryId}) as dup_author
      from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`),
    ...(mentions.length === 0
      ? []
      : [
          db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
            select lower(hex(randomblob(16))), r.user_id, 'shared_mention', ${mentionData}, ${now}, ${me}
            from team_cases c
            join users a on a.id = ${me}
            join ${recipients} r on r.user_id <> ${me}
            where ${canWrite} and not exists (${same}) and r.user_id in (select mj.value from json_each(${mentionIds}) mj)`),
        ]),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), r.user_id, 'shared_activity', json_object('teamCaseId', c.id, 'fromName', a.name, 'kind', ${kind}), ${now}, ${me}
      from team_cases c
      join users a on a.id = ${me}
      join ${recipients} r on r.user_id <> ${me}
      where ${canWrite} and not exists (${same})
        and r.user_id not in (select mj.value from json_each(${mentionIds}) mj)
        and not exists (select 1 from notifications n where n.user_id = r.user_id and n.type = 'shared_activity' and n.read_at is null
                          and n.created_at > ${now - HOUR_MS} and json_extract(n.data, '$.teamCaseId') = c.id)`),
    db.all(sql`insert into team_entries (team_case_id, id, author_id, kind, data, created_at)
      select c.id, ${entryId}, ${me}, ${kind}, ${data}, ${now} from team_cases c where ${canWrite}
      on conflict (team_case_id, id) do nothing returning seq`),
    db.run(sql`update team_cases set entry_count = (select count(*) from team_entries te where te.team_case_id = team_cases.id), active_at = ${now}, changed_at = ${now}
      where id = ${id} and ${accessSql('team_cases', me, now)} and ${activeUserSql(me)}
        and exists (select 1 from team_entries te where te.team_case_id = ${id} and te.id = ${entryId} and te.author_id = ${me})`),
    // 5. (phone pushes) read LAST. A comment buzzes the lead and every active member even when the hourly dedupe wrote no bell notice (the mentioned get the
    //    mention instead); any other kind buzzes only the people whose notice this batch wrote.
    kind === 'comment' ? commentPushStmt(db, { now, me, caseId: id, entryId, mentionIds }) : noticePushStmt(db, { now, actor: me, caseId: id, types: ['shared_activity'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  const role = String(found.my_role) as TeamRole;
  if (role === 'viewer') throw new ApiError(403, TEAM_ERROR.readOnly, 'You can only read this shared case.');
  if (!(role === 'lead' && opts.leadKinds ? opts.leadKinds : TEAM_ENTRY_KINDS_BY_ROLE[role]).includes(kind)) throw new ApiError(403, TEAM_ERROR.kindForbidden, 'You cannot add this kind of note to this shared case.');
  if (found.dup_seq !== null && found.dup_seq !== undefined) {
    if (String(found.dup_author) !== me) throw new ApiError(409, 'team_entry_id_taken', 'This entry id is already used.');
    return { seq: num(found.dup_seq), duplicate: true, push: [] };
  }
  const written = rowsOfBatchEntry(raw[2 + m])[0];
  if (written) return { seq: num(written.seq), duplicate: false, push: pushRowsOf(raw[raw.length - 1]) };
  if (!num(found.user_ok)) throw inactive();
  throw new ApiError(429, TEAM_ERROR.entryLimit, 'This shared case cannot take more notes right now.');
}

// ---------------------------------------------------------------- 12. invites

/** Make an invite link record (the lead only). The link with the key is made on the lead's device. */
export async function createTeamInvite(
  db: Db,
  me: string,
  id: string,
  body: { role: TeamMemberRole; stageGrant?: string; forUserId?: string; suggestionId?: string },
  now: number,
): Promise<{ invite: TeamInviteDto; push: PushRow[] }> {
  const inviteId = newShareId();
  const expiresAt = teamInviteEndsAt(now);
  const grant = body.stageGrant ?? null;
  const forUser = body.forUserId ?? null;
  const forUserOk = forUser === null ? sql`1` : sql`exists (select 1 from users t where t.id = ${forUser} and ${activeColleagueSql('t', me)})
    and not exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${forUser} and tm.removed_at is null)`;
  const liveInvites = sql`(select count(*) from team_invites ti where ti.team_case_id = c.id and ti.revoked_at is null and ti.expires_at > ${now})`;
  const raw = await runBatch(db, [
    db.all(sql`select c.body_rev as body_rev, ${forUserOk} as for_ok, ${liveInvites} as live, ${activeUserSql(me)} as user_ok,
        (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) as members,
        (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${forUser} and tm.removed_at is null) as already_member
      from team_cases c where c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)}`),
    db.all(sql`insert into team_invites (id, team_case_id, role, stage_grant, for_user_id, max_uses, uses, created_at, expires_at)
      select ${inviteId}, c.id, ${body.role}, ${grant}, ${forUser}, ${TEAM_INVITE_MAX_USES}, 0, ${now}, ${expiresAt}
      from team_cases c
      where c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)} and c.body_rev >= 1 and ${activeUserSql(me)} and ${forUserOk} and ${liveInvites} < ${TEAM_INVITES_LIVE_MAX}
        and (${forUser} is null or (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) < ${TEAM_MEMBERS_MAX})
      returning id`),
    ...(body.suggestionId === undefined
      ? []
      : [db.run(sql`update team_suggestions set status = 'approved', decided_at = ${now}
          where id = ${body.suggestionId} and team_case_id = ${id} and status = 'open' and target_user_id = ${forUser}
            and exists (select 1 from team_invites ti where ti.id = ${inviteId})`)]),
    ...(forUser === null
      ? []
      : [
          db.run(sql`delete from notifications where user_id = ${forUser} and type = 'shared_invited' and read_at is null
            and json_extract(data, '$.teamCaseId') = ${id}
            and exists (select 1 from team_invites ti where ti.id = ${inviteId})`),
          db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
            select lower(hex(randomblob(16))), ${forUser}, 'shared_invited', json_object('teamCaseId', ${id}, 'fromName', a.name, 'inviteId', ${inviteId}), ${now}, ${me}
            from users a where a.id = ${me} and exists (select 1 from team_invites ti where ti.id = ${inviteId})`),
          noticePushStmt(db, { now, actor: me, recipient: forUser, caseId: id, types: ['shared_invited'] }),
        ]),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (rowsOfBatchEntry(raw[1]).length > 0) {
    return {
      invite: { id: inviteId, role: body.role, stageGrant: grant, forUserId: forUser, uses: 0, maxUses: TEAM_INVITE_MAX_USES, createdAt: now, expiresAt, revokedAt: null },
      push: forUser === null ? [] : pushRowsOf(raw[raw.length - 1]),
    };
  }
  if (!found) throw gone();
  if (!num(found.user_ok)) throw inactive();
  if (num(found.body_rev) < 1) throw new ApiError(409, TEAM_ERROR.caseNotReady, 'Share the case first, then invite colleagues.');
  if (found.already_member) throw new ApiError(409, TEAM_ERROR.memberExists, 'This colleague is already on the case.');
  if (forUser !== null && num(found.members) >= TEAM_MEMBERS_MAX) throw new ApiError(409, TEAM_ERROR.full, 'This shared case already has the most colleagues allowed.');
  if (!num(found.for_ok)) throw new ApiError(404, 'dentist_not_found', 'This colleague was not found.');
  throw new ApiError(429, 'team_invite_limit', 'This shared case has the most invitation links allowed. Remove one first.');
}

/** Revoke an invite (the lead only). Idempotent. */
export async function revokeTeamInvite(db: Db, me: string, id: string, inviteId: string, now: number): Promise<void> {
  const raw = await runBatch(db, [
    db.all(sql`select exists (select 1 from team_cases lc where lc.id = ${id} and lc.lead_id = ${me} and ${aliveSql('lc', now)}) as ok`),
    db.run(sql`update team_invites set revoked_at = ${now} where id = ${inviteId} and team_case_id = ${id} and revoked_at is null and ${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.ok)) throw gone();
}

// ---------------------------------------------------------------- 14. accept

/**
 * Accept an invite. ONE batch, in this order (the `shared_joined` notice, with a random id, is the proof that this very batch let the person in, so
 * every later statement is conditional on it and a repeat of the same request can never count twice):
 *  1. a select of the invite, the case and my own member row (it decides the answer);
 *  2. the notice to the lead - written only if EVERY rule holds (invite not revoked, not expired, `uses < max_uses`, meant for me or for anybody; case alive
 *     and published; I am not the lead; fewer than 20 active members; I was not removed after the invite was made; my account is active);
 *  3. the member row (a new one, or a removed member comes back: only a row with `removed_at` set is ever revived);
 *  4. `uses + 1`, and `active_at` / `changed_at` of the case.
 * Somebody who is already an active member gets `already: true` even for a used-up or expired link (it keeps working as an unlock link for them).
 */
export async function acceptTeamInvite(db: Db, me: string, inviteId: string, now: number): Promise<{ response: AcceptTeamInviteResponse; push: PushRow[] }> {
  const proof = randomUUID();
  const joined = sql`exists (select 1 from notifications where id = ${proof})`;
  const joinable = sql`i.id = ${inviteId} and i.revoked_at is null and i.expires_at > ${now} and i.uses < i.max_uses and (i.for_user_id is null or i.for_user_id = ${me})
    and ${aliveSql('c', now)} and c.body_rev >= 1 and c.lead_id <> ${me} and ${activeUserSql(me)}
    and (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) < ${TEAM_MEMBERS_MAX}
    and not exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me} and (tm.removed_at is null or tm.removed_at >= i.created_at))`;
  const raw = await teamBatch({ caseId: sql`(select team_case_id from team_invites where id = ${inviteId})`, me }, db, [
    db.all(sql`select i.team_case_id as case_id, i.role as invite_role, i.uses as uses, i.max_uses as max_uses, i.expires_at as expires_at, i.revoked_at as revoked_at,
        i.for_user_id as for_user_id, i.created_at as invite_created_at, c.lead_id as lead_id, c.active_at as active_at, c.body_rev as body_rev,
        (select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null) as members,
        (select tm.role from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me} and tm.removed_at is null) as my_role,
        (select tm.removed_at from team_members tm where tm.team_case_id = c.id and tm.user_id = ${me}) as my_removed_at,
        ${activeUserSql(me)} as user_ok
      from team_invites i join team_cases c on c.id = i.team_case_id where i.id = ${inviteId}`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select ${proof}, c.lead_id, 'shared_joined', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_invites i join team_cases c on c.id = i.team_case_id join users a on a.id = ${me}
      where ${joinable}`),
    db.run(sql`insert into team_members (team_case_id, user_id, role, stage_grant, invite_id, joined_at, removed_at)
      select i.team_case_id, ${me}, i.role, i.stage_grant, i.id, ${now}, null from team_invites i where i.id = ${inviteId} and ${joined}
      on conflict (team_case_id, user_id) do update set role = excluded.role, stage_grant = excluded.stage_grant, invite_id = excluded.invite_id,
        joined_at = excluded.joined_at, removed_at = null where team_members.removed_at is not null`),
    db.run(sql`update team_invites set uses = uses + 1 where id = ${inviteId} and ${joined}`),
    db.run(sql`update team_cases set active_at = ${now}, changed_at = ${now} where id = (select team_case_id from team_invites where id = ${inviteId}) and ${joined}`),
    db.all(sql`select 1 as ok where ${joined}`),
    noticePushStmt(db, { now, actor: me, types: ['shared_joined'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw inviteGone();
  if (rowsOfBatchEntry(raw[5]).length > 0) {
    return { response: { teamCaseId: String(found.case_id), role: String(found.invite_role) as TeamMemberRole, already: false }, push: pushRowsOf(raw[6]) };
  }
  const alive = num(found.active_at) > deadLine(now);
  if (alive && found.my_role) return { response: { teamCaseId: String(found.case_id), role: String(found.my_role) as TeamMemberRole, already: true }, push: [] };
  const removedAfter = found.my_removed_at !== null && found.my_removed_at !== undefined && num(found.my_removed_at) >= num(found.invite_created_at);
  const usable =
    alive &&
    num(found.body_rev) >= 1 &&
    found.revoked_at === null &&
    num(found.expires_at) > now &&
    num(found.uses) < num(found.max_uses) &&
    (found.for_user_id === null || String(found.for_user_id) === me) &&
    String(found.lead_id) !== me &&
    !removedAfter;
  if (!usable) throw inviteGone();
  if (!num(found.user_ok)) throw inactive();
  if (num(found.members) >= TEAM_MEMBERS_MAX) throw new ApiError(409, TEAM_ERROR.full, 'This shared case already has the most colleagues allowed.');
  throw inviteGone();
}

// ---------------------------------------------------------------- 15. members

const MEMBER_COLUMNS = sql.raw('tm.user_id as user_id, u.name as name, u.main_specialty as specialty, tm.role as role, tm.stage_grant as stage_grant, tm.joined_at as joined_at, tm.removed_at as removed_at');

function toMemberDto(r: Row): TeamMemberDto {
  return { userId: String(r.user_id), name: String(r.name), specialty: textOrNull(r.specialty), role: String(r.role) as TeamRole, stageGrant: textOrNull(r.stage_grant), joinedAt: num(r.joined_at), removedAt: orNull(r.removed_at) };
}

/** Change a member's role and/or stage grant (the lead only). */
export async function patchTeamMember(db: Db, me: string, id: string, target: string, patch: { role?: TeamMemberRole; stageGrant?: string | null }, now: number): Promise<TeamMemberDto> {
  const hasGrant = patch.stageGrant !== undefined;
  const raw = await teamBatch({ caseId: id, me, extra: [target] }, db, [
    db.run(sql`update team_members set role = coalesce(${patch.role ?? null}, role), stage_grant = case when ${hasGrant ? 1 : 0} = 1 then ${patch.stageGrant ?? null} else stage_grant end
      where team_case_id = ${id} and user_id = ${target} and removed_at is null and ${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`),
    db.run(sql`update team_cases set changed_at = ${now}
      where id = ${id} and lead_id = ${me} and ${aliveSql('team_cases', now)} and ${activeUserSql(me)}
        and exists (select 1 from team_members tm where tm.team_case_id = ${id} and tm.user_id = ${target} and tm.removed_at is null)`),
    db.all(sql`select ${MEMBER_COLUMNS} from team_members tm join users u on u.id = tm.user_id
      where tm.team_case_id = ${id} and tm.user_id = ${target} and tm.removed_at is null and ${leadAliveSql(id, me, now)}`),
  ]);
  const row = rowsOfBatchEntry(raw[2])[0];
  if (!row) throw gone();
  return toMemberDto(row);
}

/**
 * Remove a member: the lead removes anybody, a member removes only themself (`target` equals `me`). Idempotent. The `shared_removed` notice goes to the
 * removed person only when the lead did it, and is written only if that person really was an active member (the notice is placed BEFORE the update, so
 * it sees the member as they were). The case's `changed_at` moves so every device refreshes. A caller who is neither the lead nor the target gets the
 * usual 404 (the answer for everything else is 200, which tells nobody anything).
 */
export async function removeTeamMember(db: Db, me: string, id: string, target: string, now: number): Promise<{ push: PushRow[] }> {
  const authorised = sql`(${target} = ${me} or ${leadAliveSql(id, me, now)})`;
  const raw = await teamBatch({ caseId: id, me, extra: [target], before: true }, db, [
    db.all(sql`select ${authorised} as ok`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), ${target}, 'shared_removed', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_cases c join users a on a.id = ${me}
      where c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)} and ${target} <> ${me} and ${activeUserSql(me)}
        and exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${target} and tm.removed_at is null)`),
    db.run(sql`update team_members set removed_at = ${now}
      where team_case_id = ${id} and user_id = ${target} and removed_at is null and ${authorised} and ${activeUserSql(me)}`),
    // The removed person's boxes go with them (a box is the key locked for one of their devices). Only a person who has a removed member row can lose boxes here,
    // so the lead's own boxes can never be hit; a removal that is repeated has nothing left to delete.
    db.run(sql`delete from team_key_boxes where team_case_id = ${id} and user_id = ${target} and ${authorised} and ${activeUserSql(me)}
      and exists (select 1 from team_members tm where tm.team_case_id = ${id} and tm.user_id = ${target} and tm.removed_at is not null)`),
    db.run(sql`update team_cases set changed_at = ${now}
      where id = ${id} and ${authorised} and ${activeUserSql(me)}
        and exists (select 1 from team_members tm where tm.team_case_id = ${id} and tm.user_id = ${target} and tm.removed_at = ${now})`),
    // only when the lead removed somebody (a member who leaves writes no notice, so this reads nothing)
    noticePushStmt(db, { now, actor: me, recipient: target, caseId: id, types: ['shared_removed'] }),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.ok)) throw gone();
  return { push: pushRowsOf(raw[raw.length - 1]) };
}

// ---------------------------------------------------------------- 16b. devices and boxes (an in-app invite: no link, a lock per device)

/**
 * My devices beyond the newest `TEAM_DEVICES_MAX` (the device being registered always counts as the newest, so it is never the one that gives way).
 * The account lock's reserved row is not a device: it is never counted and never gives way.
 */
const devicesBeyondCap = (me: string, keep: string): SQL =>
  sql`select bd.device_id from team_devices bd where bd.user_id = ${me} and bd.device_id <> ${TEAM_ACCOUNT_DEVICE_ID} order by (bd.device_id = ${keep}) desc, bd.seen_at desc, bd.device_id limit -1 offset ${TEAM_DEVICES_MAX}`;

/**
 * The leaders of the live cases where `me` is an ACTIVE MEMBER (not the lead) and this device / the account lock is NEW or has a DIFFERENT key (so no box
 * exists for it, or the one that did is deleted by the very next statement): they are the people whose open app can lock the key for it. Read INSIDE the
 * register batch, BEFORE the upsert (`newLock` reads the stored row), so a plain refresh of a lock that is already known wakes nobody. Only ids come out; they are used for a `team` nudge and nothing else.
 */
function waitingLeadsSql(me: string, newLock: SQL, now: number): SQL {
  return sql`select distinct c.lead_id as user_id from team_cases c join team_members tm on tm.team_case_id = c.id and tm.user_id = ${me} and tm.removed_at is null
    where ${aliveSql('c', now)} and c.lead_id <> ${me} and ${activeUserSql(me)} and ${newLock}`;
}

/**
 * Register (or refresh) one of my devices: its id and its PUBLIC key. ONE batch, in this order:
 *  0. (read) the leaders of the cases I am a member of that hold no box for this device, when the device is NEW or has a DIFFERENT key: each gets a `team`
 *     nudge on the live line so an open app locks the key for this device within a second or two (ids only, nothing else leaves);
 *  1. the boxes of this device id if it comes back with a DIFFERENT key (they were locked for the old key and can never be opened);
 *  2. when the device is NEW or has a DIFFERENT key: every live case I lead or belong to gets `changed_at` = now, so the pulse of everybody in those cases
 *     moves and a device that holds the key delivers this device's box within one pulse (a plain refresh changes nothing);
 *  3. the upsert (`created_at` stays, the key and `seen_at` move) - only for an active account;
 *  4. the cap: my devices beyond the newest `TEAM_DEVICES_MAX` by `seen_at` lose their boxes, then they go themselves.
 * The select in front only tells a refusal (a suspended account) from success. The reserved account-lock id never comes here (the route refuses it).
 */
export async function putTeamDevice(db: Db, me: string, body: PutTeamDeviceBody, now: number): Promise<{ deviceId: string }> {
  const { deviceId, publicKey } = body;
  const ok = activeUserSql(me);
  const raw = await runBatch(db, [
    db.all(sql`select ${ok} as user_ok`),
    db.all(waitingLeadsSql(me, sql`not exists (select 1 from team_devices d where d.user_id = ${me} and d.device_id = ${deviceId} and d.public_key = ${publicKey})`, now)),
    db.run(sql`delete from team_key_boxes where user_id = ${me} and device_id = ${deviceId} and ${ok}
      and exists (select 1 from team_devices d where d.user_id = ${me} and d.device_id = ${deviceId} and d.public_key <> ${publicKey})`),
    db.run(sql`update team_cases set changed_at = ${now}
      where ${accessSql('team_cases', me, now)} and ${ok}
        and not exists (select 1 from team_devices d where d.user_id = ${me} and d.device_id = ${deviceId} and d.public_key = ${publicKey})`),
    db.run(sql`insert into team_devices (user_id, device_id, public_key, created_at, seen_at) select ${me}, ${deviceId}, ${publicKey}, ${now}, ${now} where ${ok}
      on conflict (user_id, device_id) do update set public_key = excluded.public_key, seen_at = excluded.seen_at`),
    db.run(sql`delete from team_key_boxes where user_id = ${me} and ${ok} and device_id in (${devicesBeyondCap(me, deviceId)})`),
    db.run(sql`delete from team_devices where user_id = ${me} and ${ok} and device_id in (${devicesBeyondCap(me, deviceId)})`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.user_ok)) throw inactive();
  emitNudge(me, 'team');
  for (const r of rowsOfBatchEntry(raw[1])) emitNudge(String(r.user_id), 'team');
  return { deviceId };
}

/** Forget one of my devices and every box locked for it (the app calls it on sign-out). Idempotent: a device that is not there changes nothing. */
export async function deleteTeamDevice(db: Db, me: string, deviceId: string): Promise<void> {
  await runBatch(db, [
    db.run(sql`delete from team_key_boxes where user_id = ${me} and device_id = ${deviceId}`),
    db.run(sql`delete from team_devices where user_id = ${me} and device_id = ${deviceId}`),
  ]);
  emitNudge(me, 'team');
}

/**
 * The public keys of an active colleague's devices (at most `TEAM_DEVICES_MAX` in all): their account lock first when they have one, then the devices, newest first;
 * `[]` for anybody who cannot be invited, so accounts cannot be probed.
 */
export async function listColleagueDevices(db: Db, me: string, userId: string): Promise<TeamDevicePublic[]> {
  const rows = await db.all(sql`select d.device_id as device_id, d.public_key as public_key from team_devices d join users u on u.id = d.user_id
    where d.user_id = ${userId} and ${activeColleagueSql('u', me)} order by (d.device_id = ${TEAM_ACCOUNT_DEVICE_ID}) desc, d.seen_at desc, d.device_id limit ${TEAM_DEVICES_MAX}`);
  return (rows as Row[]).map((r) => ({ deviceId: String(r.device_id), publicKey: String(r.public_key) }));
}

// ---------------------------------------------------------------- 16c. the account lock (one key pair per account, locked with the password)

/** The caller's account lock, or null when the account has none. ONE read. */
export async function readTeamAccount(db: Db, me: string): Promise<TeamAccountLock | null> {
  const rows = await db.all(sql`select public_key, wrapped_key, salt, iterations from team_account_keys where user_id = ${me}`);
  const r = (rows as Row[])[0];
  return r ? { publicKey: String(r.public_key), wrappedKey: String(r.wrapped_key), salt: String(r.salt), iterations: num(r.iterations) } : null;
}

/**
 * Store (or replace) my account lock. `wrappedKey` is ciphertext the server cannot open; it is stored and handed back as it came. The public half is also
 * the `team_devices` row of the reserved device id, so the boxes for the account work like device boxes. ONE batch, in this order:
 *  1. when the public key is NEW or DIFFERENT from the stored one: the boxes locked for the old key are deleted (they can never be opened), and every live
 *     case I lead or belong to gets `changed_at` = now, so the others' pulse moves and a device that holds the key boxes it again within one pulse;
 *  2. the lock is upserted (`created_at` stays), then its mirror row in `team_devices` (`seen_at` moves) - only for an active account.
 * The same public key again (the same lock wrapped under a new password) keeps the boxes and changes no case. The select in front only tells a refusal.
 */
export async function putTeamAccount(db: Db, me: string, body: PutTeamAccountBody, now: number): Promise<TeamAccountLock> {
  const { publicKey, wrappedKey, salt, iterations } = body;
  const ok = activeUserSql(me);
  const changed = sql`not exists (select 1 from team_account_keys ak where ak.user_id = ${me} and ak.public_key = ${publicKey})`;
  const raw = await runBatch(db, [
    db.all(sql`select ${ok} as user_ok`),
    db.all(waitingLeadsSql(me, changed, now)),
    db.run(sql`delete from team_key_boxes where user_id = ${me} and device_id = ${TEAM_ACCOUNT_DEVICE_ID} and ${ok} and ${changed}`),
    db.run(sql`update team_cases set changed_at = ${now} where ${accessSql('team_cases', me, now)} and ${ok} and ${changed}`),
    db.run(sql`insert into team_account_keys (user_id, public_key, wrapped_key, salt, iterations, created_at, updated_at)
      select ${me}, ${publicKey}, ${wrappedKey}, ${salt}, ${iterations}, ${now}, ${now} where ${ok}
      on conflict (user_id) do update set public_key = excluded.public_key, wrapped_key = excluded.wrapped_key, salt = excluded.salt,
        iterations = excluded.iterations, updated_at = excluded.updated_at`),
    db.run(sql`insert into team_devices (user_id, device_id, public_key, created_at, seen_at)
      select ${me}, ${TEAM_ACCOUNT_DEVICE_ID}, ${publicKey}, ${now}, ${now} where ${ok}
      on conflict (user_id, device_id) do update set public_key = excluded.public_key, seen_at = excluded.seen_at`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.user_ok)) throw inactive();
  emitNudge(me, 'team');
  for (const r of rowsOfBatchEntry(raw[1])) emitNudge(String(r.user_id), 'team');
  return { publicKey, wrappedKey, salt, iterations };
}

/**
 * ONE statement that stores the given boxes for case `caseId`, written by `me`. The boxes travel as ONE JSON parameter read with `json_each` (a D1 query may
 * bind only 100 values, and 40 boxes of three values each is more). A box is written only when the case is alive, my account is active, `extra` holds, the
 * (person, device) pair exists in `team_devices` and that person is the lead, an active member, or has a live named invitation; every other box is skipped without
 * an error. A box that is already there is replaced. `extra` is evaluated per row and may use the case as `c`.
 */
function storeBoxesSql(caseId: string, me: string, boxes: readonly TeamBoxIn[], now: number, extra: SQL): SQL {
  const user = sql`json_extract(j.value, '$.userId')`;
  const device = sql`json_extract(j.value, '$.deviceId')`;
  const box = sql`json_extract(j.value, '$.box')`;
  const json = JSON.stringify(boxes.map((b) => ({ userId: b.userId, deviceId: b.deviceId, box: b.box })));
  return sql`insert into team_key_boxes (team_case_id, user_id, device_id, box, by_user_id, created_at)
    select c.id, ${user}, ${device}, ${box}, ${me}, ${now}
    from json_each(${json}) j join team_cases c on c.id = ${caseId}
    where ${aliveSql('c', now)} and ${activeUserSql(me)} and (${extra})
      and exists (select 1 from team_devices d where d.user_id = ${user} and d.device_id = ${device})
      and (${user} = c.lead_id
        or exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${user} and tm.removed_at is null)
        or exists (select 1 from team_invites ti where ti.team_case_id = c.id and ti.for_user_id = ${user} and ti.revoked_at is null and ti.expires_at > ${now} and ti.uses < ti.max_uses))
    on conflict (team_case_id, user_id, device_id) do update set box = excluded.box, by_user_id = excluded.by_user_id, created_at = excluded.created_at`;
}

/**
 * Add a colleague picked by name, with no link (the lead only). ONE batch, in this order (the `shared_invited` notice, with a random id, is the proof that this
 * very batch let the person in, like the `shared_joined` notice of an accept, so every later statement is conditional on it and nothing can be written twice):
 *  1. a select of the facts (case, my account, the colleague, the member count, whether they already are a member) - it decides the answer when nothing was written;
 *  2. the colleague's older UNREAD `shared_invited` notice for this case is dropped (a lead who removes and adds again never floods the bell: one unread stays);
 *  3. the notice - written only if EVERY rule holds (the case is mine and alive, my account is active, the colleague passes `activeColleagueSql` (so is not me),
 *     fewer than 20 active members, the colleague is not an active member already);
 *  4. the member row (a new one, or a removed member comes back: `removed_at` cleared, new role and grant, `joined_at` now, no invite);
 *  5. the boxes, only for devices the colleague has registered (any other is skipped);
 *  6. `active_at` and `changed_at` of the case; 7. the roster entry that is the answer.
 */
export async function addTeamMember(db: Db, me: string, id: string, body: AddTeamMemberBody, now: number): Promise<{ member: TeamMemberDto; push: PushRow[] }> {
  const { userId: target, role, boxes } = body;
  const grant = body.stageGrant ?? null;
  const proof = randomUUID();
  const joined = sql`exists (select 1 from notifications where id = ${proof})`;
  const targetOk = sql`exists (select 1 from users t where t.id = ${target} and ${activeColleagueSql('t', me)})`;
  const members = sql`(select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null)`;
  const isMember = sql`exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${target} and tm.removed_at is null)`;
  const allowed = sql`c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)} and ${activeUserSql(me)} and ${targetOk} and ${members} < ${TEAM_MEMBERS_MAX} and not ${isMember}`;
  const raw = await teamBatch({ caseId: id, me, extra: [target] }, db, [
    db.all(sql`select ${activeUserSql(me)} as user_ok, ${targetOk} as target_ok, ${members} as members, ${isMember} as is_member
      from team_cases c where c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)}`),
    db.run(sql`delete from notifications where user_id = ${target} and type = 'shared_invited' and read_at is null and json_extract(data, '$.teamCaseId') = ${id}
      and exists (select 1 from team_cases c where ${allowed})`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select ${proof}, ${target}, 'shared_invited', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_cases c join users a on a.id = ${me} where ${allowed}`),
    db.run(sql`insert into team_members (team_case_id, user_id, role, stage_grant, invite_id, joined_at, removed_at)
      select c.id, ${target}, ${role}, ${grant}, null, ${now}, null from team_cases c where c.id = ${id} and ${joined}
      on conflict (team_case_id, user_id) do update set role = excluded.role, stage_grant = excluded.stage_grant, invite_id = null,
        joined_at = excluded.joined_at, removed_at = null where team_members.removed_at is not null`),
    ...(boxes.length === 0 ? [] : [db.run(storeBoxesSql(id, me, boxes, now, joined))]),
    // round 7: the colleague suggestion this approves (an OPEN one of THIS case) is marked approved in the same batch
    ...(body.suggestionId === undefined
      ? []
      : [db.run(sql`update team_suggestions set status = 'approved', decided_at = ${now} where id = ${body.suggestionId} and team_case_id = ${id} and status = 'open' and ${joined}`)]),
    db.run(sql`update team_cases set active_at = ${now}, changed_at = ${now} where id = ${id} and ${joined}`),
    db.all(sql`select ${MEMBER_COLUMNS}, exists (select 1 from team_key_boxes kb where kb.team_case_id = tm.team_case_id and kb.user_id = tm.user_id) as key_ready
      from team_members tm join users u on u.id = tm.user_id
      where tm.team_case_id = ${id} and tm.user_id = ${target} and tm.removed_at is null and ${joined}`),
    noticePushStmt(db, { now, actor: me, recipient: target, caseId: id, types: ['shared_invited'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  const row = rowsOfBatchEntry(raw[raw.length - 2])[0];
  if (row) return { member: { ...toMemberDto(row), keyReady: num(row.key_ready) === 1 }, push: pushRowsOf(raw[raw.length - 1]) };
  if (!num(found.user_ok)) throw inactive();
  if (!num(found.target_ok)) throw new ApiError(422, TEAM_ERROR.memberNotDentist, 'This colleague cannot be added to a shared case.');
  if (num(found.is_member)) throw new ApiError(409, TEAM_ERROR.memberExists, 'This colleague is already in this shared case.');
  if (num(found.members) >= TEAM_MEMBERS_MAX) throw new ApiError(409, TEAM_ERROR.full, 'This shared case already has the most colleagues allowed.');
  throw gone();
}

/**
 * Store boxes (the lead, or an active member who holds the key). ONE batch: a select of my role, then ONE insert that writes only the boxes the rules allow
 * (see `storeBoxesSql`) and, for a member, only when EVERY box is for one of their own devices (a single box for somebody else writes nothing at all and the call
 * is refused 403 `team_box_forbidden`). The lead may store a box for any active member's device and for their own. `stored` counts the rows written.
 */
export async function putTeamBoxes(db: Db, me: string, id: string, boxes: readonly TeamBoxIn[], now: number): Promise<{ stored: number }> {
  const allOwn = boxes.every((b) => b.userId === me);
  const permitted = sql`(c.lead_id = ${me} or (${allOwn ? 1 : 0} = 1 and ${activeMemberSql('c', me)}))`;
  const raw = await runBatch(db, [
    db.all(sql`select ${roleSql('c', me)} as my_role, ${activeUserSql(me)} as user_ok from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`),
    db.all(sql`${storeBoxesSql(id, me, boxes, now, permitted)} returning 1 as n`),
    // A stored box changes what the lead's roster shows (`keyReady`), so the case's `changed_at` moves and every device refreshes.
    db.run(sql`update team_cases set changed_at = ${now}
      where id = ${id} and ${accessSql('team_cases', me, now)} and ${activeUserSql(me)}
        and (lead_id = ${me} or (${allOwn ? 1 : 0} = 1 and ${activeMemberSql('team_cases', me)}))
        and exists (select 1 from team_key_boxes kb where kb.team_case_id = ${id} and kb.by_user_id = ${me} and kb.created_at = ${now})`),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  if (String(found.my_role) !== 'lead' && !allOwn) throw new ApiError(403, TEAM_ERROR.boxForbidden, 'You can only store keys for your own devices.');
  if (!num(found.user_ok)) throw inactive();
  // A box is the key locked for one device of a colleague: the colleague's own devices see it appear (the case's changed_at moved for everybody).
  for (const person of new Set([me, ...boxes.map((b) => b.userId)])) emitNudge(person, 'team');
  return { stored: rowsOfBatchEntry(raw[1]).length };
}

// ---------------------------------------------------------------- 17. the public preview

/** What a visitor with an invite link may see before signing up. ONE call; null (the caller answers 404) for unknown, revoked, expired and dead-case. */
export async function previewTeamInvite(db: Db, inviteId: string, now: number): Promise<PublicTeamInviteResponse | null> {
  const rows = await db.all(sql`select u.name as lead_name, c.teaser as teaser, i.uses as uses, i.max_uses as max_uses
    from team_invites i join team_cases c on c.id = i.team_case_id join users u on u.id = c.lead_id
    where i.id = ${inviteId} and i.revoked_at is null and i.expires_at > ${now} and ${aliveSql('c', now)}`);
  const row = rows[0] as Row | undefined;
  if (!row) return null;
  return { leadName: String(row.lead_name), teaser: textOrNull(row.teaser), used: num(row.uses) >= num(row.max_uses) };
}
