import { sql } from 'drizzle-orm';
import {
  TEAM_ENTRIES_PAGE,
  TEAM_ERROR,
  TEAM_LINK_ENTRY_KINDS,
  TEAM_LINK_ERROR,
  TEAM_LINK_HASH_RE,
  TEAM_LINK_ID_RE,
  TEAM_LINK_MAX_WRONG_PINS,
  TEAM_LINK_TOKEN_RE,
  type AppendTeamEntryBody,
  type CreateTeamLinkBody,
  type OpenTeamCaseResponse,
  type TeamLinkDto,
} from '@casecapture/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, isUniqueViolation, rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS, activeUserSql, addTeamBlob, aliveSql, appendTeamEntry, gone, leadAliveSql, openTeamCase, readTeamBlob, readTeamBody, runBatch, type TeamCaseDeps } from './teamCases.js';
import type { PushRow } from './pushNotify.js';

/**
 * LINK FOR ANOTHER APP (server half; see packages/shared/src/teamLink.ts for the whole idea). A team case has at most ONE alive link. The link works like a team member who owns every
 * stage: it reads the case and writes ticks, comments, plan edits and pictures, all of them ciphertext the server never opens. What is stored: the SHA-256 of the edit token, a keyed
 * hash (HMAC with a pepper derived from the server secret) of the PIN's proof, the count of wrong proofs, times, and the link's secrets locked for the dentist's account. Never the token,
 * the PIN, the case key or a word about the patient.
 *
 * Every request of a link carries the token and the PIN's proof in HEADERS and is checked in ONE batch (one database call): wrong proofs are counted and lock the link inside the same
 * unit that reads it, so no number of parallel guesses can get past the fifth wrong one. A correct proof writes (at most) one small update per ten minutes.
 *
 * Every refusal about a link that is not there (unknown, stopped, its case gone, the token is not its token) is the SAME 404 `team_link_gone`.
 */

const enc = new TextEncoder();
/** A request with a correct proof refreshes `last_used_at` at most this often. */
const TOUCH_EVERY_MS = 10 * 60_000;

type PepperKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
const pepperCache = new Map<string, Promise<PepperKey>>();

/** The key that hashes the PIN's proof: derived (HKDF) from the server secret, so there is no new setting and it never equals another key. */
function pepper(config: Pick<Config, 'ACCESS_TOKEN_SECRET'>): Promise<PepperKey> {
  let key = pepperCache.get(config.ACCESS_TOKEN_SECRET);
  if (!key) {
    key = (async () => {
      const material = await crypto.subtle.importKey('raw', enc.encode(config.ACCESS_TOKEN_SECRET), 'HKDF', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('casecapture/team-link/v1'), info: enc.encode('hmac:pin') }, material, 256);
      return crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    })();
    pepperCache.set(config.ACCESS_TOKEN_SECRET, key);
  }
  return key;
}

function b64url(bytes: ArrayBuffer): string {
  let binary = '';
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** What is stored of the PIN's proof. */
export async function hashPinProof(config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, proof: string): Promise<string> {
  return b64url(await crypto.subtle.sign('HMAC', await pepper(config), enc.encode(proof)));
}

/** What is stored of the edit token (and what a request's token is compared with): SHA-256, base64url. */
export async function hashToken(token: string): Promise<string> {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(token)));
}

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export const linkGone = (): ApiError => new ApiError(404, TEAM_LINK_ERROR.gone, 'This link is no longer available.');

// ---------------------------------------------------------------- the lead's side

function toLinkDto(r: Record<string, unknown>): TeamLinkDto {
  return {
    id: String(r.id),
    createdAt: num(r.created_at),
    lastUsedAt: orNull(r.last_used_at),
    lockedAt: orNull(r.locked_at),
    wrongPins: num(r.wrong_pins),
    linkBox: textOrNull(r.link_box),
  };
}

const LINK_COLUMNS = sql.raw('id, created_at, last_used_at, locked_at, wrong_pins, link_box');

/**
 * Make the case's link (the lead only). ONE guarded batch: the guard needs the case to be alive and led by the caller; the case's older links are stopped; the new row is inserted.
 * A link id that is taken is a 409 (the device makes another); a case that is not the caller's is the usual 404.
 */
