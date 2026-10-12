import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  TEAM_EMAIL_INVITES_LIVE_MAX,
  TEAM_EMAIL_INVITE_DAYS,
  TEAM_EMAIL_INVITES_PER_DAY,
  TEAM_ERROR,
  TEAM_MEMBERS_MAX,
  TEAM_SUGGESTIONS_OPEN_MAX,
  type TeamEmailInviteBody,
  type TeamSuggestionBody,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { rowsOfBatchEntry } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { activeColleagueSql } from './dentistDirectory.js';
import { DAY_MS, accessSql, activeMemberSql, activeUserSql, aliveSql, gone, inactive, leadAliveSql, roleSql, runBatch, teamBatch } from './teamCases.js';
import { emitNudge } from './live.js';
import { noticePushStmt, pushRowsOf, type PushRow } from './pushNotify.js';
import { shouldMail, teamEmailsOffSql, teamMailEmailKey, type TeamMailJob } from './teamMail.js';

/**
 * THE TEAM AS A NETWORK (round 7): "it is your turn" alerts, colleague suggestions, and invitations by e-mail. Same rules as services/teamCases.ts: every route is
 * ONE database call (a guarded batch: a select that reports what the batch finds, then conditional `insert ... select` / `update ... where` statements whose
 * caps are SQL conditions), every "no" about a case is the same 404 `team_case_gone`, and nothing readable about a patient or a case ever reaches a table, a
 * notice or an e-mail: ids, names of dentists, a role, a status, times, and the ciphertext stage grant a lead's device made.
 *
 * The e-mails are only DECIDED here (the guard rows are written in the batch, `shouldMail`); the routes send the returned `mails` after the batch.
 */

const HOUR_MS = 3_600_000;

const caseRow = (id: string, now: number) => sql`c.id = ${id} and ${aliveSql('c', now)}`;

// ---------------------------------------------------------------- 1. "it is your turn"

/**
 * `POST /team-cases/:id/turn`. The caller (an active member or the lead) names colleagues whose turn it is. Recipients are the lead and the active members of THIS
 * case, never the caller; every other id is dropped without a word. One `shared_turn` notice each, unless that colleague still has an UNREAD one for this case
 * from the last hour. The e-mails: a recipient who got a notice, whose `teamEmails` preference is not `false`, and who has not been e-mailed about this case today.
 * Answers how many notices were written.
 */
