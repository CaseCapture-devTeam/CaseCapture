import { createHash } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import {
  SHARE_DAILY_CREATE_LIMIT,
  SHARE_MAX_ACTIVE,
  SHARE_MAX_BYTES,
  SHARE_OPEN_WINDOW_HOURS,
  SHARE_TTL_SECONDS,
  SHARE_SCOPES,
  SHARE_UNOPENED_DAYS,
  shareDiesAt,
  type ShareDto,
  type ShareScopeName,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, rowsOfBatchEntry, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { shareLinks } from '../db/schema.js';
import { num } from '../db/sql.js';
import { normalCaseRef, normalKeyBox } from '../lib/caseBox.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';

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
 * Alive = not revoked AND (nobody opened it yet and it is younger than 7 days, OR it was first opened less than 24 hours ago).
 * A second person's open does not restart the clock and there is no extend. Dead rows and their bytes are purged lazily (on the owner's
 * next list/create, and when somebody knocks on a dead link); the file store's own expiry (8 days) is the backstop.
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
 * The SQL condition "this link is alive at `now`". Written so it is never NULL (each half checks first_opened_at itself), which keeps
 * `not (alive)` a reliable "dead" test.
 */
export function aliveSql(now: number): SQL {
  const unopenedSince = now - SHARE_UNOPENED_DAYS * DAY_MS;
  const openedSince = now - SHARE_OPEN_WINDOW_HOURS * HOUR_MS;
  return sql`(${shareLinks.revokedAt} is null and ((${shareLinks.firstOpenedAt} is null and ${shareLinks.createdAt} > ${unopenedSince}) or (${shareLinks.firstOpenedAt} is not null and ${shareLinks.firstOpenedAt} > ${openedSince})))`;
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
    diesAt: shareDiesAt({ createdAt, firstOpenedAt }),
    size: num(row.size),
    openCount: num(row.open_count),
    lastOpenedAt: orNull(row.last_opened_at),
    caseRef: textOrNull(row.case_ref),
    keyBox: textOrNull(row.key_box),
    scope: scopeOrNull(row.scope),
    hidePatient: flagOrNull(row.hide_patient),
  };
}

const SHARE_COLUMNS = sql.raw('id, created_at, first_opened_at, size, open_count, last_opened_at, case_ref, key_box, scope, hide_patient');

/** Delete the bytes of links that were purged. Best effort: the store's own expiry is the backstop, and a failure here must never fail a request. */
async function deleteBlobs(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await storage.delete(key);
      } catch {
        /* the 8-day expiry of the store removes it */
      }
    }),
  );
}

const keysOf = (rows: Record<string, unknown>[]): string[] => rows.map((r) => String(r.storage_key));

/** Which limit refused a create. With `replacing`, the links of that case do not count as alive: the refused batch would have stopped them first. */
async function blockedBy(db: Db, userId: string, now: number, replacing: string | null): Promise<'share_limit_active' | 'share_limit_daily' | null> {
  const notReplaced = replacing ? sql`and (case_ref is null or case_ref <> ${replacing})` : sql``;
  const [row] = await db.all<{ alive: unknown; daily: unknown }>(sql`
    select
      (select count(*) from share_links where user_id = ${userId} and ${aliveSql(now)} ${notReplaced}) as alive,
      (select count(*) from share_links where user_id = ${userId} and created_at > ${now - DAY_MS}) as daily`);
  if (num(row?.alive) >= SHARE_MAX_ACTIVE) return 'share_limit_active';
  if (num(row?.daily) >= SHARE_DAILY_CREATE_LIMIT) return 'share_limit_daily';
  return null;
}

