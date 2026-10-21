import { DEFAULT_TIME_ZONE, PATIENT_ENGINE_ERROR, addCalendarDays } from '@casecapture/shared';
import { sql, type SQL } from 'drizzle-orm';
import {
  PORTFOLIO_ERROR,
  PORTFOLIO_HANDLE_CHANGE_DAYS,
  PORTFOLIO_MAX_CASES,
  PORTFOLIO_MAX_PICTURES,
  PORTFOLIO_PICTURE_MAX_BYTES,
  PORTFOLIO_UNLOCK_CASES,
  PORTFOLIO_UNLOCK_MAX,
  PORTFOLIO_UNLOCK_MIN,
  portfolioHandleProblem,
  type PortfolioCaseBody,
  type PortfolioCaseDto,
  type PortfolioCasePatch,
  type PortfolioFeedbackBody,
  type PortfolioRating,
  type PortfolioTestimonialDto,
  type PublicPortfolioTestimonial,
  type PortfolioHandleCheckResponse,
  type PortfolioHighlights,
  type PortfolioMineResponse,
  type PortfolioPageBody,
  type PortfolioPageDto,
  type PortfolioPictureDto,
  type PortfolioPictureRole,
  type PortfolioReportReason,
  type PublicPortfolioPreview,
  type PublicPortfolioResponse,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, RETRY, rowsOfBatchEntry, runAtomicProbe, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { engineUsedSql } from './patientEngine.js';
import { planKindSql } from './shareLimits.js';
import { ApiError } from '../lib/errors.js';
import { detectReceiptType, newStorageKey, type FileStorage } from './files.js';

/**
 * PUBLIC PORTFOLIO (server half). The one place where case highlights are kept READABLE on our server (a stated exception to the privacy rule): what a dentist
 * chose to show, after ticking the patient's consent for each case. The device builds every field from an allow-list; this file stores what it is given after
 * checking its shape, never anything else. Pictures are plain files in the file store (readable, no expiry): every key that stops being needed is queued in `team_trash`
 * (the file clean-up queue) IN THE SAME BATCH that deletes its rows, and deleted from the store right after (what is left is removed by the next drain).
 *
 * Every write is ONE guarded batch (see db/atomic.ts). The guards hold the rules: the feature is on, the dentist has finished enough cases (the same count the loyalty
 * levels use: the `export` rows of `quota_ledger`), the page has room (12 cases), the address is free, the address was not changed in the last 30 days.
 */

export interface PortfolioDeps {
  db: Db;
  storage: FileStorage;
}


/** When the address may be changed again: 30 CALENDAR days after the last change, at the same clock time in Egypt (a change at 00:35 on 20 Oct is possible again at 00:35 on 19 Nov, not at 23:35 on 18 Nov). */
const handleWaitEnd = (changedAt: number): number => addCalendarDays(changedAt, PORTFOLIO_HANDLE_CHANGE_DAYS, DEFAULT_TIME_ZONE);
export const PORTFOLIO_UNLOCK_KEY = 'portfolio_unlock_cases';

// ---------------------------------------------------------------- the rules as SQL

/** The unlock threshold the owner set (an own app_settings row), else the constant. */
export function unlockNeedSql(): SQL {
  return sql`coalesce((select case when value <> '' and value not glob '*[^0-9]*' and cast(value as integer) between ${PORTFOLIO_UNLOCK_MIN} and ${PORTFOLIO_UNLOCK_MAX} then cast(value as integer) end from app_settings where key = ${PORTFOLIO_UNLOCK_KEY}), ${PORTFOLIO_UNLOCK_CASES})`;
}
/** Cases this dentist has finished: the number the loyalty level counts. */
const doneSql = (userId: string): SQL => sql`(select count(*) from quota_ledger where user_id = ${userId} and kind = 'export')`;
/** The owner's `portfolio` feature switch (on unless the stored features say `false`). */
const featureOnSql: SQL = sql`not exists (select 1 from app_settings where key = 'global_features' and json_valid(value) and json_extract(value, '$.portfolio') = 0)`;
/** "Portfolios may appear on Google" (off unless the row says on). */
const indexableSql: SQL = sql`coalesce((select json_extract(value, '$.portfolioIndexable') from app_settings where key = 'global_features' and json_valid(value)), 0)`;

const nonNeg = (n: unknown): number => Math.max(0, num(n));

// ---------------------------------------------------------------- reading

interface PageRow {
  user_id: string;
  handle: string;
  name: string;
  clinic: string;
  city: string;
  specialty: string | null;
  whatsapp_on: unknown;
  whatsapp: string | null;
  published: unknown;
  open_count: unknown;
  created_at: unknown;
  updated_at: unknown;
  handle_changed_at: unknown;
  taken_down_at: unknown;
  rating_on: unknown;
  rating_avg10: unknown;
  rating_count: unknown;
}

/** The overall rating as stored (tenths and a patient count), or null while there is none. */
const ratingOf = (avg10: unknown, count: unknown): PortfolioRating | null =>
  avg10 === null || avg10 === undefined || count === null || count === undefined ? null : { average: num(avg10) / 10, count: num(count) };

const parseHighlights = (raw: unknown): PortfolioHighlights => {
  try {
    const v = JSON.parse(String(raw)) as PortfolioHighlights;
    return { plan: Array.isArray(v.plan) ? v.plan : [], done: Array.isArray(v.done) ? v.done : [] };
  } catch {
    return { plan: [], done: [] };
  }
};

function picturesByCase(rows: Record<string, unknown>[]): Map<string, PortfolioPictureDto[]> {
  const out = new Map<string, PortfolioPictureDto[]>();
  for (const r of rows) {
    const list = out.get(String(r.case_id)) ?? [];
    list.push({ key: String(r.storage_key), role: String(r.role) as PortfolioPictureRole });
    out.set(String(r.case_id), list);
  }
  return out;
}

export function toPageDto(row: PageRow, cases: PortfolioCaseDto[], now: number, testimonials: PortfolioTestimonialDto[] = []): PortfolioPageDto {
  const changedAt = row.handle_changed_at === null || row.handle_changed_at === undefined ? null : num(row.handle_changed_at);
  const until = changedAt === null ? null : handleWaitEnd(changedAt);
  return {
    handle: row.handle,
    name: row.name,
    clinic: row.clinic,
    city: row.city,
    specialty: row.specialty,
    whatsappOn: num(row.whatsapp_on) === 1,
    whatsapp: row.whatsapp,
    published: num(row.published) === 1,
    takenDown: row.taken_down_at !== null && row.taken_down_at !== undefined,
    openCount: num(row.open_count),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    handleChangeableAt: until !== null && until > now ? until : null,
    cases,
    ratingOn: num(row.rating_on) === 1,
    rating: num(row.rating_on) === 1 ? ratingOf(row.rating_avg10, row.rating_count) : null,
    testimonials,
  };
}

function toCaseDto(r: Record<string, unknown>, pics: Map<string, PortfolioPictureDto[]>): PortfolioCaseDto {
  return {
    id: String(r.id),
    caseRef: String(r.case_ref),
    position: num(r.position),
    title: String(r.title),
    specialty: String(r.specialty),
    month: String(r.month),
    highlights: parseHighlights(r.highlights),
    pictures: pics.get(String(r.id)) ?? [],
    consentAt: num(r.consent_at),
    createdAt: num(r.created_at),
  };
}

/** The dentist's own page, its cases and how far they are towards the unlock: ONE database call. */
export async function getMyPortfolio(deps: PortfolioDeps, userId: string, now: number): Promise<PortfolioMineResponse> {
  const [pageRows, caseRows, picRows, flagRows, noteRows] = await selectBatch(deps.db, [
    sql`select * from portfolio_pages where user_id = ${userId}`,
    sql`select * from portfolio_cases where user_id = ${userId} order by position, id`,
    sql`select storage_key, case_id, role from portfolio_pictures where user_id = ${userId} order by case_id, position`,
    sql`select ${doneSql(userId)} as done, ${unlockNeedSql()} as need, (${featureOnSql}) as enabled`,
    sql`select id, source_id, text, month from portfolio_testimonials where user_id = ${userId} order by position, id`,
  ]);
  const done = nonNeg(flagRows?.[0]?.done);
  const need = nonNeg(flagRows?.[0]?.need) || PORTFOLIO_UNLOCK_CASES;
  const pics = picturesByCase(picRows ?? []);
  const notes: PortfolioTestimonialDto[] = (noteRows ?? []).map((r) => ({ id: String(r.id), sourceId: String(r.source_id), text: String(r.text), month: String(r.month) }));
  const page = pageRows?.[0] ? toPageDto(pageRows[0] as unknown as PageRow, (caseRows ?? []).map((r) => toCaseDto(r, pics)), now, notes) : null;
  return { enabled: num(flagRows?.[0]?.enabled) === 1, unlock: { done, need, open: done >= need }, page };
}

/** Is this address usable by this dentist (shape, free, not held for someone else, not changed too recently)? ONE call. */
export async function checkHandle(deps: PortfolioDeps, userId: string, handle: string, now: number): Promise<PortfolioHandleCheckResponse> {
  const problem = portfolioHandleProblem(handle);
  if (problem) return { ok: false, reason: problem };
  const [taken, held, mine] = await selectBatch(deps.db, [
    sql`select user_id from portfolio_pages where handle = ${handle}`,
    sql`select user_id from portfolio_handle_holds where handle = ${handle} and until > ${now} and user_id <> ${userId}`,
    sql`select handle, handle_changed_at from portfolio_pages where user_id = ${userId}`,
  ]);
  if (taken?.[0] && String(taken[0].user_id) !== userId) return { ok: false, reason: 'taken' };
  if (held?.[0]) return { ok: false, reason: 'taken' };
  const me = mine?.[0];
  if (me && String(me.handle) !== handle && me.handle_changed_at !== null && now < handleWaitEnd(num(me.handle_changed_at))) return { ok: false, reason: 'wait' };
  return { ok: true, reason: null };
}

// ---------------------------------------------------------------- the page

/**
 * Make the page (the first time) or change it. The first time needs a `handle`; the unlock and the address are checked inside the batch. A new address
 * is allowed once in 30 days and the old one is held for its 30 days. Returns the page as it is now.
 */
export async function savePortfolioPage(deps: PortfolioDeps, userId: string, body: PortfolioPageBody, now: number): Promise<PortfolioPageDto> {
  const { db } = deps;
  await optimistic(async () => {
    const [pageRows, takenRows, holdRows] = await selectBatch(db, [
      sql`select * from portfolio_pages where user_id = ${userId}`,
      sql`select user_id from portfolio_pages where handle = ${body.handle ?? ''}`,
      sql`select user_id from portfolio_handle_holds where handle = ${body.handle ?? ''} and until > ${now} and user_id <> ${userId}`,
    ]);
    const existing = pageRows?.[0] as unknown as PageRow | undefined;
    const common = (): BatchItem<'sqlite'>[] => [guard(db, featureOnSql)];
    const whatsappOn = body.whatsappOn && body.whatsapp !== null ? 1 : 0;
    const whatsapp = whatsappOn === 1 ? body.whatsapp : null;
    const specialty = body.specialty;

    if (!existing) {
      if (!body.handle) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'handle', code: 'handle_invalid' }]);
      if (takenRows?.[0] || holdRows?.[0]) throw new ApiError(409, PORTFOLIO_ERROR.handleTaken, 'This address is taken.');
      const ok = await runAtomicProbe(
        db,
        [
          ...common(),
          guard(db, sql`${doneSql(userId)} >= ${unlockNeedSql()}`),
          guard(db, sql`not exists (select 1 from portfolio_pages where handle = ${body.handle})`),
          guard(db, sql`not exists (select 1 from portfolio_handle_holds where handle = ${body.handle} and until > ${now} and user_id <> ${userId})`),
          db.run(sql`delete from portfolio_handle_holds where user_id = ${userId} and handle = ${body.handle}`),
          db.run(sql`insert into portfolio_pages (user_id, handle, name, clinic, city, specialty, whatsapp_on, whatsapp, published, created_at, updated_at)
            values (${userId}, ${body.handle}, ${body.name}, ${body.clinic}, ${body.city}, ${specialty}, ${whatsappOn}, ${whatsapp}, ${body.published ? 1 : 0}, ${now}, ${now})`),
        ],
        null,
        { onUniqueViolation: 'portfolio_pages' },
      );
      if (ok.ok) return true;
      // A guard tripped (or a duplicate): say which.
      const why = await selectBatch(db, [sql`select (${featureOnSql}) as enabled, ${doneSql(userId)} as done, ${unlockNeedSql()} as need, (select count(*) from portfolio_pages where user_id = ${userId}) as mine`]);
      const r = why[0]?.[0];
      if (num(r?.enabled) !== 1) throw new ApiError(404, PORTFOLIO_ERROR.off, 'Not available.');
      if (num(r?.mine) > 0) return RETRY;
      if (num(r?.done) < num(r?.need)) throw new ApiError(403, PORTFOLIO_ERROR.locked, 'The portfolio is not open yet.');
      throw new ApiError(409, PORTFOLIO_ERROR.handleTaken, 'This address is taken.');
    }

    const change = body.handle !== undefined && body.handle !== existing.handle;
    if (change) {
      if (takenRows?.[0] || holdRows?.[0]) throw new ApiError(409, PORTFOLIO_ERROR.handleTaken, 'This address is taken.');
      const changedAt = existing.handle_changed_at === null ? null : num(existing.handle_changed_at);
      if (changedAt !== null && now < handleWaitEnd(changedAt)) throw new ApiError(409, PORTFOLIO_ERROR.handleWait, 'The address was changed a short while ago.');
    }
    if (body.published && existing.taken_down_at !== null && num(existing.published) === 0) throw new ApiError(403, 'portfolio_taken_down', 'This page was taken down.');
    const publish = body.published ? 1 : 0;
    const items: BatchItem<'sqlite'>[] = [
      ...common(),
      guard(db, sql`exists (select 1 from portfolio_pages where user_id = ${userId} and handle = ${existing.handle} and coalesce(handle_changed_at, 0) = ${existing.handle_changed_at === null ? 0 : num(existing.handle_changed_at)})`),
      ...(change
        ? [
            guard(db, sql`not exists (select 1 from portfolio_pages where handle = ${body.handle})`),
            guard(db, sql`not exists (select 1 from portfolio_handle_holds where handle = ${body.handle} and until > ${now} and user_id <> ${userId})`),
            db.run(sql`delete from portfolio_handle_holds where until <= ${now} or (user_id = ${userId} and handle = ${body.handle})`),
            db.run(sql`insert or replace into portfolio_handle_holds (handle, user_id, until) values (${existing.handle}, ${userId}, ${handleWaitEnd(now)})`),
          ]
        : []),
      db.run(sql`update portfolio_pages set ${change ? sql`handle = ${body.handle}, handle_changed_at = ${now},` : sql``} name = ${body.name}, clinic = ${body.clinic}, city = ${body.city}, specialty = ${specialty},
        whatsapp_on = ${whatsappOn}, whatsapp = ${whatsapp}, published = ${publish}, updated_at = ${now}${publish === 0 ? sql`, rating_on = 0, rating_avg10 = null, rating_count = null` : sql``} where user_id = ${userId}`),
      // Taking the page down takes the patients' comments off our server too (switching the rating on again starts from nothing).
      ...(publish === 0 ? [db.run(sql`delete from portfolio_testimonials where user_id = ${userId}`)] : []),
    ];
    const ok = await runAtomicProbe(db, items, null, { onUniqueViolation: 'portfolio_pages' });
    if (ok.ok) return true;
    return RETRY;
  });
  const mine = await getMyPortfolio(deps, userId, now);
  if (!mine.page) throw new ApiError(404, PORTFOLIO_ERROR.noPage, 'No page.');
  return mine.page;
}

