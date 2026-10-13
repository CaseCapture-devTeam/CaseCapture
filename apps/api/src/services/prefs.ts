import { sql } from 'drizzle-orm';
import { PREF_CHANGE_AGE_MAX_MS, isPrefKey, type PrefsAnswer, type PrefsChange, type PrefEntry, type PrefKey } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, rowsOfBatchEntry, sqlValues, type BatchItem } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';
import { emitNudge, type NudgeDetail } from './live.js';

/**
 * Preferences that follow the dentist from device to device (see packages/shared/src/prefs.ts for the allow-list).
 *
 * Each key is last-write-wins: a device says "I changed this `agoMs` ago", the server turns that into its own clock (`now - ago`), so a wrong
 * clock on a phone can neither win nor lose an edit. Every call is ONE database call (one batch): the conditional upserts, then a read-back of
 * the touched keys. The server never logs a value.
 */

/** The server-internal key that holds the clinic logo's metadata. It is NOT on the client-writable allow-list. */
export const LOGO_KEY = 'logo';
/** Same for the synced library file (templates + learned vocabulary): server-internal, written only by PUT /v1/me/library. */
export const LIBRARY_KEY = 'library';

/**
 * Server-internal too: "this account's Google Drive changed at <time>" (POST /v1/me/drive-beat). The row's TIME is the whole message; its value is a fixed
 * placeholder. It is not a preference: the synced preferences never include it and it does not move the `prefs` fingerprint of the pulse (it has its own, `drive`).
 */
export const DRIVE_BEAT_KEY = 'drive_beat';

export const clampAgo = (agoMs: number | undefined): number => Math.min(Math.max(agoMs ?? 0, 0), PREF_CHANGE_AGE_MAX_MS);

interface PrefRow {
  key: string;
  value: string;
  updated_at: number;
}

