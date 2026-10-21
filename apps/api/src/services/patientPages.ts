import { sql, type SQL } from 'drizzle-orm';
import {
  PATIENT_PAGE_EXISTS_CODE,
  PATIENT_PAGES_MAX_DEFAULT,
  PATIENT_PAGES_MAX_MAX,
  PATIENT_PAGES_MAX_MIN,
  PATIENT_PAGE_DAYS,
  PATIENT_PAGE_SERVER_SLACK_DAYS,
  PATIENT_PAGE_MAX_BYTES,
  PATIENT_PAGE_TTL_SECONDS,
  patientPageEndsAt,
  type PatientPageDto,
  type PatientPageForCaseResponse,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, isGuardFailure, rowsOfBatchEntry, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { patientPages } from '../db/schema.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';
import { PATIENT_PAGES_MAX_KEY, parsePatientPagesMax } from './consoleSettings.js';
import { normalCaseRef, normalKeyBox } from '../lib/caseBox.js';
import { newShareId } from './share.js';
import { clearPreviewSql } from './chatPreviewSql.js';

/**
 * PATIENT PAGES (server half). A patient page is a LIVING link: one stable id whose encrypted content the dentist's device replaces after each
 * visit (same address, same key). Like share links, the device encrypts (AES-GCM, key only in the link's #fragment) and uploads ONLY the
 * ciphertext; nothing in this file ever looks inside the bytes, and the table has no column that could hold anything about the patient or the
 * case: the owner, a random page id, a random storage key, the size, times and an open count.
 *
 * ONE PATIENT = ONE LINK. A page also remembers WHICH case it belongs to (`case_ref`: the case's anonymous sync id, a random UUID that tells nothing
 * about the patient) and a LOCKED copy of its key (`key_box`: the key locked for the dentist's ACCOUNT; only a device that holds the account lock can open
 * it, we never can). So a second device asks "which page does this case have?" instead of making another one, a stopped page comes back under the same
 * id, and a page past its 90 days wakes up again at the same address. A row that has a case is KEPT when it dies (only its bytes go; the storage key
 * becomes `gone:<id>`); a row without a case is deleted as before.
 *
 * Alive = not stopped AND last updated less than 90 days + a day of room ago (the dentist reads 90 CALENDAR days in their own time zone, which can be an hour more than 90 x 24 h; the page never stops before the date shown). Opening a page never starts or restarts any clock. Dead rows without a case, and the bytes
 * of every dead row, are purged lazily (on the owner's next list/create, and when somebody knocks on a dead page); the file store's own expiry (92 days
 * from the last write) is the backstop.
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
  return sql`(${patientPages.revokedAt} is null and ${patientPages.updatedAt} > ${now - (PATIENT_PAGE_DAYS + PATIENT_PAGE_SERVER_SLACK_DAYS) * DAY_MS})`;
}

/** This dentist's dead rows (stopped, or not updated for 90 days): the ones whose bytes may go now, and which are deleted when no case claims them. */
function purgeableSql(userId: string, now: number): SQL {
  return sql`${patientPages.userId} = ${userId} and not ${aliveSql(now)}`;
}

/** The storage key a row gets once its bytes are deleted (still unique per row). A row with this key has nothing left in the store. */
const GONE_PREFIX = 'gone:';
const notGoneSql = sql`storage_key not like 'gone:%'`;
/** `storage_key` as it becomes when a row that belongs to a case loses its bytes (a row without a case keeps its key: it is deleted as a whole). */
const goneKeySql = sql`case when case_ref is not null then ${GONE_PREFIX} || id else storage_key end`;

/**
 * The three statements that finish off this dentist's dead rows, in this order (one batch, one D1 call): [0] the keys of the bytes still in the store
 * (read BEFORE anything changes; the caller deletes them afterwards), [1] the rows no case claims are deleted (their phones and answers go with them by cascade), [2] [3] the phones
 * and answers of the rows a case claims are deleted (those rows stay), [4] those rows are kept and marked bytes-gone, so their bytes are never listed (or deleted) a second time.
 */
function purgeItems(db: Db, userId: string, now: number): BatchItem<'sqlite'>[] {
  const keptDead = sql`select id from patient_pages where ${purgeableSql(userId, now)} and case_ref is not null and ${notGoneSql}`;
  return [
    // (the bytes' keys, then the keys of the chat-preview pictures of the same rows, named `storage_key` too so that one list is deleted)
    db.all(sql`select storage_key from patient_pages where ${purgeableSql(userId, now)} and ${notGoneSql} union all select preview_image_key as storage_key from patient_pages where ${purgeableSql(userId, now)} and preview_image_key is not null`),
    db.run(sql`delete from patient_pages where ${purgeableSql(userId, now)} and case_ref is null`),
    db.run(sql`delete from patient_page_push where page_id in (${keptDead})`),
    db.run(sql`delete from patient_page_answers where page_id in (${keptDead})`),
    db.run(sql`delete from patient_page_visits where page_id in (${keptDead})`),
    db.run(sql`update patient_pages set storage_key = ${goneKeySql}, ${clearPreviewSql} where ${purgeableSql(userId, now)} and case_ref is not null and ${notGoneSql}`),
  ];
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
  revoked_at?: unknown;
}

const orNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** What the owner sees of one page (nothing here describes the patient or the case). `alive` is worked out at `now` from the stop mark and the last update. */
export function toPatientPageDto(row: PageRow, now: number): PatientPageDto {
  const updatedAt = num(row.updated_at);
  const alive = orNull(row.revoked_at) === null && updatedAt > now - (PATIENT_PAGE_DAYS + PATIENT_PAGE_SERVER_SLACK_DAYS) * DAY_MS;
  return { id: row.id, createdAt: num(row.created_at), updatedAt, endsAt: patientPageEndsAt(updatedAt), size: num(row.size), openCount: num(row.open_count), lastOpenedAt: orNull(row.last_opened_at), alive };
}

const PAGE_COLUMNS = sql.raw('id, created_at, updated_at, size, open_count, last_opened_at, revoked_at');

/** Delete bytes that are no longer needed. Best effort: the store's own expiry is the backstop, and a failure here must never fail a request. */
async function deleteBlobs(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(
    keys
      .filter((key) => !key.startsWith(GONE_PREFIX))
      .map(async (key) => {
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

const unpaid = () => new ApiError(402, 'patient_page_unpaid', 'This patient page has not been paid for yet.');
const gone = () => new ApiError(404, 'page_gone', 'This page is no longer available.');
const limit = () => new ApiError(429, 'patient_page_limit', 'You already have the most live pages allowed at the same time.');

export { normalCaseRef, normalKeyBox };

const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/**
 * Store a new page: the encrypted bytes, then ONE guarded batch (one D1 call). `chargeFor` is the case's anonymous sync id: it pays for the page (a 'patient_page' ledger row of this dentist for that
 * case, written by `POST /v1/charges` with `kind: 'patient_page'`, once per case; free first pages and grandfathered pages included) AND becomes the page's `case_ref`.
 *  - The case already has a page (alive or asleep): nothing is inserted, the new bytes are removed and the answer is 409 `page_exists` with that page's id and locked key, so the device uses
 *    the link the patient already has. With `replace` the old page is stopped and unlinked from the case in the same batch and the new one is inserted (the case paid once; this costs nothing).
 *  - The guard re-checks "fewer live pages than the owner's cap" (the cap is read from its own settings row inside the same batch; a case that already has a page is answered 409 first, never 429),
 *    this dentist's dead rows are finished off (see `purgeItems`), and the new row is inserted ONLY IF the page is PAID FOR: the condition is part of the insert statement, so a modified app
 *    cannot make a page without the charge and there is no moment between "checked" and "written". A tripped guard writes nothing; an unpaid create inserts nothing (402 `patient_page_unpaid`);
 *    either way the new bytes are removed again.
 * `keyBox` is the page key locked for the dentist's account; it is stored as it comes (the server cannot open it).
 */
export async function createPatientPage(
  deps: PatientPageDeps,
  userId: string,
  bytes: Uint8Array,
  now: number,
  chargeFor: string | null,
  opts: { keyBox?: string | null; replace?: boolean } = {},
): Promise<PatientPageDto> {
  const { db, storage } = deps;
  checkSize(bytes);
  const caseRef = normalCaseRef(chargeFor);
  if (!caseRef) throw unpaid();
  const keyBox = normalKeyBox(opts.keyBox);

  const id = newShareId();
  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: PATIENT_PAGE_TTL_SECONDS });
  let keepBytes = false;
  try {
    const items: BatchItem<'sqlite'>[] = [];
    // "Make a new link": the case's old page is stopped and let go of the case FIRST, so the purge below finishes it off and the cap counts it no more.
    if (opts.replace) items.push(db.run(sql`update patient_pages set case_ref = null, revoked_at = coalesce(revoked_at, ${now}) where user_id = ${userId} and case_ref = ${caseRef}`));
    items.push(
      guard(db, sql`exists (select 1 from patient_pages where user_id = ${userId} and case_ref = ${caseRef}) or (select count(*) from patient_pages where user_id = ${userId} and ${aliveSql(now)}) < ${capSql()}`),
    );
    const purgeAt = items.length;
    items.push(...purgeItems(db, userId, now));
    const insertAt = items.length;
    // The proof is part of the insert itself: no ledger row for this case = no row inserted (and `returning` tells us which); a case that has a page already inserts nothing either.
    items.push(
      db.all(
        sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, case_ref, key_box)
          select ${id}, ${userId}, ${storageKey}, ${bytes.byteLength}, ${now}, ${now}, ${caseRef}, ${keyBox}
          where exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${caseRef} and kind = 'patient_page')
            and not exists (select 1 from patient_pages where user_id = ${userId} and case_ref = ${caseRef})
          returning id`,
      ),
      db.all(sql`select id, key_box from patient_pages where user_id = ${userId} and case_ref = ${caseRef}`),
    );
    let raw: unknown[];
    try {
      raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    } catch (err) {
      // The cap guard tripped: nothing was written.
      if (isGuardFailure(err)) throw limit();
      throw err;
    }
    // The dead pages' bytes are gone either way: they go from the store too.
    await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[purgeAt])));
    if (rowsOfBatchEntry(raw[insertAt]).length === 0) {
      const there = rowsOfBatchEntry(raw[insertAt + 1])[0];
      if (there) throw new ApiError(409, PATIENT_PAGE_EXISTS_CODE, 'This case already has a patient page.', undefined, { id: String(there.id), keyBox: textOrNull(there.key_box) });
      throw unpaid();
    }
    keepBytes = true;
    return toPatientPageDto({ id, created_at: now, updated_at: now, size: bytes.byteLength, open_count: 0, last_opened_at: null }, now);
  } finally {
    // Any failure (the cap, a database error) leaves no bytes behind.
    if (!keepBytes) await deleteBlobs(storage, [storageKey]);
  }
}

/** What an update may say besides the new bytes. */
export interface UpdateOptions {
  /** The case (its sync id) this page belongs to. Set once, when the page has no case yet and no other page of this dentist holds it. */
  caseRef?: string | null;
  /** The page key locked for the account: replaces the stored box. */
  keyBox?: string | null;
  /** "This is the link my patient has": with `caseRef`, every OTHER page of this case is stopped and unlinked, and this page takes the case. */
  adopt?: boolean;
}

/**
 * Replace the bytes of the dentist's own page; the id, the link and the open count stay. The page may be asleep: a page that was stopped, or went past its 90
 * days, COMES BACK under the same id (`revoked_at` is cleared and the 90 days start again), as long as the dentist has room under the cap of live pages. The store refuses to overwrite a
 * key (and KV needs a fresh expiry), so the NEW bytes are written under a NEW key first. Then ONE batch (one D1 call): a select of the old key and the page's numbers, followed by the
 * update that points the row at the new key, the new size and `updated_at = now` - both only for a row that is this dentist's. The select sees the row as it was before the
 * update, so the batch tells us exactly which old bytes it replaced:
 *  - no row (never theirs): nothing was written, the new bytes are removed, 404 `page_gone`;
 *  - waking a dead page with the cap full: a guard trips, nothing is written (429 `patient_page_limit`);
 *  - two updates at once: each swap replaces what the other left, each deletes the bytes it replaced, the later one wins; none are left behind.
 * The case rules ride in the same batch: `caseRef` is set when the row has none and nobody else holds it; with `adopt` the other pages of the case are stopped and let go first.
 */
export async function updatePatientPage(deps: PatientPageDeps, userId: string, id: string, bytes: Uint8Array, now: number, opts: UpdateOptions = {}): Promise<PatientPageDto> {
  const { db, storage } = deps;
  checkSize(bytes);
  const caseRef = normalCaseRef(opts.caseRef);
  const keyBox = normalKeyBox(opts.keyBox);

  const storageKey = newStorageKey();
  await storage.put(storageKey, bytes, 'application/octet-stream', { ttlSeconds: PATIENT_PAGE_TTL_SECONDS });
  let keepBytes = false;
  try {
    const mine = sql`id = ${id} and user_id = ${userId}`;
    const items: BatchItem<'sqlite'>[] = [];
    // Only for a page that is really theirs: the others of the case are stopped and let go (they are dead rows without a case now: purged with their bytes at the next list or create).
    if (opts.adopt && caseRef) {
      items.push(
        db.run(sql`update patient_pages set case_ref = null, revoked_at = coalesce(revoked_at, ${now}) where user_id = ${userId} and case_ref = ${caseRef} and id <> ${id} and exists (select 1 from patient_pages where ${mine})`),
      );
    }
    // Waking a dead page needs room under the cap; a page that is alive already (or is not theirs, which is a 404 below) never trips it.
    items.push(
      guard(db, sql`not exists (select 1 from patient_pages where ${mine}) or exists (select 1 from patient_pages where ${mine} and ${aliveSql(now)}) or (select count(*) from patient_pages where user_id = ${userId} and ${aliveSql(now)}) < ${capSql()}`),
    );
    const probeAt = items.length;
    items.push(db.all(sql`select storage_key, created_at, open_count, last_opened_at from patient_pages where ${mine}`));
    const caseSet = !caseRef
      ? sql``
      : opts.adopt
        ? sql`, case_ref = ${caseRef}`
        : sql`, case_ref = case when case_ref is null and not exists (select 1 from patient_pages other where other.user_id = ${userId} and other.case_ref = ${caseRef}) then ${caseRef} else case_ref end`;
    const boxSet = keyBox ? sql`, key_box = ${keyBox}` : sql``;
    items.push(db.run(sql`update patient_pages set storage_key = ${storageKey}, size = ${bytes.byteLength}, updated_at = ${now}, revoked_at = null${caseSet}${boxSet} where ${mine}`));
    const result = await runAtomicProbe(db, items, probeAt);
    if (!result.ok) throw limit();
    const before = result.probe[0];
    if (!before) throw gone();
    keepBytes = true;
    await deleteBlobs(storage, [String(before.storage_key)]);
    return toPatientPageDto({ id, created_at: before.created_at, updated_at: now, size: bytes.byteLength, open_count: before.open_count, last_opened_at: before.last_opened_at }, now);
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
 * The dentist's live pages (most recently updated first) and the cap. ONE batch (one D1 call): their old dead pages are finished off (rows no case claims
 * are deleted, the bytes of every dead page go afterwards), the live ones are read, and the owner's cap is read from its own settings row.
 */
export async function listPatientPages(deps: PatientPageDeps, userId: string, now: number): Promise<{ items: PatientPageDto[]; max: number }> {
  const { db, storage } = deps;
  const raw = (await db.batch([
    ...purgeItems(db, userId, now),
    db.all(sql`select ${PAGE_COLUMNS} from patient_pages where user_id = ${userId} and ${aliveSql(now)} order by updated_at desc, id limit ${LIST_LIMIT}`),
    db.all(sql`select value from app_settings where key = ${PATIENT_PAGES_MAX_KEY}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[0])));
  const purged = purgeItems(db, userId, now).length;
  const items = rowsOfBatchEntry(raw[purged]).map((row) => toPatientPageDto(row as unknown as PageRow, now));
  return { items, max: capFromRow(rowsOfBatchEntry(raw[purged + 1])[0]?.value) };
}

/**
 * The page this dentist's case has (alive or asleep) and its locked key, or null when the case has none. ONE plain statement. `ref` is the case's sync id; one that is
 * not a UUID, and one that belongs to another dentist, answer null.
 */
export async function getPatientPageForCase(deps: PatientPageDeps, userId: string, ref: string, now: number): Promise<PatientPageForCaseResponse | null> {
  const caseRef = normalCaseRef(ref);
  if (!caseRef) return null;
  const rows = await deps.db.all<PageRow & { key_box: unknown }>(sql`select ${PAGE_COLUMNS}, key_box from patient_pages where user_id = ${userId} and case_ref = ${caseRef}`);
  const row = rows[0];
  if (!row) return null;
  return { page: toPatientPageDto(row, now), keyBox: textOrNull(row.key_box) };
}

/**
 * Stop a page now (its owner only): it is marked stopped and its bytes are deleted. ONE call (a batch of the read of the bytes' key, then the update). Idempotent: stopping a page that
 * is already stopped (or already purged, or not theirs) changes nothing and is not an error, so a repeated tap or a retry after a lost answer is safe. A page that belongs to a case stays as a
 * row (marked bytes-gone), so the SAME link works again when the dentist switches the page back on.
 */
export async function stopPatientPage(deps: PatientPageDeps, userId: string, id: string, now: number): Promise<void> {
  const { db, storage } = deps;
  const mine = sql`id = ${id} and user_id = ${userId} and revoked_at is null`;
  const raw = (await db.batch([
    db.all(sql`select storage_key from patient_pages where ${mine} and ${notGoneSql} union all select preview_image_key as storage_key from patient_pages where ${mine} and preview_image_key is not null`),
    // The patients' phones and answers of a stopped page go with it (the row itself may stay for a case that claims it).
    db.run(sql`delete from patient_page_push where page_id in (select id from patient_pages where ${mine})`),
    db.run(sql`delete from patient_page_answers where page_id in (select id from patient_pages where ${mine})`),
    db.run(sql`delete from patient_page_visits where page_id in (select id from patient_pages where ${mine})`),
    db.run(sql`update patient_pages set revoked_at = ${now}, storage_key = ${goneKeySql}, ${clearPreviewSql} where ${mine}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[0])));
}

/**
 * The page's version for an open page that asks "is there a newer one?" (`GET /public/patient-page/:id/meta`): the time of the last upload (it moves on every update), or null for a page that
 * is dead or unknown. ONE plain statement, no write: a look is not an open, so nothing is counted and no clock starts.
 */
export async function peekPatientPageRev(deps: PatientPageDeps, id: string, now: number): Promise<number | null> {
  const rows = await deps.db.all<{ updated_at: unknown }>(sql`select updated_at from patient_pages where id = ${id} and ${aliveSql(now)}`);
  return rows[0] ? num(rows[0].updated_at) : null;
}

/**
 * The encrypted bytes of a live page, or null (unknown, expired and stopped are NOT told apart). ONE batch (one D1 call) whatever happens:
 *  1. with `count`, the open is recorded in the same statement that checks the page is alive (the count goes up, the last open is stored; `updated_at`
 *     is never touched, so opening starts no clock); without `count` (a repeat visit from the same address) it only reads;
 *  2. a page that is found dead but not yet marked is marked stopped (so it is finished off once); its bytes are deleted afterwards.
 */
export async function openPatientPage(deps: PatientPageDeps, id: string, now: number, opts: { count: boolean }): Promise<{ bytes: Uint8Array; rev: number } | null> {
  const { db, storage } = deps;
  const alive = sql`id = ${id} and ${aliveSql(now)}`;
  const dead = sql`id = ${id} and revoked_at is null and not ${aliveSql(now)}`;
  const raw = (await db.batch([
    opts.count
      ? db.all(sql`update patient_pages set open_count = open_count + 1, last_opened_at = ${now} where ${alive} returning storage_key, updated_at`)
      : db.all(sql`select storage_key, updated_at from patient_pages where ${alive}`),
    db.all(sql`select storage_key from patient_pages where ${dead} and ${notGoneSql} union all select preview_image_key as storage_key from patient_pages where ${dead} and preview_image_key is not null`),
    db.run(sql`delete from patient_page_push where page_id in (select id from patient_pages where ${dead})`),
    db.run(sql`delete from patient_page_answers where page_id in (select id from patient_pages where ${dead})`),
    db.run(sql`delete from patient_page_visits where page_id in (select id from patient_pages where ${dead})`),
    db.run(sql`update patient_pages set revoked_at = ${now}, storage_key = ${goneKeySql}, ${clearPreviewSql} where ${dead}`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];

  const row = rowsOfBatchEntry(raw[0])[0];
  if (row) {
    const bytes = await storage.get(String(row.storage_key));
    return bytes ? { bytes, rev: num(row.updated_at) } : null;
  }
  await deleteBlobs(storage, keysOf(rowsOfBatchEntry(raw[1])));
  return null;
}
