import { sql, type SQL } from 'drizzle-orm';
import {
  PATIENT_PAGES_MAX_DEFAULT,
  PATIENT_PAGES_MAX_MAX,
  PATIENT_PAGES_MAX_MIN,
  PATIENT_PAGE_DAYS,
  PATIENT_PAGE_MAX_BYTES,
  PATIENT_PAGE_TTL_SECONDS,
  patientPageEndsAt,
  type PatientPageDto,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, rowsOfBatchEntry, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { patientPages } from '../db/schema.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';
import { PATIENT_PAGES_MAX_KEY, parsePatientPagesMax } from './consoleSettings.js';
import { newShareId } from './share.js';

/**
 * PATIENT PAGES (server half). A patient page is a LIVING link: one stable id whose encrypted content the dentist's device replaces after each
 * visit (same address, same key). Like share links, the device encrypts (AES-GCM, key only in the link's #fragment) and uploads ONLY the
 * ciphertext; nothing in this file ever looks inside the bytes, and the table has no column that could hold anything about the patient or the
 * case: the owner, a random page id, a random storage key, the size, times and an open count.
 *
 * Alive = not stopped AND last updated less than 90 days ago. Opening a page never starts or restarts any clock. Dead rows and their bytes are
 * purged lazily (on the owner's next list/create, and when somebody knocks on a dead page); the file store's own expiry (91 days from the last
 * write) is the backstop.
 *
 * Every route costs ONE database call (one plain statement or one batch): the owner's cap is read inside the same batch that needs it.
 */

export interface PatientPageDeps {
  db: Db;
  storage: FileStorage;
}

const DAY_MS = 86_400_000;
/** The owner list is bounded by the largest cap the owner may set. */
const LIST_LIMIT = PATIENT_PAGES_MAX_MAX;

/**
 * The SQL condition "this page is alive at `now`". Never NULL (every column used is NOT NULL or tested for NULL first), which keeps
 * `not (alive)` a reliable "dead" test. The ONE definition: create, update, list, open and purge all use it.
 */
export function aliveSql(now: number): SQL {
  return sql`(${patientPages.revokedAt} is null and ${patientPages.updatedAt} > ${now - PATIENT_PAGE_DAYS * DAY_MS})`;
}

/** This dentist's dead rows (stopped, or not updated for 90 days): the ones that may be deleted now. */
function purgeableSql(userId: string, now: number): SQL {
  return sql`${patientPages.userId} = ${userId} and not ${aliveSql(now)}`;
}

/**
 * The owner's cap as a SQL value, read from its own app_settings row so a create needs no separate call. A missing, non-numeric or out-of-range
 * stored value means the default, exactly like `parsePatientPagesMax` does in code.
 */
function capSql(): SQL {
  return sql`coalesce((select case when value <> '' and value not glob '*[^0-9]*' and cast(value as integer) between ${PATIENT_PAGES_MAX_MIN} and ${PATIENT_PAGES_MAX_MAX} then cast(value as integer) end from app_settings where key = ${PATIENT_PAGES_MAX_KEY}), ${PATIENT_PAGES_MAX_DEFAULT})`;
}

interface PageRow {
  id: string;
  created_at: unknown;
  updated_at: unknown;
  size: unknown;
  open_count: unknown;
  last_opened_at: unknown;
}

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** What the owner sees of one page (nothing here describes the patient or the case). */
export function toPatientPageDto(row: PageRow): PatientPageDto {
  const updatedAt = num(row.updated_at);
  return { id: row.id, createdAt: num(row.created_at), updatedAt, endsAt: patientPageEndsAt(updatedAt), size: num(row.size), openCount: num(row.open_count), lastOpenedAt: orNull(row.last_opened_at) };
}

const PAGE_COLUMNS = sql.raw('id, created_at, updated_at, size, open_count, last_opened_at');

/** Delete bytes that are no longer needed. Best effort: the store's own expiry is the backstop, and a failure here must never fail a request. */
async function deleteBlobs(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await storage.delete(key);
      } catch {
        /* the 91-day expiry of the store removes it */
      }
    }),
  );
}

const keysOf = (rows: Record<string, unknown>[]): string[] => rows.map((r) => String(r.storage_key));

function checkSize(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) throw new ApiError(422, 'page_empty', 'There is nothing to upload.');
  if (bytes.byteLength > PATIENT_PAGE_MAX_BYTES) throw new ApiError(413, 'page_too_large', 'This page is too large.');
}