// ---------------------------------------------------------------- the cases

export interface UploadedPicture {
  bytes: Uint8Array;
}

/** What is wrong with a set of pictures (shape only), or null. The device already re-encodes them; the server still refuses anything that is not a small real picture. */
export function checkPictures(pictures: readonly UploadedPicture[], expected: number): string | null {
  if (pictures.length !== expected) return 'picture_count_mismatch';
  if (pictures.length > PORTFOLIO_MAX_PICTURES) return 'too_many_pictures';
  for (const p of pictures) {
    if (p.bytes.byteLength === 0) return 'picture_empty';
    if (p.bytes.byteLength > PORTFOLIO_PICTURE_MAX_BYTES) return 'picture_too_large';
    const kind = detectReceiptType(p.bytes);
    if (!kind || kind.mime === 'application/pdf') return 'picture_type';
  }
  return null;
}

const mimeOf = (bytes: Uint8Array): string => detectReceiptType(bytes)?.mime ?? 'image/jpeg';

/**
 * Add one finished case with its pictures. The consent is part of the body (the schema refuses anything but `true`) and its time is the server's now. The pictures go to the
 * file store first; the rows go in ONE guarded batch; a failure leaves no file behind.
 */
export async function addPortfolioCase(deps: PortfolioDeps, userId: string, body: PortfolioCaseBody, pictures: readonly UploadedPicture[], now: number): Promise<PortfolioCaseDto> {
  const { db, storage } = deps;
  const problem = checkPictures(pictures, body.pictures.length);
  if (problem) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'pictures', code: problem }]);
  const id = crypto.randomUUID();
  const keys = pictures.map(() => newStorageKey());
  for (let i = 0; i < pictures.length; i++) await storage.put(keys[i]!, pictures[i]!.bytes, mimeOf(pictures[i]!.bytes));
  let kept = false;
  try {
    const items: BatchItem<'sqlite'>[] = [
      guard(db, featureOnSql),
      guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`),
      guard(db, sql`${doneSql(userId)} >= ${unlockNeedSql()}`),
      guard(db, sql`(select count(*) from portfolio_cases where user_id = ${userId}) < ${PORTFOLIO_MAX_CASES}`),
      db.run(sql`insert into portfolio_cases (id, user_id, case_ref, position, title, specialty, month, highlights, consent_at, created_at)
        values (${id}, ${userId}, ${body.caseRef}, (select coalesce(max(position) + 1, 0) from portfolio_cases where user_id = ${userId}), ${body.title}, ${body.specialty}, ${body.month}, ${JSON.stringify(body.highlights)}, ${now}, ${now})`),
      ...keys.map((key, i) =>
        db.run(sql`insert into portfolio_pictures (storage_key, case_id, user_id, position, role, mime, size) values (${key}, ${id}, ${userId}, ${i}, ${body.pictures[i]!.role}, ${mimeOf(pictures[i]!.bytes)}, ${pictures[i]!.bytes.byteLength})`),
      ),
      db.run(sql`update portfolio_pages set updated_at = ${now} where user_id = ${userId}`),
      db.all(sql`select * from portfolio_cases where id = ${id}`),
    ];
    const result = await runAtomicProbe(db, items, items.length - 1, { onUniqueViolation: 'portfolio_cases.user_id' });
    if (result.ok) {
      kept = true;
      const row = result.probe[0]!;
      const pics: PortfolioPictureDto[] = keys.map((key, i) => ({ key, role: body.pictures[i]!.role }));
      return toCaseDto(row, new Map([[id, pics]]));
    }
    const [why] = await selectBatch(db, [
      sql`select (${featureOnSql}) as enabled, (select count(*) from portfolio_pages where user_id = ${userId}) as has_page, ${doneSql(userId)} as done, ${unlockNeedSql()} as need,
        (select count(*) from portfolio_cases where user_id = ${userId}) as n, (select count(*) from portfolio_cases where user_id = ${userId} and case_ref = ${body.caseRef}) as dup`,
    ]);
    const r = why?.[0];
    if (num(r?.enabled) !== 1) throw new ApiError(404, PORTFOLIO_ERROR.off, 'Not available.');
    if (num(r?.has_page) === 0) throw new ApiError(404, PORTFOLIO_ERROR.noPage, 'Make your portfolio page first.');
    if (num(r?.dup) > 0) throw new ApiError(409, PORTFOLIO_ERROR.alreadyAdded, 'This case is already on your page.');
    if (num(r?.done) < num(r?.need)) throw new ApiError(403, PORTFOLIO_ERROR.locked, 'The portfolio is not open yet.');
    if (num(r?.n) >= PORTFOLIO_MAX_CASES) throw new ApiError(409, PORTFOLIO_ERROR.full, 'Your page is full.');
    throw new ApiError(409, 'concurrent_update', 'The data was changed by someone else at the same moment. Please try again.');
  } finally {
    if (!kept) await deleteFiles(storage, keys);
  }
}

/** Rename a case or move it to another place (the others shift). 404 for a case that is not this dentist's. */
export async function patchPortfolioCase(deps: PortfolioDeps, userId: string, caseId: string, patch: PortfolioCasePatch, now: number): Promise<void> {
  const { db } = deps;
  await optimistic(async () => {
    const [rows, countRows] = await selectBatch(db, [
      sql`select position from portfolio_cases where id = ${caseId} and user_id = ${userId}`,
      sql`select count(*) as n from portfolio_cases where user_id = ${userId}`,
    ]);
    if (!rows?.[0]) throw new ApiError(404, PORTFOLIO_ERROR.gone, 'This case is not on your page.');
    const old = num(rows[0].position);
    const n = num(countRows?.[0]?.n);
    const to = patch.position === undefined ? old : Math.min(patch.position, Math.max(0, n - 1));
    const items: BatchItem<'sqlite'>[] = [guardExists(db, sql`select 1 from portfolio_cases where id = ${caseId} and user_id = ${userId} and position = ${old}`)];
    if (patch.title !== undefined) items.push(db.run(sql`update portfolio_cases set title = ${patch.title} where id = ${caseId} and user_id = ${userId}`));
    if (to !== old) {
      items.push(
        db.run(sql`update portfolio_cases set position = case
          when id = ${caseId} then ${to}
          when ${to} < ${old} and position >= ${to} and position < ${old} then position + 1
          when ${to} > ${old} and position > ${old} and position <= ${to} then position - 1
          else position end where user_id = ${userId}`),
      );
    }
    items.push(db.run(sql`update portfolio_pages set updated_at = ${now} where user_id = ${userId}`));
    return (await runAtomicProbe(db, items, null)).ok ? true : RETRY;
  });
}

/** The statement that queues the files of some pictures for deletion (the clean-up queue shared with team cases). Put it BEFORE the delete of their rows. */
export function queuePictureKeysStmt(db: Db, where: SQL, now: number): BatchItem<'sqlite'> {
  return db.run(sql`insert or ignore into team_trash (storage_key, queued_at) select storage_key, ${now} from portfolio_pictures where ${where}`);
}

async function deleteFiles(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((k) => storage.delete(k).catch((err) => console.error('[portfolio] could not delete a picture', err instanceof Error ? err.message : 'unknown error'))));
}

/** Take one case off the page: its rows and its files go at once. Idempotent answer 404 for a case that is already gone. */
export async function removePortfolioCase(deps: PortfolioDeps, userId: string, caseId: string, now: number): Promise<void> {
  const { db, storage } = deps;
  const keys = await optimistic(async () => {
    const items: BatchItem<'sqlite'>[] = [
      db.all(sql`select storage_key from portfolio_pictures where case_id = ${caseId} and user_id = ${userId}`),
      guardExists(db, sql`select 1 from portfolio_cases where id = ${caseId} and user_id = ${userId}`),
      queuePictureKeysStmt(db, sql`case_id = ${caseId} and user_id = ${userId}`, now),
      db.run(sql`delete from portfolio_pictures where case_id = ${caseId} and user_id = ${userId}`),
      db.run(sql`delete from portfolio_cases where id = ${caseId} and user_id = ${userId}`),
      db.run(sql`update portfolio_cases set position = (select count(*) from portfolio_cases c2 where c2.user_id = portfolio_cases.user_id and c2.position < portfolio_cases.position) where user_id = ${userId}`),
      db.run(sql`update portfolio_pages set updated_at = ${now} where user_id = ${userId}`),
    ];
    const r = await runAtomicProbe(db, items, 0);
    if (r.ok) return r.probe.map((p) => String(p.storage_key));
    const [still] = await selectBatch(db, [sql`select 1 as x from portfolio_cases where id = ${caseId} and user_id = ${userId}`]);
    if (!still?.[0]) throw new ApiError(404, PORTFOLIO_ERROR.gone, 'This case is not on your page.');
    return RETRY;
  });
  await deleteFiles(storage, keys);
}

/** Delete the whole page: cases, pictures, reports and files. 404 when there is no page. */
export async function deletePortfolioPage(deps: PortfolioDeps, userId: string, now: number): Promise<void> {
  const { db, storage } = deps;
  const keys = await optimistic(async () => {
    const items: BatchItem<'sqlite'>[] = [
      db.all(sql`select storage_key from portfolio_pictures where user_id = ${userId}`),
      guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`),
      queuePictureKeysStmt(db, sql`user_id = ${userId}`, now),
      db.run(sql`delete from portfolio_pictures where user_id = ${userId}`),
      db.run(sql`delete from portfolio_cases where user_id = ${userId}`),
      db.run(sql`delete from portfolio_testimonials where user_id = ${userId}`),
      db.run(sql`delete from portfolio_reports where user_id = ${userId}`),
      db.run(sql`delete from portfolio_pages where user_id = ${userId}`),
    ];
    const r = await runAtomicProbe(db, items, 0);
    if (r.ok) return r.probe.map((p) => String(p.storage_key));
    const [still] = await selectBatch(db, [sql`select 1 as x from portfolio_pages where user_id = ${userId}`]);
    if (!still?.[0]) throw new ApiError(404, PORTFOLIO_ERROR.noPage, 'No page.');
    return RETRY;
  });
  await deleteFiles(storage, keys);
}

