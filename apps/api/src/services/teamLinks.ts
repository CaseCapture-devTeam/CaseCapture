import { sql } from 'drizzle-orm';
import {
  TEAM_ENTRIES_PAGE,
  TEAM_ERROR,
  TEAM_LINK_ENTRY_KINDS,
  TEAM_LINK_ERROR,
  TEAM_LINK_ID_RE,
  type AppendTeamEntryBody,
  type CreateTeamLinkBody,
  type OpenTeamCaseResponse,
  type TeamLinkDto,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, isUniqueViolation, rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS, activeUserSql, addTeamBlob, aliveSql, appendTeamEntry, gone, leadAliveSql, openTeamCase, readTeamBlob, readTeamBody, runBatch, type TeamCaseDeps } from './teamCases.js';
import type { PushRow } from './pushNotify.js';

/**
 * LINK FOR ANOTHER APP (server half; see packages/shared/src/teamLink.ts for the whole idea). A team case has at most ONE alive link. The link works like a team member who owns every
 * stage: it reads the case and writes ticks, comments, plan edits and pictures, all of them ciphertext the server never opens. VERSION 2: a link is served ONLY to the signed-in account that
 * made it (the request's access token), on any of that dentist's devices; to everybody else it is not there. There is no PIN and no edit token. What is stored: which case and which
 * account the link belongs to, the case key locked for the dentist's account, times. Never the key or a word about the patient.
 *
 * Every refusal about a link that is not there (unknown, stopped, its case gone, another account's) is the SAME 404 `team_link_gone`.
 */

/** A request refreshes `last_used_at` at most this often. */
const TOUCH_EVERY_MS = 10 * 60_000;

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export const linkGone = (): ApiError => new ApiError(404, TEAM_LINK_ERROR.gone, 'This link is no longer available.');

// ---------------------------------------------------------------- the lead's side

function toLinkDto(r: Record<string, unknown>): TeamLinkDto {
  return {
    id: String(r.id),
    createdAt: num(r.created_at),
    lastUsedAt: orNull(r.last_used_at),
    linkBox: textOrNull(r.link_box),
  };
}

const LINK_COLUMNS = sql.raw('id, created_at, last_used_at, link_box');

/**
 * Make the case's link (the lead only). ONE guarded batch: the guard needs the case to be alive and led by the caller; the case's older links are stopped; the new row is inserted.
 * A link id that is taken is a 409 (the device makes another); a case that is not the caller's is the usual 404.
 */
export async function createTeamLink(deps: TeamCaseDeps, me: string, teamCaseId: string, body: CreateTeamLinkBody, now: number): Promise<TeamLinkDto> {
  const { db } = deps;
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`${leadAliveSql(teamCaseId, me, now)} and ${activeUserSql(me)}`),
    db.run(sql`update team_links set revoked_at = ${now} where team_case_id = ${teamCaseId} and revoked_at is null`),
    // (`token_hash` and `pin_hash` are the unused columns of version 1: they are not null, so they hold an empty text.)
    db.run(sql`insert into team_links (id, team_case_id, lead_id, token_hash, pin_hash, link_box, created_at)
      values (${body.linkId}, ${teamCaseId}, ${me}, '', '', ${body.linkBox ?? null}, ${now})`),
  ];
  try {
    await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  } catch (err) {
    if (isGuardFailure(err)) throw gone();
    if (isUniqueViolation(err, 'team_links')) throw new ApiError(409, TEAM_LINK_ERROR.idTaken, 'Try again.');
    throw err;
  }
  return { id: body.linkId, createdAt: now, lastUsedAt: null, linkBox: body.linkBox ?? null };
}

/** The case's alive link as its lead sees it, or null (no link, or the case is not the caller's). One read. */
export async function readTeamLink(db: Db, me: string, teamCaseId: string, now: number): Promise<TeamLinkDto | null> {
  const rows = await db.all<Record<string, unknown>>(
    sql`select ${LINK_COLUMNS} from team_links where team_case_id = ${teamCaseId} and revoked_at is null and ${leadAliveSql(teamCaseId, me, now)} order by created_at desc limit 1`,
  );
  return rows[0] ? toLinkDto(rows[0]) : null;
}

