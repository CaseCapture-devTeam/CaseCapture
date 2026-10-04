import { sql } from 'drizzle-orm';
import { PREF_CHANGE_AGE_MAX_MS, isPrefKey, type PrefsAnswer, type PrefsChange, type PrefEntry, type PrefKey } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { rowsOfBatchEntry, sqlValues, type BatchItem } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';

/**
 * Preferences that follow the dentist from device to device (see packages/shared/src/prefs.ts for the allow-list).
 *
 * Each key is last-write-wins: a device says "I changed this `agoMs` ago", the server turns that into its own clock (`now - ago`), so a wrong
 * clock on a phone can neither win nor lose an edit. Every call is ONE database call (one batch): the conditional upserts, then a read-back of
 * the touched keys. The server never logs a value.
 */

/** The server-internal key that holds the clinic logo's metadata. It is NOT on the client-writable allow-list. */
export const LOGO_KEY = 'logo';

export const clampAgo = (agoMs: number | undefined): number => Math.min(Math.max(agoMs ?? 0, 0), PREF_CHANGE_AGE_MAX_MS);

interface PrefRow {
  key: string;
  value: string;
  updated_at: number;
}

interface LogoMeta {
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

function parseLogoMeta(text: string | undefined): LogoMeta | null {
  if (text === undefined) return null;
  const v = parseJson(text) as Partial<LogoMeta> | undefined;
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
  for (const row of rows) {
    if (row.key === LOGO_KEY) {
      const meta = parseLogoMeta(row.value);
      if (meta) logo = { sha256: meta.sha256, size: meta.size, at: row.updated_at };
      continue;
    }
    if (!isPrefKey(row.key)) continue;
    const value = parseJson(row.value);
    if (value === undefined) continue;
    prefs[row.key] = { value: value as never, at: row.updated_at };
  }
  return { prefs: prefs as PrefsAnswer['prefs'], logo, serverTime: now };
}

/** GET: every preference of this dentist. One database call. */
export async function readPrefs(db: Db, userId: string, now: number): Promise<PrefsAnswer> {
  const rows = (await db.all(sql`select key, value, updated_at from user_prefs where user_id = ${userId}`)) as unknown as PrefRow[];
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
  const keys = [...last.keys()];
  items.push(db.all(sql`select key, value, updated_at from user_prefs where user_id = ${userId} and key in (${sqlValues(keys)})`) as unknown as BatchItem<'sqlite'>);
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const rows = rowsOfBatchEntry(raw[raw.length - 1]) as unknown as PrefRow[];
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
 * Store the logo. The bytes go to the file store under a fresh random key first, then ONE batch reads the old row, writes the new one (only when
 * newer) and reads it back. If another device's logo won, ours is deleted; otherwise the old object is deleted. Returns the winning fingerprint.
 */
export async function putLogo(db: Db, storage: FileStorage, userId: string, bytes: Uint8Array, now: number): Promise<NonNullable<PrefsAnswer['logo']>> {
  const sha256 = await sha256Hex(bytes);
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'image/png');
  const meta: LogoMeta = { storageKey, sha256, size: bytes.length };
  let raw: unknown[];
  try {
    raw = (await db.batch([
      db.all(sql`select value, updated_at from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`) as unknown as BatchItem<'sqlite'>,
      upsert(db, userId, LOGO_KEY, JSON.stringify(meta), now),
      db.all(sql`select value, updated_at from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`) as unknown as BatchItem<'sqlite'>,
    ])) as unknown as unknown[];
  } catch (err) {
    await storage.delete(storageKey).catch(() => undefined);
    throw err;
  }
  const before = rowsOfBatchEntry(raw[0])[0] as { value: string } | undefined;
  const after = rowsOfBatchEntry(raw[2])[0] as { value: string; updated_at: number } | undefined;
  const winner = parseLogoMeta(after?.value);
  const oldKey = parseLogoMeta(before?.value)?.storageKey;
  if (!winner || winner.storageKey !== storageKey) {
    // Another device's newer logo is the one that counts: ours was never referenced.
    await storage.delete(storageKey).catch(() => undefined);
    if (!winner) throw new ApiError(500, 'internal_error', 'Something went wrong.');
    return { sha256: winner.sha256, size: winner.size, at: after!.updated_at };
  }
  if (oldKey && oldKey !== storageKey) await storage.delete(oldKey).catch(() => undefined);
  return { sha256, size: bytes.length, at: after!.updated_at };
}

/** The logo bytes, or null when this dentist has none. One database call, then the file store. */
export async function readLogo(db: Db, storage: FileStorage, userId: string): Promise<Uint8Array | null> {
  const rows = (await db.all(sql`select value from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`)) as unknown as { value: string }[];
  const meta = parseLogoMeta(rows[0]?.value);
  return meta ? storage.get(meta.storageKey) : null;
}

/** Remove the logo (the row and the stored bytes). Deleting nothing is fine. */
export async function deleteLogo(db: Db, storage: FileStorage, userId: string): Promise<void> {
  const raw = (await db.batch([
    db.all(sql`select value from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`) as unknown as BatchItem<'sqlite'>,
    db.run(sql`delete from user_prefs where user_id = ${userId} and key = ${LOGO_KEY}`),
  ])) as unknown as unknown[];
  const old = parseLogoMeta((rowsOfBatchEntry(raw[0])[0] as { value: string } | undefined)?.value);
  if (old) await storage.delete(old.storageKey).catch(() => undefined);
}

// ---------------------------------------------------------------- Google Drive hint

/** "This account backs up to Google Drive" plus the Google e-mail as a hint (never a token). `null` clears both. One database call. */
export async function setDriveHint(db: Db, userId: string, email: string | null, now: number): Promise<void> {
  if (email === null) await db.run(sql`update users set drive_connected_at = null, drive_account_hint = null, updated_at = ${now} where id = ${userId}`);
  else await db.run(sql`update users set drive_connected_at = ${now}, drive_account_hint = ${email}, updated_at = ${now} where id = ${userId}`);
}