// ---------------------------------------------------------------- what anyone sees

export interface PublicPortfolio {
  body: PublicPortfolioResponse;
}

/**
 * The public page by its address: ONE call (three selects and, when `count` is set, the open counter). Null for an unknown, unpublished, taken down or removed address,
 * and for every address while the owner's `portfolio` switch is off: one answer for all of them.
 */
export async function openPublicPortfolio(deps: PortfolioDeps, handle: string, now: number, opts: { count: boolean }): Promise<PublicPortfolioResponse | null> {
  const where = sql`p.handle = ${handle} and p.published = 1 and p.taken_down_at is null and ${featureOnSql}`;
  const [pageRows, caseRows, picRows, flagRows, noteRows] = await selectBatch(
    deps.db,
    [
      sql`select p.name, p.clinic, p.city, p.specialty, p.whatsapp_on, p.whatsapp, p.handle, p.rating_on, p.rating_avg10, p.rating_count from portfolio_pages p where ${where}`,
      sql`select c.id, c.title, c.specialty, c.month, c.highlights from portfolio_cases c join portfolio_pages p on p.user_id = c.user_id where ${where} order by c.position, c.id`,
      sql`select pic.storage_key, pic.case_id, pic.role from portfolio_pictures pic join portfolio_pages p on p.user_id = pic.user_id where ${where} order by pic.case_id, pic.position`,
      sql`select ${indexableSql} as indexable`,
      sql`select t.id, t.text, t.month from portfolio_testimonials t join portfolio_pages p on p.user_id = t.user_id where ${where} and p.rating_on = 1 order by t.position, t.id`,
    ],
    opts.count ? [sql`update portfolio_pages set open_count = open_count + 1, last_opened_at = ${now} where handle = ${handle} and published = 1 and taken_down_at is null`] : [],
  );
  const page = pageRows?.[0];
  if (!page) return null;
  const pics = picturesByCase(picRows ?? []);
  return {
    handle: String(page.handle),
    name: String(page.name),
    clinic: String(page.clinic),
    city: String(page.city),
    specialty: page.specialty === null ? null : String(page.specialty),
    whatsapp: num(page.whatsapp_on) === 1 && page.whatsapp ? String(page.whatsapp) : null,
    indexable: num(flagRows?.[0]?.indexable) === 1,
    rating: num(page.rating_on) === 1 ? ratingOf(page.rating_avg10, page.rating_count) : null,
    testimonials: num(page.rating_on) === 1 ? (noteRows ?? []).map((r): PublicPortfolioTestimonial => ({ id: String(r.id), text: String(r.text), month: String(r.month) })) : [],
    cases: (caseRows ?? []).map((c) => {
      const h = parseHighlights(c.highlights);
      return { id: String(c.id), title: String(c.title), specialty: String(c.specialty), month: String(c.month), plan: h.plan, done: h.done, pictures: pics.get(String(c.id)) ?? [] };
    }),
  };
}

