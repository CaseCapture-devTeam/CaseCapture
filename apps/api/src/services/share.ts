import { createHash } from 'node:crypto';
import { and, sql, type SQL } from 'drizzle-orm';
import {
  SHARE_DAILY_CREATE_LIMIT,
  SHARE_MAX_BYTES,
  SHARE_FOLLOWERS_MAX,
  SHARE_FOLLOWS_MAX,
  SHARE_FOLLOW_ERROR,
  SHARE_IDLE_DAYS,
  SHARE_SERVER_SLACK_DAYS,
  SHARE_TTL_RENEW_MS,
  SHARE_TTL_SECONDS,
  SHARE_UPDATE_NOTICE_HOURS,
  SHARE_SCOPES,
  shareDiesAt,
  type ShareDto,
  type ShareFollowDto,
  type ShareScopeName,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, queryRows, rowsOfBatchEntry, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { shareLinks } from '../db/schema.js';
import { num } from '../db/sql.js';
import { normalCaseRef, normalKeyBox } from '../lib/caseBox.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';
import { clearPreviewSql } from './chatPreviewSql.js';
import { baseCapSql, capSql, limitsSelect, planKindSql, toLimits, type ShareLimitRow } from './shareLimits.js';
import { noticePushStmt } from './pushNotify.js';
import { emitPush } from './pushOutbox.js';

/**
 * SHARE LINKS (server half). The device builds the case's web page, encrypts it (AES-GCM, key only in the link's #fragment) and uploads
 * ONLY the ciphertext. Nothing in this file ever looks inside the bytes, and the table has no column that could hold anything about the
 * case: the owner, a random share id, a random storage key, the size, times and an open count.
 *
 * ONE CASE = ONE LINK on every device. A link also remembers WHICH case it was made for (`case_ref`: the case's anonymous sync id, a random UUID that tells nothing about the patient),
 * a LOCKED copy of its key (`key_box`: the key locked for the dentist's ACCOUNT; only a device that holds the account lock can open it, we never can) and the two choices
 * the dentist made (`scope`, `hide_patient`). So a second device asks "which links does this case have?" and shows the same link instead of making another, and "make a new
 * link" (`replace`) stops the case's other links in the same step, whichever device made them.
 *
 * Alive = not revoked AND its last open (or, if nobody ever opened it, its creation) is less than 7 days ago (a Pro link with "no expiry" has no such end; a link on a paid extra also ends with its extra). Every counted open renews it, so a case forwarded in a group
 * keeps working while people keep opening it; the owner can stop it any time. Updating the shared copy does not renew it. Dead rows and their bytes are purged lazily (on the
 * owner's next list/create, and when somebody knocks on a dead link). The file store's own expiry (9 days) is the backstop for bytes nobody purged, and a counted open
 * starts it again at most once a day (`renewed_at`), so an ALIVE link's bytes never expire under it: the last renewal is at most a day before the last open, and the expiry
 * is 9 days after the renewal, so the bytes outlive the link by at least a day.
 */

export interface ShareDeps {
  db: Db;
  storage: FileStorage;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** At most this many links are shown in one list (the active limit is far lower; this only bounds the answer). */
const LIST_LIMIT = 50;

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * A share id: 12 random bytes written as base64url = exactly 16 characters, no padding. Done by hand with only web-standard parts
 * (`crypto.getRandomValues`), so it behaves the same on Node and on Workers without depending on how Buffer is provided there.
 */
export function newShareId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let id = '';
  for (let i = 0; i < 12; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    id += BASE64URL_ALPHABET[(n >> 18) & 63]! + BASE64URL_ALPHABET[(n >> 12) & 63]! + BASE64URL_ALPHABET[(n >> 6) & 63]! + BASE64URL_ALPHABET[n & 63]!;
  }
  return id;
}

/**
 * The SQL condition "this link is alive at `now`": not stopped, and last opened (created, when never opened) less than 7 days (plus a day of room, see SHARE_SERVER_SLACK_DAYS) ago. Never NULL (`created_at` is
 * required), which keeps `not (alive)` a reliable "dead" test.
 */
export function aliveSql(now: number): SQL {
  const since = now - (SHARE_IDLE_DAYS + SHARE_SERVER_SLACK_DAYS) * DAY_MS;
  // A Pro link with "no expiry" ignores the idle rule. A link that rides on a paid extra ("One more link") lives only while one of its extras has not ended.
  return sql`(${shareLinks.revokedAt} is null and (${shareLinks.noExpiry} = 1 or coalesce(${shareLinks.lastOpenedAt}, ${shareLinks.createdAt}) > ${since})
    and (not exists (select 1 from share_extras sx where sx.share_id = share_links.id) or exists (select 1 from share_extras sx where sx.share_id = share_links.id and sx.ends_at > ${now})))`;
}

/**
 * Dead rows that may be deleted now. A dead row created less than 24 hours ago is KEPT (only a revoked link can be that young): it still
 * counts towards the daily creation limit, so creating and revoking links over and over cannot get round it. Its bytes are already gone.
 */
function purgeableSql(userId: string, now: number): SQL {
  return sql`${shareLinks.userId} = ${userId} and not ${aliveSql(now)} and ${shareLinks.createdAt} <= ${now - DAY_MS}`;
}

export interface ShareRow {
  id: string;
  created_at: unknown;
  first_opened_at: unknown;
  size: unknown;
  open_count: unknown;
  last_opened_at: unknown;
  case_ref?: unknown;
  key_box?: unknown;
  scope?: unknown;
  hide_patient?: unknown;
  updated_at?: unknown;
  rev?: unknown;
  followers?: unknown;
  slug?: unknown;
  handle?: unknown;
  no_expiry?: unknown;
  has_pw?: unknown;
  has_pdf?: unknown;
  extra_ends?: unknown;
}

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const scopeOrNull = (v: unknown): ShareScopeName | null => ((SHARE_SCOPES as readonly unknown[]).includes(v) ? (v as ShareScopeName) : null);
const flagOrNull = (v: unknown): boolean | null => (v === null || v === undefined ? null : Number(v) !== 0);

/** The choices a create may carry (all optional; anything that does not look right is ignored, like for patient pages). */
export interface CreateShareOptions {
  /** The case (its sync id, a UUID) the link is for. */
  caseRef?: string | null;
  /** The link key locked for the dentist's account (opaque; only its shape is checked). */
  keyBox?: string | null;
  scope?: string | null;
  hidePatient?: boolean | null;
  /** "Make a new link": the dentist's other alive links of this case are stopped in the same batch (only when the case is known). */
  replace?: boolean;
}

/** What the owner sees of one link (nothing here describes the case). */
export function toShareDto(row: ShareRow): ShareDto {
  const createdAt = num(row.created_at);
  const firstOpenedAt = orNull(row.first_opened_at);
  return {
    id: row.id,
    createdAt,
    firstOpenedAt,
    diesAt: shareDiesAt({ createdAt, lastOpenedAt: orNull(row.last_opened_at) }),
    size: num(row.size),
    openCount: num(row.open_count),
    lastOpenedAt: orNull(row.last_opened_at),
    caseRef: textOrNull(row.case_ref),
    keyBox: textOrNull(row.key_box),
    scope: scopeOrNull(row.scope),
    hidePatient: flagOrNull(row.hide_patient),
    updatedAt: orNull(row.updated_at),
    rev: row.rev === null || row.rev === undefined ? 0 : num(row.rev),
    followers: row.followers === null || row.followers === undefined ? 0 : num(row.followers),
    slug: textOrNull(row.slug),
    handle: textOrNull(row.handle),
    noExpiry: row.no_expiry !== null && row.no_expiry !== undefined && num(row.no_expiry) === 1,
    hasPassword: row.has_pw !== null && row.has_pw !== undefined && num(row.has_pw) === 1,
    extraEndsAt: orNull(row.extra_ends),
    download: row.has_pdf !== null && row.has_pdf !== undefined && num(row.has_pdf) === 1,
  };
}

export const SHARE_ROW_COLUMNS = sql.raw(
  'id, created_at, first_opened_at, size, open_count, last_opened_at, case_ref, key_box, scope, hide_patient, updated_at, rev, (select count(*) from share_follows sf where sf.share_id = share_links.id) as followers, ' +
    'slug, (select pp.handle from portfolio_pages pp where pp.user_id = share_links.user_id) as handle, no_expiry, (pw_box is not null) as has_pw, (pdf_key is not null) as has_pdf, ' +
    '(select max(sx.ends_at) from share_extras sx where sx.share_id = share_links.id) as extra_ends',
);

/** Delete the bytes of links that were purged. Best effort: the store's own expiry is the backstop, and a failure here must never fail a request. */
export async function deleteShareBlobs(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await storage.delete(key);
      } catch {
        /* the store's own expiry removes it */
      }
    }),
  );
}