/**
 * Store the encrypted page and its row. ONE guarded batch (one D1 call): the guards re-check "fewer than 5 alive links" and "fewer than
 * 10 created in the last 24 hours", then this dentist's old dead rows are listed and deleted, then the new row is inserted. A tripped
 * guard writes nothing and the bytes are removed again.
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
      const stopOthers = replace ? [db.run(sql`update share_links set revoked_at = ${now} where user_id = ${userId} and case_ref = ${caseRef} and ${aliveSql(now)}`)] : [];
      const probeAt = stopOthers.length + 2;
      const items: BatchItem<'sqlite'>[] = [
        ...stopOthers,
        guard(db, sql`(select count(*) from share_links where user_id = ${userId} and ${aliveSql(now)}) < ${SHARE_MAX_ACTIVE}`),
        guard(db, sql`(select count(*) from share_links where user_id = ${userId} and created_at > ${now - DAY_MS}) < ${SHARE_DAILY_CREATE_LIMIT}`),
        db.all(
          replace
            ? sql`select storage_key from share_links where (${purgeableSql(userId, now)}) or (user_id = ${userId} and case_ref = ${caseRef} and revoked_at = ${now})`
            : sql`select storage_key from share_links where ${purgeableSql(userId, now)}`,
        ),
        db.run(sql`delete from share_links where ${purgeableSql(userId, now)}`),
        db.run(
          sql`insert into share_links (id, user_id, storage_key, size, created_at, case_ref, key_box, scope, hide_patient) values (${id}, ${userId}, ${storageKey}, ${bytes.byteLength}, ${now}, ${caseRef}, ${keyBox}, ${scope}, ${hidePatient})`,
        ),
      ];
      const result = await runAtomicProbe(db, items, probeAt);
      if (result.ok) {
        keepBytes = true;
        await deleteBlobs(storage, keysOf(result.probe));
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
    if (!keepBytes) await deleteBlobs(storage, [storageKey]);
  }
}

/** The dentist's alive links, newest first. In the same single batch, their old dead links (and bytes) are purged. */
export async function listShares(deps: ShareDeps, userId: string, now: number): Promise<{ shares: ShareDto[]; active: number; max: number }> {
  const { db, storage } = deps;
  const raw = (await db.batch([
    db.all(sql`select storage_key from share_links where ${purgeableSql(userId, now)}`),
    db.run(sql`delete from share_links where ${purgeableSql(userId, now)}`),
    db.all(sql`select ${SHARE_COLUMNS} from share_links where user_id = ${userId} and ${aliveSql(now)} order by created_at desc, id limit ${LIST_LIMIT}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[0])));
  const shares = rowsOfBatchEntry(raw[2]).map((row) => toShareDto(row as unknown as ShareRow));
  return { shares, active: shares.length, max: SHARE_MAX_ACTIVE };
}

/**
 * The dentist's ALIVE links of one case, newest first, each with its locked key. ONE plain statement. `ref` is the case's sync id; one that is not a UUID, one that no link
 * of this dentist has, and one that belongs to another dentist all answer an empty list.
 */
export async function listSharesForCase(deps: ShareDeps, userId: string, ref: string, now: number): Promise<ShareDto[]> {
  const caseRef = normalCaseRef(ref);
  if (!caseRef) return [];
  const rows = await deps.db.all<Record<string, unknown>>(
    sql`select ${SHARE_COLUMNS} from share_links where user_id = ${userId} and case_ref = ${caseRef} and ${aliveSql(now)} order by created_at desc, id limit ${LIST_LIMIT}`,
  );
  return rows.map((row) => toShareDto(row as unknown as ShareRow));
}

/** Stop a link now (its owner only). False when there is no such link of theirs that was not revoked already. */
export async function revokeShare(deps: ShareDeps, userId: string, id: string, now: number): Promise<boolean> {
  const { db, storage } = deps;
  const rows = await db
    .update(shareLinks)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(shareLinks.id, id), eq(shareLinks.userId, userId), sql`${shareLinks.revokedAt} is null`))
    .returning({ storageKey: shareLinks.storageKey });
  if (rows.length === 0) return false;
  await deleteBlobs(storage, rows.map((r) => r.storageKey));
  return true;
}

/**
 * The encrypted bytes of an alive link, or null (unknown, expired and revoked are NOT told apart). With `count`, the open is recorded in
 * the same single statement that checks the link is alive: the open count goes up, the last open is stored and the FIRST open is kept
 * (it is what ends the link, so later visitors never extend it). Without `count` (a repeat visit from the same address) it only reads.
 * When no alive row matches but a row exists, the link is dead: its bytes are deleted and it is marked revoked (one more call, rare).
 */
export async function openShare(deps: ShareDeps, id: string, now: number, opts: { count: boolean }): Promise<{ bytes: Uint8Array } | null> {
  const { db, storage } = deps;
  const alive = and(eq(shareLinks.id, id), aliveSql(now))!;
  const rows = opts.count
    ? await db
        .update(shareLinks)
        .set({
          openCount: sql`${shareLinks.openCount} + 1`,
          lastOpenedAt: new Date(now),
          firstOpenedAt: sql`coalesce(${shareLinks.firstOpenedAt}, ${now})`,
        })
        .where(alive)
        .returning({ storageKey: shareLinks.storageKey })
    : await db.select({ storageKey: shareLinks.storageKey }).from(shareLinks).where(alive).limit(1);

  const row = rows[0];
  if (row) {
    const bytes = await storage.get(row.storageKey);
    return bytes ? { bytes } : null;
  }

  // Not alive. If the row is still there, finish it off: delete the bytes and mark it revoked (the owner's list and the daily limit read the row as before).
  const dead = await db
    .update(shareLinks)
    .set({ revokedAt: sql`coalesce(${shareLinks.revokedAt}, ${now})` })
    .where(eq(shareLinks.id, id))
    .returning({ storageKey: shareLinks.storageKey });
  if (dead.length > 0) await deleteBlobs(storage, dead.map((r) => r.storageKey));
  return null;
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