/**
 * What a chat app may show for a public portfolio page (CHAT LINK PREVIEWS): the facts the page itself already shows to anyone (name, clinic, city, specialty, and the patient-rating badge when the dentist switched it on). ONE plain read,
 * no open counted. Null for an address that is not published, is taken down, or while the owner's portfolio switch is off: the same one answer as the page.
 */
export async function getPortfolioPreview(db: Db, handle: string): Promise<PublicPortfolioPreview | null> {
  const rows = await db.all<Record<string, unknown>>(
    sql`select p.name, p.clinic, p.city, p.specialty, p.rating_on, p.rating_avg10, p.rating_count from portfolio_pages p where p.handle = ${handle} and p.published = 1 and p.taken_down_at is null and ${featureOnSql}`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    name: String(row.name),
    clinic: String(row.clinic),
    city: String(row.city),
    specialty: row.specialty === null || row.specialty === undefined ? null : String(row.specialty),
    rating: num(row.rating_on) === 1 ? ratingOf(row.rating_avg10, row.rating_count) : null,
  };
}

/** One picture of a public page: the bytes and their type, or null. The key must belong to a case on that published page. */
export async function openPublicPicture(deps: PortfolioDeps, handle: string, key: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const [rows] = await selectBatch(deps.db, [
    sql`select pic.mime from portfolio_pictures pic join portfolio_pages p on p.user_id = pic.user_id where p.handle = ${handle} and pic.storage_key = ${key} and p.published = 1 and p.taken_down_at is null and ${featureOnSql}`,
  ]);
  if (!rows?.[0]) return null;
  const bytes = await deps.storage.get(key);
  return bytes ? { bytes, mime: String(rows[0].mime) } : null;
}