/** Stop the case's link now (the lead only). Idempotent: no link, or a case that is not the caller's, changes nothing. */
export async function revokeTeamLink(db: Db, me: string, teamCaseId: string, now: number): Promise<void> {
  await db.run(sql`update team_links set revoked_at = ${now} where team_case_id = ${teamCaseId} and revoked_at is null and ${leadAliveSql(teamCaseId, me, now)}`);
}

// ---------------------------------------------------------------- a link opening the case

/** Who a verified link is: it acts on its case as the lead's account (the signed-in caller), within the kinds a link may write. */
export interface LinkSession {
  linkId: string;
  teamCaseId: string;
  leadId: string;
}

/**
 * Check a request: the link must be alive, its case alive, and the signed-in account (`me`, from the access token) must be the account that made it. ONE batch (one database call): the
 * link's `last_used_at` is refreshed at most every ten minutes, the case's own quiet-days clock at most once a day, then one select says what is true now. Nothing is written for a link
 * that is not the caller's. Every refusal is the same 404 `team_link_gone`: another account cannot tell a stopped link from one that never was.
 */
export async function authenticateLink(db: Db, me: string, linkId: string, now: number): Promise<LinkSession> {
  if (!TEAM_LINK_ID_RE.test(linkId) || !me) throw linkGone();
  const mine = sql`id = ${linkId} and lead_id = ${me} and revoked_at is null and ${activeUserSql(me)} and exists (select 1 from team_cases c where c.id = team_links.team_case_id and c.lead_id = ${me} and ${aliveSql('c', now)})`;
  const raw = await runBatch(db, [
    db.run(sql`update team_links set last_used_at = ${now} where ${mine} and (last_used_at is null or last_used_at < ${now - TOUCH_EVERY_MS})`),
    // A link that is really used keeps its case alive (the 180 quiet days start again, at most once a day): the link lives until the dentist stops it, not until nobody has written for half a year.
    db.run(sql`update team_cases set active_at = ${now} where active_at < ${now - DAY_MS}
      and exists (select 1 from team_links where ${mine} and team_links.team_case_id = team_cases.id)`),
    db.all(sql`select id, team_case_id, lead_id from team_links where ${mine}`),
  ]);
  const row = rowsOfBatchEntry(raw[2])[0];
  if (!row) throw linkGone();
  return { linkId: String(row.id), teamCaseId: String(row.team_case_id), leadId: String(row.lead_id) };
}

/**
 * The case as a link sees it: the case, the roster and one page of entries, as a contributor would. The lead-only parts (photo list, invites, suggestions, e-mail invitations) and every
 * box locked for the lead's devices are left out.
 */
export async function openViaLink(db: Db, s: LinkSession, after: number, now: number): Promise<OpenTeamCaseResponse> {
  const full = await openTeamCase(db, s.leadId, s.teamCaseId, after, now, null);
  const { box: _box, accountBox: _accountBox, ...rest } = full.case;
  void _box;
  void _accountBox;
  return { case: { ...rest, role: 'contributor' }, role: 'contributor', members: full.members, entries: full.entries.slice(0, TEAM_ENTRIES_PAGE), more: full.more };
}

export const readBodyViaLink = (deps: TeamCaseDeps, s: LinkSession, now: number, ifNoneMatch: readonly number[]) => readTeamBody(deps, s.leadId, s.teamCaseId, now, ifNoneMatch);
export const readBlobViaLink = (deps: TeamCaseDeps, s: LinkSession, blobId: string, now: number) => readTeamBlob(deps, s.leadId, s.teamCaseId, blobId, now);
export const addBlobViaLink = (deps: TeamCaseDeps, s: LinkSession, bytes: Uint8Array, now: number) => addTeamBlob(deps, s.leadId, s.teamCaseId, bytes, now);

/** One sealed entry of a link: the lead's own write path, narrowed to what a link may write (never a decision, never a tooth chart) and without @mentions. */
export async function appendViaLink(db: Db, s: LinkSession, entry: AppendTeamEntryBody, now: number): Promise<{ seq: number; duplicate: boolean; push: PushRow[] }> {
  if (!(TEAM_LINK_ENTRY_KINDS as readonly string[]).includes(entry.kind)) throw new ApiError(403, TEAM_ERROR.kindForbidden, 'A link cannot add this kind of note.');
  const { mentions: _mentions, ...plain } = entry;
  void _mentions;
  return appendTeamEntry(db, s.leadId, s.teamCaseId, plain, now, { leadKinds: TEAM_LINK_ENTRY_KINDS });
}