export async function turnTeamCase(db: Db, me: string, id: string, userIds: readonly string[], now: number): Promise<{ notified: number; mails: TeamMailJob[]; push: PushRow[] }> {
  const ids = JSON.stringify([...new Set(userIds)]);
  const from = sql`from json_each(${ids}) j
    join users u on u.id = j.value and u.status = 'active' and u.id <> ${me}
    join team_cases c on c.id = ${id}
    join users a on a.id = ${me}`;
  const eligible = sql`${accessSql('c', me, now)} and ${activeUserSql(me)}
    and (u.id = c.lead_id or exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = u.id and tm.removed_at is null))
    and not exists (select 1 from notifications n where n.user_id = u.id and n.type = 'shared_turn' and n.read_at is null
                      and n.created_at > ${now - HOUR_MS} and json_extract(n.data, '$.teamCaseId') = c.id)`;
  const raw = await runBatch(db, [
    db.all(sql`select ${roleSql('c', me)} as my_role, ${activeUserSql(me)} as user_ok from team_cases c where c.id = ${id} and ${accessSql('c', me, now)}`),
    // who could be e-mailed (their address and the sender's name never leave this function except as the job)
    db.all(sql`select u.id as id, u.email as email, a.name as from_name ${from} where ${eligible} and not ${teamEmailsOffSql(sql`u.id`)}`),
    // the guard comes BEFORE the notices: `eligible` reads the unread notices as they were
    shouldMail(db, sql`select u.id as user_key, c.id as team_case_id ${from} where ${eligible} and not ${teamEmailsOffSql(sql`u.id`)}`, now),
    db.all(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), u.id, 'shared_turn', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      ${from} where ${eligible} returning user_id`),
    noticePushStmt(db, { now, actor: me, caseId: id, types: ['shared_turn'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  if (!num(found.user_ok)) throw inactive();
  const mailKeys = new Set(rowsOfBatchEntry(raw[2]).map((r) => String(r.user_key)));
  const mails = rowsOfBatchEntry(raw[1])
    .filter((r) => mailKeys.has(String(r.id)))
    .map((r): TeamMailJob => ({ to: String(r.email), kind: 'turn', fromName: String(r.from_name), teamCaseId: id }));
  const told = rowsOfBatchEntry(raw[3]);
  for (const row of told) emitNudge(String(row.user_id), 'bell');
  return { notified: told.length, mails, push: pushRowsOf(raw[4]) };
}

// ---------------------------------------------------------------- 2. suggestions

/**
 * `POST /team-cases/:id/suggestions`. An active member who is NOT the lead suggests a dentist, by account or by e-mail. Rules (all SQL, in the batch): the target
 * account exists, is an active dentist and is not the caller (422 `team_member_invalid`); it is not already in the case, the lead included, and has no OPEN
 * suggestion yet (409 `team_suggestion_exists`); the case holds fewer than `TEAM_SUGGESTIONS_OPEN_MAX` open ones (429 `team_suggestions_full`). An e-mail is
 * stored as it came, whatever it belongs to: the lead's device resolves it, and nothing here tells the suggester whether the address has an account. The lead
 * gets a `shared_suggested` notice (the NAME of the suggester only; who is suggested is read from the case).
 */
export async function createTeamSuggestion(db: Db, me: string, id: string, body: TeamSuggestionBody, now: number): Promise<{ id: string; push: PushRow[] }> {
  const suggestionId = randomUUID();
  const targetUser = 'userId' in body ? body.userId : null;
  const targetEmail = 'email' in body ? body.email : null;
  const caller = sql`${caseRow(id, now)} and c.lead_id <> ${me} and ${activeMemberSql('c', me)}`;
  const targetOk = targetUser === null ? sql`1` : sql`exists (select 1 from users t where t.id = ${targetUser} and ${activeColleagueSql('t', me)})`;
  const inCase =
    targetUser === null
      ? sql`0`
      : sql`(${targetUser} = c.lead_id or exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${targetUser} and tm.removed_at is null))`;
  const duplicate =
    targetUser === null
      ? sql`exists (select 1 from team_suggestions s where s.team_case_id = c.id and s.status = 'open' and s.target_email = ${targetEmail})`
      : sql`exists (select 1 from team_suggestions s where s.team_case_id = c.id and s.status = 'open' and s.target_user_id = ${targetUser})`;
  const openCount = sql`(select count(*) from team_suggestions s where s.team_case_id = c.id and s.status = 'open')`;
  const raw = await teamBatch({ caseId: id, me }, db, [
    db.all(sql`select ${activeUserSql(me)} as user_ok, ${targetOk} as target_ok, ${inCase} as in_case, ${duplicate} as duplicate, ${openCount} as open_count
      from team_cases c where ${caller}`),
    db.all(sql`insert into team_suggestions (id, team_case_id, by_user_id, target_user_id, target_email, status, created_at, decided_at)
      select ${suggestionId}, c.id, ${me}, ${targetUser}, ${targetEmail}, 'open', ${now}, null from team_cases c
      where ${caller} and ${activeUserSql(me)} and ${targetOk} and not ${inCase} and not ${duplicate} and ${openCount} < ${TEAM_SUGGESTIONS_OPEN_MAX}
      returning id`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select lower(hex(randomblob(16))), c.lead_id, 'shared_suggested', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_cases c join users a on a.id = ${me}
      where c.id = ${id} and exists (select 1 from team_suggestions s where s.id = ${suggestionId})`),
    noticePushStmt(db, { now, actor: me, caseId: id, types: ['shared_suggested'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  if (rowsOfBatchEntry(raw[1]).length > 0) return { id: suggestionId, push: pushRowsOf(raw[3]) };
  if (!num(found.user_ok)) throw inactive();
  if (!num(found.target_ok)) throw new ApiError(422, TEAM_ERROR.memberNotDentist, 'This colleague cannot be added to a shared case.');
  if (num(found.in_case) || num(found.duplicate)) throw new ApiError(409, TEAM_ERROR.suggestionExists, 'This colleague was already suggested or is already in this shared case.');
  throw new ApiError(429, TEAM_ERROR.suggestionsFull, 'This shared case has the most suggestions waiting. The lead can answer some first.');
}

/** `POST /team-cases/:id/suggestions/:sid/decline` (lead only). Idempotent: an unknown, decided or already declined suggestion changes nothing. */
export async function declineTeamSuggestion(db: Db, me: string, id: string, suggestionId: string, now: number): Promise<void> {
  const raw = await runBatch(db, [
    db.all(sql`select ${leadAliveSql(id, me, now)} as ok`),
    db.run(sql`update team_suggestions set status = 'declined', decided_at = ${now}
      where id = ${suggestionId} and team_case_id = ${id} and status = 'open' and ${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.ok)) throw gone();
}

// ---------------------------------------------------------------- 3. invitations by e-mail

/**
 * `POST /team-cases/:id/email-invites` (lead only). The answer is ALWAYS `{ sent: true }` for a valid request, so nobody can learn whether an address has an
 * account; a refusal never depends on the address (the case is full, or the lead's daily / live caps). ONE guarded batch, in this order:
 *  0. a select of the facts (it only decides the error when nothing is written);
 *  1. this case's EXPIRED live invitations for the address are revoked (the unique index counts them until then);
 *  2. the `suggestionId` (an OPEN suggestion of this case) is marked approved, when every rule below holds;
 *  3. the invitation e-mail guard for an address with NO verified account (keyed on the address, once per case per day, whatever the preferences);
 *  4. a pending `team_email_invites` row for such an address (a live one for the same address is kept, no second row);
 *  5. an active dentist account with that VERIFIED address that is not in the case yet: the notice `shared_invited` (random id = the proof that this very batch let
 *     them in, like `addTeamMember`), the member row WITHOUT key boxes (the "almost ready" path of `needsBoxes` delivers the key), a consumed `team_email_invites`
 *     row (so it counts for the daily cap exactly like a pending one), the "added you" e-mail guard (their preference counts) and the case's `changed_at`.
 * An address that already belongs to the case (or is the lead's own) changes nothing. The caps: the case's members, `TEAM_EMAIL_INVITES_PER_DAY` created by this
 * lead in 24 hours (429 `team_email_invite_daily`) and `TEAM_EMAIL_INVITES_LIVE_MAX` live ones in the case (429 `team_email_invites_full`).
 */
export async function createTeamEmailInvite(db: Db, me: string, id: string, body: TeamEmailInviteBody, now: number): Promise<{ mails: TeamMailJob[]; push: PushRow[] }> {
  const email = body.email;
  const grant = body.stageGrant ?? null;
  const expiresAt = now + TEAM_EMAIL_INVITE_DAYS * DAY_MS;
  const proof = randomUUID();
  const joined = sql`exists (select 1 from notifications where id = ${proof})`;
  const target = sql`(select tu.id from users tu where tu.email = ${email} and tu.email_verified_at is not null and tu.role = 'user' and tu.status = 'active' limit 1)`;
  const members = sql`(select count(*) from team_members tm where tm.team_case_id = c.id and tm.removed_at is null)`;
  const liveWhere = sql`i.team_case_id = c.id and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${now}`;
  const live = sql`(select count(*) from team_email_invites i where ${liveWhere})`;
  const existingLive = sql`exists (select 1 from team_email_invites i where ${liveWhere} and i.email = ${email})`;
  const today = sql`(select count(*) from team_email_invites i where i.by_user_id = ${me} and i.created_at > ${now - DAY_MS})`;
  const mine = sql`c.id = ${id} and c.lead_id = ${me} and ${aliveSql('c', now)}`;
  const allowed = sql`${mine} and ${activeUserSql(me)} and ${members} < ${TEAM_MEMBERS_MAX} and ${today} < ${TEAM_EMAIL_INVITES_PER_DAY} and (${live} < ${TEAM_EMAIL_INVITES_LIVE_MAX} or ${existingLive})`;
  const unknown = sql`${allowed} and ${target} is null`;
  const known = sql`${allowed} and ${target} is not null and ${target} <> c.lead_id
    and not exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${target} and tm.removed_at is null)`;
  const sid = body.suggestionId;
  const raw = await teamBatch({ caseId: id, me }, db, [
    db.all(sql`select ${activeUserSql(me)} as user_ok, ${members} as members, ${live} as live, ${existingLive} as existing_live, ${today} as today, (select su.name from users su where su.id = ${me}) as from_name
      from team_cases c where ${mine}`),
    db.run(sql`update team_email_invites set revoked_at = ${now}
      where team_case_id = ${id} and email = ${email} and accepted_at is null and revoked_at is null and expires_at <= ${now} and ${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`),
    ...(sid === undefined
      ? []
      : [db.run(sql`update team_suggestions set status = 'approved', decided_at = ${now} where id = ${sid} and team_case_id = ${id} and status = 'open' and exists (select 1 from team_cases c where ${allowed})`)]),
    shouldMail(db, sql`select ${teamMailEmailKey(email)} as user_key, c.id as team_case_id from team_cases c where ${unknown}`, now),
    db.run(sql`insert into team_email_invites (id, team_case_id, email, role, stage_grant, by_user_id, created_at, expires_at, accepted_user_id, accepted_at, revoked_at)
      select ${randomUUID()}, c.id, ${email}, ${body.role}, ${grant}, ${me}, ${now}, ${expiresAt}, null, null, null from team_cases c where ${unknown} and not ${existingLive}`),
    db.run(sql`delete from notifications where user_id = ${target} and type = 'shared_invited' and read_at is null and json_extract(data, '$.teamCaseId') = ${id}
      and exists (select 1 from team_cases c where ${known})`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select ${proof}, ${target}, 'shared_invited', json_object('teamCaseId', c.id, 'fromName', a.name), ${now}, ${me}
      from team_cases c join users a on a.id = ${me} where ${known}`),
    db.run(sql`insert into team_members (team_case_id, user_id, role, stage_grant, invite_id, joined_at, removed_at)
      select c.id, ${target}, ${body.role}, ${grant}, null, ${now}, null from team_cases c where c.id = ${id} and ${joined}
      on conflict (team_case_id, user_id) do update set role = excluded.role, stage_grant = excluded.stage_grant, invite_id = null,
        joined_at = excluded.joined_at, removed_at = null where team_members.removed_at is not null`),
    db.run(sql`insert into team_email_invites (id, team_case_id, email, role, stage_grant, by_user_id, created_at, expires_at, accepted_user_id, accepted_at, revoked_at)
      select ${randomUUID()}, c.id, ${email}, ${body.role}, ${grant}, ${me}, ${now}, ${expiresAt}, ${target}, ${now}, null from team_cases c where c.id = ${id} and ${joined}`),
    shouldMail(db, sql`select ${target} as user_key, c.id as team_case_id from team_cases c where c.id = ${id} and ${joined} and not ${teamEmailsOffSql(target)}`, now),
    db.run(sql`update team_cases set active_at = ${now}, changed_at = ${now} where id = ${id} and ${joined}`),
    // an address that belongs to an account: the "added you" notice buzzes that dentist's phones (an address with no account has no phone)
    noticePushStmt(db, { now, actor: me, caseId: id, types: ['shared_invited'] }),
  ]);
  const found = rowsOfBatchEntry(raw[0])[0];
  if (!found) throw gone();
  if (!num(found.user_ok)) throw inactive();
  if (num(found.members) >= TEAM_MEMBERS_MAX) throw new ApiError(409, TEAM_ERROR.full, 'This shared case already has the most colleagues allowed.');
  if (num(found.today) >= TEAM_EMAIL_INVITES_PER_DAY) throw new ApiError(429, TEAM_ERROR.emailInviteDaily, 'You have sent the most invitations by e-mail allowed today. Please try again tomorrow.');
  if (num(found.live) >= TEAM_EMAIL_INVITES_LIVE_MAX && !num(found.existing_live)) throw new ApiError(429, TEAM_ERROR.emailInvitesFull, 'This shared case has the most invitations by e-mail waiting. Remove one first.');
  // The two guards return the keys that may be e-mailed: the address (an invitation) and the account (an "added you"); each is a recipient only when its row was inserted.
  const fromName = String(found.from_name);
  const mails: TeamMailJob[] = [];
  const invited = rowsOfBatchEntry(raw[sid === undefined ? 2 : 3]).length > 0;
  const added = rowsOfBatchEntry(raw[sid === undefined ? 8 : 9]).length > 0;
  if (invited) mails.push({ to: email, kind: 'invite', fromName, teamCaseId: id });
  if (added) mails.push({ to: email, kind: 'added', fromName, teamCaseId: id });
  return { mails, push: pushRowsOf(raw[raw.length - 1]) };
}

/** `DELETE /team-cases/:id/email-invites/:iid` (lead only). Idempotent. */
export async function revokeTeamEmailInvite(db: Db, me: string, id: string, inviteId: string, now: number): Promise<void> {
  const raw = await runBatch(db, [
    db.all(sql`select ${leadAliveSql(id, me, now)} as ok`),
    db.run(sql`update team_email_invites set revoked_at = ${now}
      where id = ${inviteId} and team_case_id = ${id} and accepted_at is null and revoked_at is null and ${leadAliveSql(id, me, now)} and ${activeUserSql(me)}`),
  ]);
  if (!num(rowsOfBatchEntry(raw[0])[0]?.ok)) throw gone();
}

// ---------------------------------------------------------------- 4. the weekly clean-up

/** How long an e-mail guard row is kept: the guard only ever looks at today. */
export const TEAM_MAIL_LOG_KEEP_DAYS = 7;

/** The cron: old `team_mail_log` rows go, and invitations by e-mail that ran out are revoked (the unique index would otherwise keep counting them). ONE batch, never throws. */
export async function pruneTeamNetwork(db: Db, now: number): Promise<void> {
  try {
    await runBatch(db, [
      db.run(sql`delete from team_mail_log where created_at < ${now - TEAM_MAIL_LOG_KEEP_DAYS * DAY_MS}`),
      db.run(sql`update team_email_invites set revoked_at = ${now} where accepted_at is null and revoked_at is null and expires_at <= ${now}`),
    ]);
  } catch (error) {
    console.error('[team] the e-mail clean-up failed:', error instanceof Error ? error.name : 'unknown error');
  }
}