/** Whether the owner lets search engines list portfolios (the robots header of the public answers). One small read. */
export async function portfolioIndexable(db: Db): Promise<boolean> {
  const [rows] = await selectBatch(db, [sql`select ${indexableSql} as v`]);
  return num(rows?.[0]?.v) === 1;
}

/** A visitor's report. No name, no text. One call; false = unknown address. A page keeps at most 200 open reports. */
export async function reportPortfolio(db: Db, handle: string, reason: PortfolioReportReason, caseId: string | null, now: number): Promise<boolean> {
  const id = crypto.randomUUID();
  const raw = (await db.batch([
    db.run(sql`insert into portfolio_reports (id, user_id, case_id, reason, created_at)
      select ${id}, p.user_id, (select c.id from portfolio_cases c where c.id = ${caseId} and c.user_id = p.user_id), ${reason}, ${now} from portfolio_pages p
      where p.handle = ${handle} and p.published = 1 and (select count(*) from portfolio_reports r where r.user_id = p.user_id and r.dismissed_at is null) < 200`),
    db.all(sql`select 1 as x from portfolio_pages where handle = ${handle} and published = 1`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  return rowsOfBatchEntry(raw[1]).length > 0;
}

// ---------------------------------------------------------------- patient feedback on the page (the rating badge and the comments patients allowed)

/**
 * Switch "Show my patient rating" on or off and store what the dentist's device worked out. ONE guarded batch: the feature is on, the dentist has a page, and the page is published when it is switched on. Off
 * removes the rating and every comment at once. `rating` is stored in tenths (4.8 -> 48); `testimonials`, when given, is the whole set (comments no longer in it go, new ones come in order). The numbers are the
 * device's claim (our server cannot read the private ratings); only their shape is checked. Returns the page as it is now.
 */
export async function savePortfolioFeedback(deps: PortfolioDeps, userId: string, body: PortfolioFeedbackBody, now: number): Promise<PortfolioPageDto> {
  const { db } = deps;
  await optimistic(async () => {
    const [pageRows, flagRows, engineRows] = await selectBatch(db, [sql`select user_id, published, taken_down_at from portfolio_pages where user_id = ${userId}`, sql`select (${featureOnSql}) as enabled`, sql`select ${planKindSql(userId, now)} as kind, ${engineUsedSql(userId)} as used`]);
    if (num(flagRows?.[0]?.enabled) !== 1) throw new ApiError(404, PORTFOLIO_ERROR.off, 'Not available.');
    const existing = pageRows?.[0];
    if (!existing) throw new ApiError(404, PORTFOLIO_ERROR.noPage, 'Make your portfolio page first.');
    if (body.on && num(existing.published) !== 1) throw new ApiError(409, 'portfolio_not_published', 'Publish your page first.');
    // The rating on the public page is part of the patient engine: Pro, or a dentist whose free engine cases are in use and who claims no more patients than those cases (a patient is a page).
    if (body.on) {
      const engine = engineRows?.[0];
      const used = num(engine?.used);
      if (engine?.kind !== 'pro' && (used === 0 || (body.rating && body.rating.count > used))) throw new ApiError(402, PATIENT_ENGINE_ERROR.locked, 'The patient rating on your public page needs Pro (or more free cases).');
    }
    const items: BatchItem<'sqlite'>[] = [guard(db, featureOnSql), guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`)];
    if (!body.on) {
      items.push(
        db.run(sql`delete from portfolio_testimonials where user_id = ${userId}`),
        db.run(sql`update portfolio_pages set rating_on = 0, rating_avg10 = null, rating_count = null, updated_at = ${now} where user_id = ${userId}`),
      );
    } else {
      items.push(guard(db, sql`exists (select 1 from portfolio_pages where user_id = ${userId} and published = 1)`));
      const avg10 = body.rating ? Math.round(body.rating.average * 10) : null;
      items.push(
        db.run(sql`update portfolio_pages set rating_on = 1, rating_avg10 = ${avg10}, rating_count = ${body.rating ? body.rating.count : null}, updated_at = ${now} where user_id = ${userId}`),
      );
      if (body.testimonials) {
        const keep = JSON.stringify(body.testimonials.map((t) => t.sourceId));
        items.push(db.run(sql`delete from portfolio_testimonials where user_id = ${userId} and source_id not in (select value from json_each(${keep}))`));
        body.testimonials.forEach((t, i) => {
          items.push(
            db.run(sql`insert into portfolio_testimonials (id, user_id, source_id, text, month, position, created_at) values (${crypto.randomUUID()}, ${userId}, ${t.sourceId}, ${t.text}, ${t.month}, ${i}, ${now})
              on conflict (user_id, source_id) do update set text = excluded.text, month = excluded.month, position = excluded.position`),
          );
        });
      }
    }
    return (await runAtomicProbe(db, items, null)).ok ? true : RETRY;
  });
  const mine = await getMyPortfolio(deps, userId, now);
  if (!mine.page) throw new ApiError(404, PORTFOLIO_ERROR.noPage, 'No page.');
  return mine.page;
}