const CASE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unpaid = () => new ApiError(402, 'patient_page_unpaid', 'This patient page has not been paid for yet.');

const gone = () => new ApiError(404, 'page_gone', 'This page is no longer available.');

/**
 * Store a new page: the encrypted bytes, then ONE guarded batch (one D1 call): the guard re-checks "fewer live pages than the owner's cap"
 * (the cap is read from its own settings row inside the same batch), this dentist's dead rows are listed and deleted, and the new row is inserted ONLY IF the
 * page is PAID FOR: a 'patient_page' ledger row of this dentist for the case `chargeFor` (written by `POST /v1/charges` with `kind: 'patient_page'`, once per
 * case; free first pages and grandfathered pages included). The condition is part of the insert statement, so a modified app cannot make a page without the
 * charge and there is no moment between "checked" and "written". A tripped guard writes nothing; an unpaid create inserts nothing (402 `patient_page_unpaid`);
 * either way the new bytes are removed again. `chargeFor` is only a proof handle: it is never stored on the page, so the page still knows nothing about its case.
 */
export async function createPatientPage(deps: PatientPageDeps, userId: string, bytes: Uint8Array, now: number, chargeFor: string | null): Promise<PatientPageDto> {
  const { db, storage } = deps;
  checkSize(bytes);
  if (!chargeFor || !CASE_UUID_RE.test(chargeFor)) throw unpaid();

  const id = newShareId();
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: PATIENT_PAGE_TTL_SECONDS });
  let keepBytes = false;
  try {
    // The proof is part of the insert itself: no ledger row for this case = no row inserted (and `returning` tells us which).
    const items: BatchItem<'sqlite'>[] = [
      guard(db, sql`(select count(*) from patient_pages where user_id = ${userId} and ${aliveSql(now)}) < ${capSql()}`),
      db.all(sql`select storage_key from patient_pages where ${purgeableSql(userId, now)}`),
      db.run(sql`delete from patient_pages where ${purgeableSql(userId, now)}`),
      db.all(
        sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at)
          select ${id}, ${userId}, ${storageKey}, ${bytes.byteLength}, ${now}, ${now}
          where exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${chargeFor.toLowerCase()} and kind = 'patient_page')
          returning id`,
      ),
    ];
    let raw: unknown[];
    try {
      raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    } catch (err) {
      // The cap guard tripped: nothing was written.
      if (isGuardFailure(err)) throw new ApiError(429, 'patient_page_limit', 'You already have the most live pages allowed at the same time.');
      throw err;
    }
    // The dead pages are gone either way: their bytes go too.
    await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[1])));
    if (rowsOfBatchEntry(raw[3]).length === 0) throw unpaid();
    keepBytes = true;
    return toPatientPageDto({ id, created_at: now, updated_at: now, size: bytes.byteLength, open_count: 0, last_opened_at: null });
  } finally {
    // Any failure (the cap, a database error) leaves no bytes behind.
    if (!keepBytes) await deleteBlobs(storage, [storageKey]);
  }
}

/**
 * Replace the bytes of the dentist's own live page; the id, the link and the open count stay. The store refuses to overwrite a key (and KV needs a
 * fresh expiry), so the NEW bytes are written under a NEW key first. Then ONE batch (one D1 call): a select of the old key and the page's numbers,
 * followed by the update that points the row at the new key, the new size and `updated_at = now` (the 90 days start again) - both only for a row
 * that is this dentist's and still alive at that very moment. The select sees the row as it was before the update, so the batch tells us exactly
 * which old bytes it replaced:
 *  - no row (never theirs, stopped, expired, or stopped a moment ago): nothing was written, the new bytes are removed, 404 `page_gone`;
 *  - two updates at once: each swap replaces what the other left, each deletes the bytes it replaced, the later one wins; none are left behind.
 */
export async function updatePatientPage(deps: PatientPageDeps, userId: string, id: string, bytes: Uint8Array, now: number): Promise<PatientPageDto> {
  const { db, storage } = deps;
  checkSize(bytes);

  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: PATIENT_PAGE_TTL_SECONDS });
  let keepBytes = false;
  try {
    const mine = sql`id = ${id} and user_id = ${userId} and ${aliveSql(now)}`;
    const items: BatchItem<'sqlite'>[] = [
      db.all(sql`select storage_key, created_at, open_count, last_opened_at from patient_pages where ${mine}`),
      db.run(sql`update patient_pages set storage_key = ${storageKey}, size = ${bytes.byteLength}, updated_at = ${now} where ${mine}`),
    ];
    const result = await runAtomicProbe(db, items, 0);
    const before = result.ok ? result.probe[0] : undefined;
    if (!before) throw gone();
    keepBytes = true;
    await deleteBlobs(storage, [String(before.storage_key)]);
    return toPatientPageDto({ id, created_at: before.created_at, updated_at: now, size: bytes.byteLength, open_count: before.open_count, last_opened_at: before.last_opened_at });
  } finally {
    if (!keepBytes) await deleteBlobs(storage, [storageKey]);
  }
}

/** The stored cap as it comes back from a raw select (JSON text, e.g. `50`), validated like the settings reader does. */
function capFromRow(raw: unknown): number {
  if (typeof raw !== 'string') return parsePatientPagesMax(raw);
  try {
    return parsePatientPagesMax(JSON.parse(raw));
  } catch {
    return PATIENT_PAGES_MAX_DEFAULT;
  }
}

/**
 * The dentist's live pages (most recently updated first) and the cap. ONE batch (one D1 call): their old dead pages are purged (rows and,
 * afterwards, bytes), the live ones are read, and the owner's cap is read from its own settings row.
 */
export async function listPatientPages(deps: PatientPageDeps, userId: string, now: number): Promise<{ items: PatientPageDto[]; max: number }> {
  const { db, storage } = deps;
  const raw = (await db.batch([
    db.all(sql`select storage_key from patient_pages where ${purgeableSql(userId, now)}`),
    db.run(sql`delete from patient_pages where ${purgeableSql(userId, now)}`),
    db.all(sql`select ${PAGE_COLUMNS} from patient_pages where user_id = ${userId} and ${aliveSql(now)} order by updated_at desc, id limit ${LIST_LIMIT}`),
    db.all(sql`select value from app_settings where key = ${PATIENT_PAGES_MAX_KEY}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[0])));
  const items = rowsOfBatchEntry(raw[2]).map((row) => toPatientPageDto(row as unknown as PageRow));
  return { items, max: capFromRow(rowsOfBatchEntry(raw[3])[0]?.value) };
}

