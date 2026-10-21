import { sql, type SQL } from 'drizzle-orm';
import { PATIENT_ENGINE_ERROR, PATIENT_ENGINE_FREE_DEFAULT, PATIENT_ENGINE_FREE_MAX, PATIENT_ENGINE_FREE_MIN, type PatientEngineStatus } from '@casecapture/shared';
import { rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import type { Db } from '../db/client.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { PATIENT_ENGINE_FREE_KEY } from './consoleSettings.js';
import { planKindSql } from './shareLimits.js';

/**
 * THE PATIENT ENGINE: free for a few cases, Pro after that. A dentist without Pro (trial, wallet, Basic) may use reminders, check-ins, patient phone notifications, review buttons, the full feedback details and the
 * portfolio rating on at most the owner's `patientEngineFree` cases (default 3); a Pro dentist on all of them. A case is a patient page; it counts once it has `engine_at` and keeps counting (the page row outlives
 * a stopped page). Collecting a patient's private rating is never part of it.
 *
 * Every number is worked out INSIDE the statement that needs it, so the notify route stays one batch and a claim is one batch. A Pro dentist's pages are NOT marked (a lapsed Pro then starts with the free cases,
 * not with a used-up list).
 */

const lit = (n: number): SQL => sql.raw(String(Math.trunc(n)));

/** The owner's number of free engine cases as a SQL value (the default when the row is missing or out of range). */
export const engineFreeSql = (): SQL =>
  sql`coalesce((select case when value <> '' and value not glob '*[^0-9]*' and cast(value as integer) between ${lit(PATIENT_ENGINE_FREE_MIN)} and ${lit(PATIENT_ENGINE_FREE_MAX)} then cast(value as integer) end from app_settings where key = ${sql.raw(`'${PATIENT_ENGINE_FREE_KEY}'`)}), ${lit(PATIENT_ENGINE_FREE_DEFAULT)})`;

/** How many pages of this dentist already used the engine. */
export const engineUsedSql = (userId: string): SQL => sql`(select count(*) from patient_pages where user_id = ${userId} and engine_at is not null)`;

/**
 * "May this page use the engine now?" for a statement that works on ONE row of `patient_pages` (an UPDATE or a SELECT of it): the dentist is on Pro, or the page already used it, or a free case is left.
 * Written without column prefixes inside the row, so it is only valid in an UPDATE of `patient_pages` or a select whose FROM is `patient_pages`.
 */
export const engineAllowedSql = (userId: string, now: number): SQL =>
  sql`(${planKindSql(userId, now)} = 'pro' or engine_at is not null or ${engineUsedSql(userId)} < ${engineFreeSql()})`;

/** The new `engine_at` for a row that is used now: a Pro dentist's page is left unmarked, any other page keeps its first moment or gets `now`. */
export const engineMarkSql = (userId: string, now: number): SQL => sql`case when ${planKindSql(userId, now)} = 'pro' then engine_at else coalesce(engine_at, ${now}) end`;

/** The status select: one row with `kind`, `free` and `ids` (a JSON list, newest first). */
const statusSelect = (userId: string, now: number): SQL =>
  sql`select ${planKindSql(userId, now)} as kind, ${engineFreeSql()} as free,
    (select coalesce(json_group_array(id), '[]') from (select id from patient_pages where user_id = ${userId} and engine_at is not null order by engine_at desc, id)) as ids`;

function toStatus(row: Record<string, unknown> | undefined): PatientEngineStatus {
  const ids = (): string[] => {
    try {
      const parsed: unknown = JSON.parse(typeof row?.ids === 'string' ? row.ids : '[]');
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  const free = num(row?.free);
  return { pro: row?.kind === 'pro', free: Number.isFinite(free) ? free : PATIENT_ENGINE_FREE_DEFAULT, pageIds: ids() };
}

/** `GET /patient-pages/engine/status`. ONE statement. */
export async function getEngineStatus(db: Db, userId: string, now: number): Promise<PatientEngineStatus> {
  const rows = await db.all<Record<string, unknown>>(statusSelect(userId, now));
  return toStatus(rows[0]);
}

/**
 * `POST /patient-pages/:id/engine`: this page used the engine (idempotent). ONE guarded batch: the update marks the page only when it is theirs and the engine is allowed for it, then the probe says whether the
 * page is theirs, then the status. 404 `page_gone` when it is not their page; 402 `patient_engine_locked` when the free cases are used and the dentist is not on Pro.
 */
export async function claimEngine(db: Db, userId: string, pageId: string, now: number): Promise<PatientEngineStatus> {
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`update patient_pages set engine_at = ${engineMarkSql(userId, now)} where id = ${pageId} and user_id = ${userId} and ${engineAllowedSql(userId, now)} returning id`),
    db.all(sql`select count(*) as there from patient_pages where id = ${pageId} and user_id = ${userId}`),
    db.all(statusSelect(userId, now)),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  if (num(rowsOfBatchEntry(raw[1])[0]?.there) !== 1) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
  const status = toStatus(rowsOfBatchEntry(raw[2])[0]);
  if (rowsOfBatchEntry(raw[0]).length === 0) throw new ApiError(402, PATIENT_ENGINE_ERROR.locked, 'The free cases for reminders are used. Upgrade to Pro to use them on every case.', undefined, { free: status.free, used: status.pageIds.length });
  return status;
}