/** The file-store keys of rows that carry `storage_key` and, when a link had a PDF, `pdf_key`, and, when it had a chat-preview picture, `preview_image_key`. */
const keysOf = (rows: Record<string, unknown>[]): string[] => rows.flatMap((r) => [String(r.storage_key), ...(r.pdf_key ? [String(r.pdf_key)] : []), ...(r.preview_image_key ? [String(r.preview_image_key)] : [])]);

/** Which limit refused a create. With `replacing`, the links of that case do not count as alive: the refused batch would have stopped them first. */
async function blockedBy(db: Db, userId: string, now: number, replacing: string | null): Promise<'share_limit_active' | 'share_limit_daily' | null> {
  const notReplaced = replacing ? sql`and (case_ref is null or case_ref <> ${replacing})` : sql``;
  const [row] = await db.all<{ alive: unknown; daily: unknown; cap: unknown }>(sql`
    select
      (select count(*) from share_links where user_id = ${userId} and ${aliveSql(now)} ${notReplaced}) as alive,
      (select count(*) from share_links where user_id = ${userId} and created_at > ${now - DAY_MS}) as daily,
      ${capSql(userId, now)} as cap`);
  if (num(row?.alive) >= num(row?.cap)) return 'share_limit_active';
  if (num(row?.daily) >= SHARE_DAILY_CREATE_LIMIT) return 'share_limit_daily';
  return null;
}