/** What a file-backed row (the logo, the library) holds: where the bytes are, and their fingerprint. */
interface FileMeta {
  storageKey: string;
  sha256: string;
  size: number;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseFileMeta(text: string | undefined): FileMeta | null {
  if (text === undefined) return null;
  const v = parseJson(text) as Partial<FileMeta> | undefined;
  if (!v || typeof v.storageKey !== 'string' || typeof v.sha256 !== 'string' || typeof v.size !== 'number') return null;
  return { storageKey: v.storageKey, sha256: v.sha256, size: v.size };
}

/** The upsert shared by every preference: a row only changes when the incoming time is newer than the stored one. */
const upsert = (db: Db, userId: string, key: string, value: string, at: number): BatchItem<'sqlite'> =>
  db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${userId}, ${key}, ${value}, ${at})
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at
    where excluded.updated_at > user_prefs.updated_at`);

function answerFrom(rows: PrefRow[], now: number): PrefsAnswer {
  const prefs: Record<string, PrefEntry> = {};
  let logo: PrefsAnswer['logo'] = null;
  let library: PrefsAnswer['library'] = null;
  for (const row of rows) {
    // The file-backed rows are server-internal: only their fingerprint is shown, never the storage key, and never as a normal preference.
    if (row.key === LOGO_KEY || row.key === LIBRARY_KEY) {
      const meta = parseFileMeta(row.value);
      if (meta && row.key === LOGO_KEY) logo = { sha256: meta.sha256, size: meta.size, at: row.updated_at };
      else if (meta) library = { sha256: meta.sha256, size: meta.size, at: row.updated_at };
      continue;
    }
    if (!isPrefKey(row.key)) continue;
    const value = parseJson(row.value);
    if (value === undefined) continue;
    prefs[row.key] = { value: value as never, at: row.updated_at };
  }
  return { prefs: prefs as PrefsAnswer['prefs'], logo, library, serverTime: now };
}

/** GET: every preference of this dentist. One database call. */
export async function readPrefs(db: Db, userId: string, now: number): Promise<PrefsAnswer> {
  const rows = (await db.all(sql`select key, value, updated_at from user_prefs where user_id = ${userId} and key <> ${DRIVE_BEAT_KEY}`)) as unknown as PrefRow[];
  return answerFrom(
    rows.map((r) => ({ ...r })),
    now,
  );
}

/**
 * PUT: apply the changes (per key, the newest edit wins) and answer with the rows that now hold for the touched keys, so a device that lost
 * adopts the winner. One database call: the upserts and the read-back are one batch.
 */
export async function writePrefs(db: Db, userId: string, changes: PrefsChange[], now: number): Promise<PrefsAnswer> {
  // The same key twice in one body: the later one counts.
  const last = new Map<PrefKey, PrefsChange>();
  for (const change of changes) last.set(change.key, change);
  const items: BatchItem<'sqlite'>[] = [];
  for (const change of last.values()) items.push(upsert(db, userId, change.key, JSON.stringify(change.value), now - clampAgo(change.agoMs)));
  // The two file-backed rows ride along, so the answer's logo / library fingerprints are the real ones (not a misleading "none").
  const keys = [...last.keys(), LOGO_KEY, LIBRARY_KEY];
  items.push(db.all(sql`select key, value, updated_at from user_prefs where user_id = ${userId} and key in (${sqlValues(keys)})`) as unknown as BatchItem<'sqlite'>);
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const rows = rowsOfBatchEntry(raw[raw.length - 1]) as unknown as PrefRow[];
  emitNudge(userId, 'prefs');
  return answerFrom(rows, now);
}

// ---------------------------------------------------------------- clinic logo

export const LOGO_MAX_BYTES = 256 * 1024;
export const LOGO_MAX_SIDE = 512;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Check the uploaded bytes: a real PNG (first bytes, not the name), at most 256 KB, at most 512 px on a side. Throws a 422. */
export function checkLogo(bytes: Uint8Array, size: (bytes: Uint8Array) => { width: number; height: number } | null): void {
  if (bytes.length === 0) throw new ApiError(422, 'validation_failed', 'The logo is empty.', [{ path: 'logo', code: 'empty' }]);
  if (bytes.length > LOGO_MAX_BYTES) throw new ApiError(422, 'validation_failed', 'The logo is too large.', [{ path: 'logo', code: 'too_large' }]);
  if (bytes.length < PNG_MAGIC.length || !PNG_MAGIC.every((b, i) => bytes[i] === b)) {
    throw new ApiError(422, 'validation_failed', 'The logo must be a PNG picture.', [{ path: 'logo', code: 'unsupported_type' }]);
  }
  const dims = size(bytes);
  if (!dims || dims.width < 1 || dims.height < 1 || dims.width > LOGO_MAX_SIDE || dims.height > LOGO_MAX_SIDE) {
    throw new ApiError(422, 'validation_failed', 'The logo is too large in pixels.', [{ path: 'logo', code: 'too_many_pixels' }]);
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Store a file-backed row (the logo, the library). The bytes go to the file store under a fresh random key first, then ONE batch reads the old row,
 * writes the new one (only when newer) and reads it back. If another device's file won, ours is deleted; otherwise the old object is deleted.
 * Returns the winning fingerprint. With `expectSha256` the batch starts with a guard "the stored file is still that one": when it is not, nothing is
 * written, our bytes are deleted and the call throws a 412 `library_changed` (the device reads the newer file, merges and tries again).
 */
async function putFileRow(
  db: Db,
  storage: FileStorage,
  userId: string,
  rowKey: string,
  bytes: Uint8Array,
  mime: string,
  now: number,
  expectSha256?: string,
): Promise<{ sha256: string; size: number; at: number }> {
  const sha256 = await sha256Hex(bytes);
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, mime);
  const meta: FileMeta = { storageKey, sha256, size: bytes.length };
  const read = () => db.all(sql`select value, updated_at from user_prefs where user_id = ${userId} and key = ${rowKey}`) as unknown as BatchItem<'sqlite'>;
  // The stored value is our own small JSON; its fingerprint is read with json_extract and compared for equality. NOT with LIKE: Cloudflare D1 refuses a LIKE
  // pattern longer than 50 bytes ("LIKE or GLOB pattern too complex") and the fingerprint alone is 64, so with LIKE every save that named the file it was
  // merged into failed on the real database (after its bytes were written and deleted again), while the local test database accepted it.
  const unchanged = (): BatchItem<'sqlite'>[] =>
    expectSha256 === undefined
      ? []
      : [guard(db, sql`exists (select 1 from user_prefs where user_id = ${userId} and key = ${rowKey} and json_extract(value, '$.sha256') = ${expectSha256})`)];
  let raw: unknown[];
  try {
    raw = (await db.batch([read(), ...unchanged(), upsert(db, userId, rowKey, JSON.stringify(meta), now), read()] as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  } catch (err) {
    await storage.delete(storageKey).catch(() => undefined);
    if (isGuardFailure(err)) throw new ApiError(412, 'library_changed', 'The saved file was changed by another device. Please read it again.');
    throw err;
  }
  const before = rowsOfBatchEntry(raw[0])[0] as { value: string } | undefined;
  const after = rowsOfBatchEntry(raw[raw.length - 1])[0] as { value: string; updated_at: number } | undefined;
  const winner = parseFileMeta(after?.value);
  const oldKey = parseFileMeta(before?.value)?.storageKey;
  if (!winner || winner.storageKey !== storageKey) {
    // Another device's newer file is the one that counts: ours was never referenced.
    await storage.delete(storageKey).catch(() => undefined);
    if (!winner) throw new ApiError(500, 'internal_error', 'Something went wrong.');
    return { sha256: winner.sha256, size: winner.size, at: after!.updated_at };
  }
  if (oldKey && oldKey !== storageKey) await storage.delete(oldKey).catch(() => undefined);
  emitNudge(userId, 'prefs');
  return { sha256, size: bytes.length, at: after!.updated_at };
}

/** The metadata of a file-backed row, or null when there is none. One database call. */
async function readFileRow(db: Db, userId: string, rowKey: string): Promise<(FileMeta & { at: number }) | null> {
  const rows = (await db.all(sql`select value, updated_at from user_prefs where user_id = ${userId} and key = ${rowKey}`)) as unknown as { value: string; updated_at: number }[];
  const meta = parseFileMeta(rows[0]?.value);
  return meta ? { ...meta, at: rows[0]!.updated_at } : null;
}

/** Store the logo (see {@link putFileRow}). */
export const putLogo = (db: Db, storage: FileStorage, userId: string, bytes: Uint8Array, now: number): Promise<NonNullable<PrefsAnswer['logo']>> =>
  putFileRow(db, storage, userId, LOGO_KEY, bytes, 'image/png', now);

/** The logo bytes, or null when this dentist has none. One database call, then the file store. */
export async function readLogo(db: Db, storage: FileStorage, userId: string): Promise<Uint8Array | null> {
  const meta = await readFileRow(db, userId, LOGO_KEY);
  return meta ? storage.get(meta.storageKey) : null;
}

/** Remove the logo (the row and the stored bytes). Deleting nothing is fine. */
export async function deleteLogo(db: Db, storage: FileStorage, userId: string): Promise<void> {
  const raw = (await db.batch([
    db.all(sql`select value from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`) as unknown as BatchItem<'sqlite'>,
    db.run(sql`delete from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`),
  ])) as unknown as unknown[];
  const old = parseFileMeta((rowsOfBatchEntry(raw[0])[0] as { value: string } | undefined)?.value);
  if (old) await storage.delete(old.storageKey).catch(() => undefined);
  emitNudge(userId, 'prefs');
}

// ---------------------------------------------------------------- synced library (templates + learned vocabulary)

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * Store the library file: the already validated and serialised JSON (see packages/shared/src/library.ts). Like the logo, but the file is JSON and
 * a device can say which stored file it merged into (`expectSha256`, the ETag it read): when another device saved in between, nothing is written
 * and the call throws a 412 so the device merges the newer file first and nobody's additions are lost.
 */
export async function putLibrary(db: Db, storage: FileStorage, userId: string, bytes: Uint8Array, now: number, expectSha256?: string): Promise<NonNullable<PrefsAnswer['library']>> {
  if (expectSha256 !== undefined && !SHA256_RE.test(expectSha256)) throw new ApiError(412, 'library_changed', 'The saved file was changed by another device. Please read it again.');
  return putFileRow(db, storage, userId, LIBRARY_KEY, bytes, 'application/json', now, expectSha256);
}

/** The library file and its fingerprint, or null when none was saved (or its bytes are gone). One database call, then the file store. */
export async function readLibrary(db: Db, storage: FileStorage, userId: string): Promise<{ bytes: Uint8Array; sha256: string } | null> {
  const meta = await readFileRow(db, userId, LIBRARY_KEY);
  const bytes = meta ? await storage.get(meta.storageKey) : null;
  return meta && bytes ? { bytes, sha256: meta.sha256 } : null;
}

// ---------------------------------------------------------------- Google Drive beat

/**
 * A device sent something to the dentist's own Google Drive: remember WHEN, on the server's clock, and nothing else (no case, no count, no name). The
 * other devices see the time move in the pulse and look at Drive soon. `detail` (the case codes, the library flag and the sending device's id, all optional) is NOT stored: it only travels with the live nudge. One database call (the read before, the write and the read-back are one batch).
 * `at` is the stored time, which is also what the pulse will say; `prev` is the time that was there before (0: none). The sender needs `prev`: when another
 * device's beat came just before its own, the pulse will only ever show it its own time, so this is its one chance to learn that the other device sent something.
 */
export async function recordDriveBeat(db: Db, userId: string, now: number, detail?: NudgeDetail): Promise<{ at: number; prev: number }> {
  const read = () => db.all(sql`select updated_at from user_prefs where user_id = ${userId} and key = ${DRIVE_BEAT_KEY}`) as unknown as BatchItem<'sqlite'>;
  const raw = (await db.batch([read(), upsert(db, userId, DRIVE_BEAT_KEY, '0', now), read()])) as unknown as unknown[];
  const before = rowsOfBatchEntry(raw[0])[0] as { updated_at: number } | undefined;
  const after = rowsOfBatchEntry(raw[2])[0] as { updated_at: number } | undefined;
  // What the notice names travels to the account's open lines and is stored nowhere (the row above holds the time and a placeholder, as ever).
  emitNudge(userId, 'drive', detail);
  return { at: after?.updated_at ?? now, prev: before?.updated_at ?? 0 };
}

// ---------------------------------------------------------------- Google Drive hint

/** "This account backs up to Google Drive" plus the Google e-mail as a hint (never a token). `null` clears both. One database call. */
export async function setDriveHint(db: Db, userId: string, email: string | null, now: number): Promise<void> {
  if (email === null) await db.run(sql`update users set drive_connected_at = null, drive_account_hint = null, updated_at = ${now} where id = ${userId}`);
  else await db.run(sql`update users set drive_connected_at = ${now}, drive_account_hint = ${email}, updated_at = ${now} where id = ${userId}`);
  emitNudge(userId, 'profile');
}