/**
 * Stop a page now (its owner only): it is marked stopped and its bytes are deleted. ONE call. Idempotent: stopping a page that is already
 * stopped (or already purged, or not theirs) changes nothing and is not an error, so a repeated tap or a retry after a lost answer is safe.
 */
export async function stopPatientPage(deps: PatientPageDeps, userId: string, id: string, now: number): Promise<void> {
  const { db, storage } = deps;
  const rows = await db.all<{ storage_key: string }>(sql`update patient_pages set revoked_at = ${now} where id = ${id} and user_id = ${userId} and revoked_at is null returning storage_key`);
  await deleteBlobs(storage, rows.map((r) => r.storage_key));
}

/**
 * The encrypted bytes of a live page, or null (unknown, expired and stopped are NOT told apart). ONE batch (one D1 call) whatever happens:
 *  1. with `count`, the open is recorded in the same statement that checks the page is alive (the count goes up, the last open is stored; `updated_at`
 *     is never touched, so opening starts no clock); without `count` (a repeat visit from the same address) it only reads;
 *  2. a page that is found dead but not yet marked is marked stopped (so it is finished off once); its bytes are deleted afterwards.
 */
export async function openPatientPage(deps: PatientPageDeps, id: string, now: number, opts: { count: boolean }): Promise<{ bytes: Uint8Array } | null> {
  const { db, storage } = deps;
  const alive = sql`id = ${id} and ${aliveSql(now)}`;
  const raw = (await db.batch([
    opts.count
      ? db.all(sql`update patient_pages set open_count = open_count + 1, last_opened_at = ${now} where ${alive} returning storage_key`)
      : db.all(sql`select storage_key from patient_pages where ${alive}`),
    db.all(sql`update patient_pages set revoked_at = ${now} where id = ${id} and revoked_at is null and not ${aliveSql(now)} returning storage_key`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];

  const row = rowsOfBatchEntry(raw[0])[0];
  if (row) {
    const bytes = await storage.get(String(row.storage_key));
    return bytes ? { bytes } : null;
  }
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[1])));
  return null;
}