/** "No expiry" is a Pro thing: a link whose owner is no longer on a Pro plan goes back to the 7-days rule (run in the batches that list or create, which are the owner's own calls). */
const dropNoExpiryStmt = (db: Db, userId: string, now: number) => db.run(sql`update share_links set no_expiry = 0 where user_id = ${userId} and no_expiry = 1 and ${planKindSql(userId, now)} <> 'pro'`);

/**
 * Store the encrypted page and its row. ONE guarded batch (one D1 call): the guards re-check "fewer alive links than this dentist's plan holds (plus their paid extras)" and "fewer than
 * 10 created in the last 24 hours", then this dentist's old dead rows are listed and deleted, then the new row is inserted. When the new link uses a paid extra ("One more link") the oldest free extra
 * is bound to it in the same batch. A tripped guard writes nothing and the bytes are removed again.
 * With `replace` (and a known case) the batch starts by stopping this dentist's other alive links of that case, so the "most links at once" guard no longer counts them; their bytes go afterwards.
 */
export async function createShare(deps: ShareDeps, userId: string, bytes: Uint8Array, now: number, opts: CreateShareOptions = {}): Promise<ShareDto> {
  const { db, storage } = deps;
  if (bytes.byteLength === 0) throw new ApiError(422, 'share_empty', 'There is nothing to share.');
  if (bytes.byteLength > SHARE_MAX_BYTES) throw new ApiError(413, 'share_too_large', 'This shared page is too large.');

  const caseRef = normalCaseRef(opts.caseRef);
  const keyBox = normalKeyBox(opts.keyBox);
  const scope = scopeOrNull(opts.scope);
  const hidePatient = opts.hidePatient === true ? 1 : opts.hidePatient === false ? 0 : null;
  const replace = !!caseRef && opts.replace === true;

  const id = newShareId();
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: SHARE_TTL_SECONDS });
  let keepBytes = false;
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      // The links of this case that this create stops all get `revoked_at = now`, so the probe below can name their bytes (a stopped link younger than a day is kept as a row, for the daily limit).
      const items: BatchItem<'sqlite'>[] = [];
      if (replace) items.push(db.run(sql`update share_links set revoked_at = ${now}, slug = null where user_id = ${userId} and case_ref = ${caseRef} and ${aliveSql(now)}`));
      items.push(
        dropNoExpiryStmt(db, userId, now),
        guard(db, sql`(select count(*) from share_links where user_id = ${userId} and ${aliveSql(now)}) < ${capSql(userId, now)}`),
        guard(db, sql`(select count(*) from share_links where user_id = ${userId} and created_at > ${now - DAY_MS}) < ${SHARE_DAILY_CREATE_LIMIT}`),
      );
      const probeAt = items.length;
      items.push(
        db.all(
          replace
            ? sql`select storage_key, pdf_key, preview_image_key from share_links where (${purgeableSql(userId, now)}) or (user_id = ${userId} and case_ref = ${caseRef} and revoked_at = ${now})`
            : sql`select storage_key, pdf_key, preview_image_key from share_links where ${purgeableSql(userId, now)}`,
        ),
        // A link that was stopped (here, or earlier) holds no chat-preview record any more; its picture's key was just read above.
        db.run(sql`update share_links set ${clearPreviewSql} where user_id = ${userId} and revoked_at is not null and (preview_title is not null or preview_image_key is not null)`),
        db.run(sql`delete from share_links where ${purgeableSql(userId, now)}`),
        db.run(
          sql`insert into share_links (id, user_id, storage_key, size, created_at, case_ref, key_box, scope, hide_patient) values (${id}, ${userId}, ${storageKey}, ${bytes.byteLength}, ${now}, ${caseRef}, ${keyBox}, ${scope}, ${hidePatient})`,
        ),
        // The new link rides on a paid extra only when the plan's own places are full: the oldest free extra of this dentist is bound to it.
        db.run(sql`update share_extras set share_id = ${id}
          where id = (select id from share_extras where user_id = ${userId} and (share_id is null or share_id in (select id from share_links where revoked_at is not null)) and starts_at <= ${now} and ends_at > ${now} order by ends_at, id limit 1)
            and (select count(*) from share_links where user_id = ${userId} and id <> ${id} and ${aliveSql(now)} and not exists (select 1 from share_extras bx where bx.share_id = share_links.id)) >= ${baseCapSql(userId, now)}`),
      );
      const result = await runAtomicProbe(db, items, probeAt);
      if (result.ok) {
        keepBytes = true;
        await deleteShareBlobs(storage, keysOf(result.probe));
        return toShareDto({ id, created_at: now, first_opened_at: null, size: bytes.byteLength, open_count: 0, last_opened_at: null, case_ref: caseRef, key_box: keyBox, scope, hide_patient: hidePatient });
      }
      // A guard tripped: nothing was written. Say which limit it was; if neither holds any more (someone revoked a link at that moment), try again.
      const blocked = await blockedBy(db, userId, now, replace ? caseRef : null);
      if (blocked === 'share_limit_active') throw new ApiError(429, blocked, 'You already have the most share links allowed at the same time.');
      if (blocked === 'share_limit_daily') throw new ApiError(429, blocked, 'You have created the most share links allowed in one day.');
    }
    throw new ApiError(409, 'concurrent_update', 'The data was changed by someone else at the same moment. Please try again.');
  } finally {
    // Any failure (a limit, a database error) leaves no bytes behind.
    if (!keepBytes) await deleteShareBlobs(storage, [storageKey]);
  }
}