export async function createTeamLink(deps: TeamCaseDeps, config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, me: string, teamCaseId: string, body: CreateTeamLinkBody, now: number): Promise<TeamLinkDto> {
  const { db } = deps;
  const pinHash = await hashPinProof(config, body.pinProof);
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`${leadAliveSql(teamCaseId, me, now)} and ${activeUserSql(me)}`),
    db.run(sql`update team_links set revoked_at = ${now} where team_case_id = ${teamCaseId} and revoked_at is null`),
    db.run(sql`insert into team_links (id, team_case_id, lead_id, token_hash, pin_hash, link_box, created_at)
      values (${body.linkId}, ${teamCaseId}, ${me}, ${body.tokenHash}, ${pinHash}, ${body.linkBox ?? null}, ${now})`),
  ];
  try {
    await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  } catch (err) {
    if (isGuardFailure(err)) throw gone();
    if (isUniqueViolation(err, 'team_links')) throw new ApiError(409, TEAM_LINK_ERROR.idTaken, 'Try again.');
    throw err;
  }
  return { id: body.linkId, createdAt: now, lastUsedAt: null, lockedAt: null, wrongPins: 0, linkBox: body.linkBox ?? null };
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

/** Who a verified link is: it acts on its case as the lead's account, within the kinds a link may write. */
export interface LinkSession {
  linkId: string;
  teamCaseId: string;
  leadId: string;
}

/**
 * Check a request's credentials. ONE batch (one database call): wrong proofs of a link whose token is right are counted and lock the link at the fifth, a right proof clears the count
 * (and refreshes `last_used_at` at most every ten minutes, and the case's own quiet-days clock at most once a day), then one select says what is true now. Never writes anything for a wrong token or an unknown link.
 *   404 `team_link_gone`: unknown, stopped, dead case, or the token is wrong.  423 `team_link_locked`: five wrong proofs.  401 `team_link_pin`: the proof is wrong (`fields[0].code` = tries left).
 */
export async function authenticateLink(db: Db, config: Pick<Config, 'ACCESS_TOKEN_SECRET'>, linkId: string, token: string | undefined, proof: string | undefined, now: number): Promise<LinkSession> {
  if (!TEAM_LINK_ID_RE.test(linkId) || !token || !TEAM_LINK_TOKEN_RE.test(token)) throw linkGone();
  // A missing or malformed proof is a wrong proof (it must count, or leaving the header out would be a free guess).
  const pinHash = proof && TEAM_LINK_HASH_RE.test(proof) ? await hashPinProof(config, proof) : '';
  const tokenHash = await hashToken(token);
  const mine = sql`id = ${linkId} and token_hash = ${tokenHash} and revoked_at is null and exists (select 1 from team_cases c where c.id = team_links.team_case_id and ${aliveSql('c', now)})`;
  const raw = await runBatch(db, [
    db.run(sql`update team_links set wrong_pins = wrong_pins + 1, locked_at = case when wrong_pins + 1 >= ${TEAM_LINK_MAX_WRONG_PINS} then ${now} else null end
      where ${mine} and locked_at is null and pin_hash <> ${pinHash}`),
    db.run(sql`update team_links set wrong_pins = 0 where ${mine} and locked_at is null and pin_hash = ${pinHash} and wrong_pins > 0`),
    db.run(sql`update team_links set last_used_at = ${now} where ${mine} and locked_at is null and pin_hash = ${pinHash} and (last_used_at is null or last_used_at < ${now - TOUCH_EVERY_MS})`),
    // A link that is really used keeps its case alive (the 180 quiet days start again, at most once a day): the link lives until the dentist stops it, not until nobody has written for half a year.
    db.run(sql`update team_cases set active_at = ${now} where active_at < ${now - DAY_MS}
      and exists (select 1 from team_links where ${mine} and team_links.team_case_id = team_cases.id and locked_at is null and pin_hash = ${pinHash})`),
    db.all(sql`select id, team_case_id, lead_id, pin_hash = ${pinHash} as pin_ok, wrong_pins, locked_at from team_links where ${mine}`),
  ]);
  const row = rowsOfBatchEntry(raw[4])[0];
  if (!row) throw linkGone();
  if (row.locked_at !== null && row.locked_at !== undefined) throw new ApiError(423, TEAM_LINK_ERROR.locked, 'This link is locked. Ask for a new one.');
  if (!num(row.pin_ok)) {
    throw new ApiError(401, TEAM_LINK_ERROR.pin, 'That PIN is not right.', [{ path: 'triesLeft', code: String(Math.max(0, TEAM_LINK_MAX_WRONG_PINS - num(row.wrong_pins))) }]);
  }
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