/** The dentist's alive links, newest first, and what they may hold. In the same single batch, their old dead links (and bytes) are purged. */
export async function listShares(deps: ShareDeps, userId: string, now: number): Promise<{ shares: ShareDto[]; active: number; max: number; baseMax: number; plan: ShareLimitRow['kind']; extras: number; pro: boolean }> {
  const { db, storage } = deps;
  const raw = (await db.batch([
    db.all(sql`select storage_key, pdf_key, preview_image_key from share_links where ${purgeableSql(userId, now)}`),
    db.run(sql`delete from share_links where ${purgeableSql(userId, now)}`),
    dropNoExpiryStmt(db, userId, now),
    db.all(sql`select ${SHARE_ROW_COLUMNS} from share_links where user_id = ${userId} and ${aliveSql(now)} order by created_at desc, id limit ${LIST_LIMIT}`),
    db.all(limitsSelect(userId, now)),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  await deleteShareBlobs(storage, keysOf(rowsOfBatchEntry(raw[0])));
  const shares = rowsOfBatchEntry(raw[3]).map((row) => toShareDto(row as unknown as ShareRow));
  const limits = toLimits(rowsOfBatchEntry(raw[4])[0]);
  return { shares, active: shares.length, max: limits.base + limits.extras, baseMax: limits.base, plan: limits.kind, extras: limits.extras, pro: limits.kind === 'pro' };
}

/**
 * The dentist's ALIVE links of one case, newest first, each with its locked key. ONE plain statement. `ref` is the case's sync id; one that is not a UUID, one that no link
 * of this dentist has, and one that belongs to another dentist all answer an empty list.
 */
export async function listSharesForCase(deps: ShareDeps, userId: string, ref: string, now: number): Promise<ShareDto[]> {
  const caseRef = normalCaseRef(ref);
  if (!caseRef) return [];
  const rows = await deps.db.all<Record<string, unknown>>(
    sql`select ${SHARE_ROW_COLUMNS} from share_links where user_id = ${userId} and case_ref = ${caseRef} and ${aliveSql(now)} order by created_at desc, id limit ${LIST_LIMIT}`,
  );
  return rows.map((row) => toShareDto(row as unknown as ShareRow));
}

/** Stop a link now (its owner only). False when there is no such link of theirs that was not revoked already. */
export async function revokeShare(deps: ShareDeps, userId: string, id: string, now: number): Promise<boolean> {
  const { db, storage } = deps;
  // ONE call: the link is stopped and its chat-preview record (words and picture) is taken away in the same step.
  const raw = (await db.batch([
    db.all(sql`update share_links set revoked_at = ${now}, slug = null where id = ${id} and user_id = ${userId} and revoked_at is null returning storage_key, pdf_key, preview_image_key`),
    db.run(sql`update share_links set ${clearPreviewSql} where id = ${id} and user_id = ${userId} and revoked_at = ${now}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const rows = rowsOfBatchEntry(raw[0]);
  if (rows.length === 0) return false;
  await deleteShareBlobs(storage, keysOf(rows));
  return true;
}

/**
 * The encrypted bytes of an alive link, or null (unknown, expired and revoked are NOT told apart). With `count`, the open is recorded in
 * the same single statement that checks the link is alive: the open count goes up, the last open is stored (it RENEWS the link: it lives 7 days from now) and the first open is kept
 * for the owner's numbers. The same statement notes when the stored bytes last got a fresh expiry: when that is more than a day ago the bytes (already in hand) are written
 * again with a new expiry, so an alive link's bytes never vanish (best effort: a failure there never fails the open, and the next day's open tries again).
 * Without `count` (a repeat visit from the same address) it only reads.
 * When no alive row matches but a row exists, the link is dead: its bytes are deleted and it is marked revoked (one more call, rare).
 */
export async function openShare(deps: ShareDeps, id: string, now: number, opts: { count: boolean }): Promise<OpenedShare | null> {
  return openWhere(deps, sql`${shareLinks.id} = ${id}`, now, opts);
}

/** The same for the readable address `/dr/<handle>/<slug>`: the dentist is found by their portfolio handle, the link by its name, inside the one statement (a handle or a name nobody has answers "gone" like any dead link). */
export async function openShareBySlug(deps: ShareDeps, handle: string, slug: string, now: number, opts: { count: boolean }): Promise<OpenedShare | null> {
  return openWhere(deps, sql`${shareLinks.userId} = (select user_id from portfolio_pages where handle = ${handle}) and ${shareLinks.slug} = ${slug}`, now, opts);
}

/**
 * The link's version for an open page that asks "is there a newer one?" (`GET /public/share/:id/meta`, `/public/share/by/:handle/:slug/meta`): the number that goes up by one on every update of
 * the shared copy, or null for a dead or unknown link. ONE plain statement, no write: a look is not an open (nothing is counted, the link is not renewed).
 */
async function peekShareRev(deps: ShareDeps, match: SQL, now: number): Promise<number | null> {
  const rows = await deps.db.select({ rev: shareLinks.rev }).from(shareLinks).where(and(match, aliveSql(now))!).limit(1);
  return rows[0] ? num(rows[0].rev) : null;
}

export const peekShareRevById = (deps: ShareDeps, id: string, now: number): Promise<number | null> => peekShareRev(deps, sql`${shareLinks.id} = ${id}`, now);
export const peekShareRevBySlug = (deps: ShareDeps, handle: string, slug: string, now: number): Promise<number | null> =>
  peekShareRev(deps, sql`${shareLinks.userId} = (select user_id from portfolio_pages where handle = ${handle}) and ${shareLinks.slug} = ${slug}`, now);

/** What an open hands out: the page's bytes, the link's id (the address may have named it differently), what the page needs to know before it opens (a password-locked key, a PDF to download). */
export interface OpenedShare {
  bytes: Uint8Array;
  /** The link's update counter (the same number the `.../meta` routes answer). */
  rev: number;
  id: string;
  pwBox: string | null;
  hasPdf: boolean;
}

async function openWhere(deps: ShareDeps, match: SQL, now: number, opts: { count: boolean }): Promise<OpenedShare | null> {
  const { db, storage } = deps;
  const alive = and(match, aliveSql(now))!;
  const rows = opts.count
    ? await db
        .update(shareLinks)
        .set({
          openCount: sql`${shareLinks.openCount} + 1`,
          lastOpenedAt: new Date(now),
          firstOpenedAt: sql`coalesce(${shareLinks.firstOpenedAt}, ${now})`,
          renewedAt: sql`case when coalesce(${shareLinks.renewedAt}, ${shareLinks.createdAt}) <= ${now - SHARE_TTL_RENEW_MS} then ${now} else ${shareLinks.renewedAt} end`,
        })
        .where(alive)
        .returning({ id: shareLinks.id, storageKey: shareLinks.storageKey, renewedAt: shareLinks.renewedAt, pwBox: shareLinks.pwBox, pdfKey: shareLinks.pdfKey, noExpiry: shareLinks.noExpiry, rev: shareLinks.rev })
    : (await db.select({ id: shareLinks.id, storageKey: shareLinks.storageKey, pwBox: shareLinks.pwBox, pdfKey: shareLinks.pdfKey, noExpiry: shareLinks.noExpiry, rev: shareLinks.rev }).from(shareLinks).where(alive).limit(1)).map((r) => ({ ...r, renewedAt: null as Date | null }));

  const row = rows[0];
  if (row) {
    const bytes = await storage.get(row.storageKey);
    // (a "no expiry" link's bytes have no expiry to renew)
    if (bytes && row.renewedAt && row.renewedAt.getTime() === now && row.noExpiry !== 1) {
      try {
        await storage.put(row.storageKey, bytes, 'application/octet-stream', { ttlSeconds: SHARE_TTL_SECONDS });
      } catch {
        /* best effort (a plain folder refuses to overwrite and never expires anything anyway) */
      }
    }
    return bytes ? { bytes, rev: num(row.rev), id: row.id, pwBox: row.pwBox, hasPdf: !!row.pdfKey } : null;
  }

  // Not alive. If the row is still there, finish it off: delete the bytes and mark it revoked (the owner's list and the daily limit read the row as before).
  const raw = (await db.batch([
    db.all(sql`update share_links set revoked_at = coalesce(revoked_at, ${now}), slug = null where ${match} returning storage_key, pdf_key, preview_image_key`),
    // the chat-preview record of a dead link goes with it
    db.run(sql`update share_links set ${clearPreviewSql} where (${match}) and revoked_at is not null`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const dead = rowsOfBatchEntry(raw[0]);
  if (dead.length > 0) await deleteShareBlobs(storage, keysOf(dead));
  return null;
}

// ---------------------------------------------------------------- update the shared copy (the owner)

/**
 * Replace the encrypted page of the dentist's own ALIVE link: the id and the key stay, the link does not get a new life (updating is not an open). The store refuses to
 * overwrite a key (and KV needs a fresh expiry), so the new bytes go under a NEW key first. Then ONE guarded batch (one D1 call): the guard needs the link to be this dentist's and alive;
 * a probe reads the row as it was (the old bytes' key, so they can be deleted afterwards); the row points at the new key, the new size, `updated_at = now`, `rev + 1`, a fresh `renewed_at`;
 * one `share_updated` notice per follower (not the owner, not a follower who already got one for this link in the last 12 hours) and the phone-notification probe last.
 * The notice carries the sharer's NAME and the link id only: nothing of the case. A dead or foreign link writes nothing (404 `share_gone`) and the new bytes are removed again.
 */
export async function updateShare(deps: ShareDeps, userId: string, id: string, bytes: Uint8Array, now: number): Promise<ShareDto> {
  const { db, storage } = deps;
  if (bytes.byteLength === 0) throw new ApiError(422, 'share_empty', 'There is nothing to share.');
  if (bytes.byteLength > SHARE_MAX_BYTES) throw new ApiError(413, 'share_too_large', 'This shared page is too large.');
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: SHARE_TTL_SECONDS });
  let keepBytes = false;
  try {
    const mine = sql`id = ${id} and user_id = ${userId} and ${aliveSql(now)}`;
    const items: BatchItem<'sqlite'>[] = [
      guard(db, sql`exists (select 1 from share_links where ${mine})`),
      db.all(sql`select storage_key, ${SHARE_ROW_COLUMNS} from share_links where ${mine}`),
      db.run(sql`update share_links set storage_key = ${storageKey}, size = ${bytes.byteLength}, updated_at = ${now}, rev = rev + 1, renewed_at = ${now} where ${mine}`),
      db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
        select lower(hex(randomblob(16))), f.user_id, 'share_updated', json_object('shareId', ${id}, 'fromName', a.name), ${now}, ${userId}
        from share_follows f
        join users a on a.id = ${userId}
        join users fu on fu.id = f.user_id and fu.status = 'active'
        where f.share_id = ${id} and f.user_id <> ${userId}
          and not exists (select 1 from notifications n where n.actor_id = ${userId} and n.type = 'share_updated' and n.user_id = f.user_id
            and json_extract(n.data, '$.shareId') = ${id} and n.created_at > ${now - SHARE_UPDATE_NOTICE_HOURS * HOUR_MS})`),
      noticePushStmt(db, { now, actor: userId, types: ['share_updated'] }),
    ];
    const result = await runAtomicProbe(db, items, 1, { extraProbeIndex: items.length - 1 });
    if (!result.ok) throw new ApiError(404, SHARE_FOLLOW_ERROR.gone, 'Share link not found.');
    const before = result.probe[0];
    if (!before) throw new ApiError(404, SHARE_FOLLOW_ERROR.gone, 'Share link not found.');
    keepBytes = true;
    try {
      emitPush(result.extra);
    } catch {
      // The phone notice is a nicety; the update has committed.
    }
    await deleteShareBlobs(storage, [String(before.storage_key)]);
    // A "no expiry" link (Pro) must not lose its bytes to the file store's expiry while nobody opens it: the new copy is written again without one (one more call, only for those links).
    if (num(before.no_expiry) === 1) {
      try {
        const forever = newStorageKey();
        await storage.put(forever, bytes, 'application/octet-stream');
        const moved = await db.all<{ id: string }>(sql`update share_links set storage_key = ${forever} where id = ${id} and storage_key = ${storageKey} returning id`);
        if (moved.length > 0) {
          await deleteShareBlobs(storage, [storageKey]);
        } else await deleteShareBlobs(storage, [forever]);
      } catch {
        /* the copy with the usual expiry is there; the next update or open tries again */
      }
    }
    return toShareDto({ ...(before as unknown as ShareRow), size: bytes.byteLength, updated_at: now, rev: num(before.rev) + 1 });
  } finally {
    if (!keepBytes) await deleteShareBlobs(storage, [storageKey]);
  }
}

// ---------------------------------------------------------------- lock the key of a link made before links kept one

/**
 * "Every device can show every link": a link made before links kept a locked key (or on a device that had no account lock yet) has no `key_box`. The device that HOLDS the key locks it for the
 * dentist's account and sends the box here (with the case's anonymous id), once. The server cannot open the box; it only checks its shape. ONE statement, owner only, alive links only, and it
 * only FILLS an empty box (a box that is already there is never replaced, so a second device cannot overwrite the first one's). `case_ref` is filled the same way when the link had none.
 * Resolves with the link as the owner sees it, or null when there is no such alive link of theirs.
 */
export async function setShareKeyBox(deps: ShareDeps, userId: string, id: string, rawCaseRef: string | null | undefined, rawKeyBox: string | null | undefined, now: number): Promise<ShareDto | null> {
  const caseRef = normalCaseRef(rawCaseRef);
  const keyBox = normalKeyBox(rawKeyBox);
  if (!keyBox) throw new ApiError(422, 'share_box_invalid', 'That locked key does not look right.');
  const { db } = deps;
  const mine = sql`id = ${id} and user_id = ${userId} and ${aliveSql(now)}`;
  await db.run(sql`update share_links set key_box = ${keyBox}, case_ref = coalesce(case_ref, ${caseRef}) where ${mine} and key_box is null`);
  const [row] = await db.all<Record<string, unknown>>(sql`select ${SHARE_ROW_COLUMNS} from share_links where ${mine}`);
  return row ? toShareDto(row as unknown as ShareRow) : null;
}

// ---------------------------------------------------------------- follow a shared case

/** Why a follow was refused (a guard tripped, nothing was written). One read. */
async function followRefusal(db: Db, userId: string, id: string, now: number): Promise<ApiError> {
  const [row] = await queryRows<{ owner: string | null; alive: unknown; followers: unknown; mine: unknown }>(
    db,
    sql`select (select user_id from share_links where id = ${id}) as owner,
      (select count(*) from share_links where id = ${id} and ${aliveSql(now)}) as alive,
      (select count(*) from share_follows where share_id = ${id}) as followers,
      (select count(*) from share_follows where user_id = ${userId}) as mine`,
  );
  if (!row?.owner || num(row.alive) === 0) return new ApiError(404, SHARE_FOLLOW_ERROR.gone, 'This case is no longer shared.');
  if (row.owner === userId) return new ApiError(409, SHARE_FOLLOW_ERROR.own, 'This is your own shared case.');
  if (num(row.followers) >= SHARE_FOLLOWERS_MAX) return new ApiError(429, SHARE_FOLLOW_ERROR.followersFull, 'This case has the most followers allowed.');
  if (num(row.mine) >= SHARE_FOLLOWS_MAX) return new ApiError(429, SHARE_FOLLOW_ERROR.followsFull, 'You follow the most cases allowed.');
  return new ApiError(409, 'concurrent_update', 'The data was changed by someone else at the same moment. Please try again.');
}

/**
 * Follow somebody's shared case (any signed-in dentist but its owner). ONE guarded batch (one D1 call): the link must be alive and not the follower's own; a case
 * has at most 500 followers and a dentist follows at most 200 cases (a repeat follow is always fine and changes nothing); then the row is added. Returns how many follow it now.
 * The row holds no key and no text: the follower's device keeps the key.
 */
export async function followShare(deps: ShareDeps, userId: string, id: string, now: number): Promise<number> {
  const { db } = deps;
  const already = sql`exists (select 1 from share_follows where share_id = ${id} and user_id = ${userId})`;
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`exists (select 1 from share_links where id = ${id} and user_id <> ${userId} and ${aliveSql(now)})`),
    guard(db, sql`${already} or (select count(*) from share_follows where share_id = ${id}) < ${SHARE_FOLLOWERS_MAX}`),
    guard(db, sql`${already} or (select count(*) from share_follows where user_id = ${userId}) < ${SHARE_FOLLOWS_MAX}`),
    db.run(sql`insert or ignore into share_follows (share_id, user_id, created_at) values (${id}, ${userId}, ${now})`),
    db.all(sql`select count(*) as v from share_follows where share_id = ${id}`),
  ];
  const result = await runAtomicProbe(db, items, items.length - 1);
  if (!result.ok) throw await followRefusal(db, userId, id, now);
  return num(result.probe[0]?.v);
}

/** Stop following (idempotent: not following is fine). */
export async function unfollowShare(deps: ShareDeps, userId: string, id: string): Promise<void> {
  await deps.db.run(sql`delete from share_follows where share_id = ${id} and user_id = ${userId}`);
}

/**
 * The cases the dentist follows whose link row still exists, newest first, with whether each is still alive and its copy number. ONE statement. A link that was purged is
 * missing here (its follow went with it): the app reads "kept a key, not listed" as "no longer shared".
 */
export async function listFollows(deps: ShareDeps, userId: string, now: number): Promise<ShareFollowDto[]> {
  const rows = await queryRows<Record<string, unknown>>(
    deps.db,
    sql`select f.share_id as share_id, f.created_at as followed_at, case when ${aliveSql(now)} then 1 else 0 end as alive, share_links.rev as rev, share_links.updated_at as updated_at
      from share_follows f join share_links on share_links.id = f.share_id
      where f.user_id = ${userId} order by f.created_at desc, f.share_id limit ${SHARE_FOLLOWS_MAX}`,
  );
  return rows.map((r) => ({
    shareId: String(r.share_id),
    followedAt: num(r.followed_at),
    alive: num(r.alive) === 1,
    rev: num(r.rev),
    updatedAt: orNull(r.updated_at),
  }));
}

/**
 * Decides which opens are COUNTED: the first open from an address (for a link) in an hour counts, repeats do not (reloads, link checkers).
 * Memory only, per server instance: a best-effort count, never a limit on who may read. The address is kept only as a short hash.
 */
export class OpenThrottle {
  private readonly seen = new Map<string, number>();
  constructor(
    private readonly windowMs = HOUR_MS,
    private readonly maxEntries = 10_000,
  ) {}

  /** True when this open should be counted (and remembers it). */
  shouldCount(id: string, ip: string, now: number): boolean {
    const key = `${id}:${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`;
    const until = this.seen.get(key);
    if (until !== undefined && until > now) return false;
    this.seen.delete(key);
    if (this.seen.size >= this.maxEntries) this.evict(now);
    this.seen.set(key, now + this.windowMs);
    return true;
  }

  private evict(now: number): void {
    for (const [key, until] of this.seen) if (until <= now) this.seen.delete(key);
    // Still full of fresh entries: forget the oldest ones (a Map iterates in insertion order).
    for (const key of this.seen.keys()) {
      if (this.seen.size < this.maxEntries) break;
      this.seen.delete(key);
    }
  }

  get size(): number {
    return this.seen.size;
  }
}
