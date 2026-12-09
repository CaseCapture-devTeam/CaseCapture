import { sql } from 'drizzle-orm';
import {
  PATIENT_AFTERCARE_PER_WEEK,
  PATIENT_ANSWERS_LIST_MAX,
  PATIENT_ENGINE_ERROR,
  PATIENT_ANSWERS_PER_PAGE_MAX,
  PATIENT_ANSWERS_PER_PAGE_PER_DAY,
  PATIENT_ANSWER_DAYS,
  PATIENT_NOTIFY_ERROR,
  PATIENT_NOTIFY_INTERVAL_MS,
  PATIENT_PUSH_MAX_DEVICES,
  patientNewsPayloadSchema,
  type PatientAnswerRow,
  type PatientAnswersResponse,
  type PatientNotifyKind,
  type PutPushBody,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { rowsOfBatchEntry, selectBatch, type BatchItem } from '../db/atomic.js';
import type { Db } from '../db/client.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { aliveSql } from './patientPages.js';
import { engineAllowedSql, engineMarkSql } from './patientEngine.js';
import { planKindSql } from './shareLimits.js';
import { COLUMNS as PUSH_COLUMNS, PUSH_FAILED_KEEP_MS, usable as pushUsable } from './pushNotify.js';
import { ensureVapid, sendPush, vapidSubject } from './webPush.js';

/**
 * THE PATIENT PAGE THAT BRINGS PATIENTS BACK (server half; the contract is packages/shared/src/patientRetention.ts).
 *
 * PRIVACY. Nothing in this file can read anything about a patient. An ANSWER is a box locked on the patient's phone with the dentist's account public key: we check its SHAPE (the route's
 * schema) and keep the ciphertext, the page id, the owner id, a time and ONE clear bit (`urgent`). The push we send the DENTIST is `{type, lang}` and nothing else; the push we send a PATIENT's phone is
 * `{type:'patient_news', page, lang}` and nothing else (the clinic's name and the page's address live only on the patient's phone).
 *
 * Every route costs ONE database call in the steady state (one statement or one batch); the dentist's phone notification rides in the same batch as the answer (a trailing select) and is sent after the answer.
 */

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- the dentist's public key (so the page can lock an answer)

/** The page owner's ACCOUNT public key, or why there is none. ONE plain statement. */
export async function getPageOwnerKey(db: Db, pageId: string, now: number): Promise<{ publicKey: string } | 'page_gone' | 'owner_key_none'> {
  const rows = await db.all<{ public_key: unknown }>(
    sql`select k.public_key as public_key from patient_pages left join team_account_keys k on k.user_id = patient_pages.user_id where patient_pages.id = ${pageId} and ${aliveSql(now)}`,
  );
  const row = rows[0];
  if (!row) return 'page_gone';
  return typeof row.public_key === 'string' && row.public_key !== '' ? { publicKey: row.public_key } : 'owner_key_none';
}

// ---------------------------------------------------------------- a patient's answer

export type AnswerResult = { status: 'ok'; pushRows: Record<string, unknown>[]; /** The dentist who owns the page when a bell row was written (the live line is told to look), else null. */ bellFor: string | null } | { status: 'page_gone' } | { status: 'limit' };

/**
 * Store ONE answer of a patient. ONE guarded batch (one D1 call):
 *  [0] a probe (is the page alive, how many answers came today),
 *  [1] the insert, which is part of the statement itself: it inserts only when the page is alive AND fewer than the day's cap came today (a dead page inserts nothing),
 *  [2] answers older than 180 days go, [3] beyond 200 per page the oldest go,
 *  [4] for a LOW rating, some pain or a call request: ONE bell row `patient_low` ("A patient needs your attention": no word, no number about the patient), written only when the answer really was stored and only when
 *      the dentist has no unread one already (so a run of low answers makes one row, not a pile),
 *  [last] the dentist's phones (a trailing select; the rows are only for `{type, lang}` pushes, and only when the answer really was stored).
 */
export async function storePatientAnswer(db: Db, pageId: string, box: string, urgent: boolean, now: number, low = false): Promise<AnswerResult> {
  const answerId = crypto.randomUUID();
  const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const today = sql`(select count(*) from patient_page_answers where page_id = ${pageId} and created_at >= ${dayStart})`;
  const type = urgent ? 'patient_call' : low ? 'patient_low' : 'patient_answer';
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`select (select count(*) from patient_pages where id = ${pageId} and ${aliveSql(now)}) as alive, ${today} as today, (select user_id from patient_pages where id = ${pageId}) as owner`),
    db.all(
      sql`insert into patient_page_answers (id, page_id, owner_user_id, box, urgent, created_at, handled_at)
        select ${answerId}, id, user_id, ${box}, ${urgent ? 1 : 0}, ${now}, null from patient_pages
        where id = ${pageId} and ${aliveSql(now)} and ${today} < ${PATIENT_ANSWERS_PER_PAGE_PER_DAY}
        returning id`,
    ),
    db.run(sql`delete from patient_page_answers where page_id = ${pageId} and created_at < ${now - PATIENT_ANSWER_DAYS * DAY_MS}`),
    db.run(
      sql`delete from patient_page_answers where page_id = ${pageId} and id in (
        select id from patient_page_answers where page_id = ${pageId} order by created_at desc, id desc limit -1 offset ${PATIENT_ANSWERS_PER_PAGE_MAX})`,
    ),
    ...(urgent || low
      ? [
          db.run(
            sql`insert into notifications (id, user_id, type, data, created_at)
              select ${crypto.randomUUID()}, p.user_id, 'patient_low', '{}', ${now} from patient_pages p
              where p.id = ${pageId} and exists (select 1 from patient_page_answers where id = ${answerId})
                and not exists (select 1 from notifications n where n.user_id = p.user_id and n.type = 'patient_low' and n.read_at is null)`,
          ),
        ]
      : []),
    db.all(
      sql`select ${type} as type, null as team_case_id, null as from_name, null as kind, null as stage_id, ${PUSH_COLUMNS}
        from push_subscriptions s
        where s.user_id = (select user_id from patient_pages where id = ${pageId})
          and exists (select 1 from patient_page_answers where id = ${answerId})
          and ${pushUsable(now)}`,
    ),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const probe = rowsOfBatchEntry(raw[0])[0];
  if (!probe || num(probe.alive) === 0) return { status: 'page_gone' };
  if (rowsOfBatchEntry(raw[1]).length === 0) return { status: 'limit' };
  // The phone rows only serve a notification: a result that cannot be read must never fail an answer that is already stored.
  let pushRows: Record<string, unknown>[];
  try {
    pushRows = rowsOfBatchEntry(raw[raw.length - 1]);
  } catch {
    pushRows = [];
  }
  const owner = probe.owner;
  return { status: 'ok', pushRows, bellFor: (urgent || low) && typeof owner === 'string' ? owner : null };
}

// ---------------------------------------------------------------- the dentist's list

const rowDto = (r: Record<string, unknown>): PatientAnswerRow => ({
  id: String(r.id),
  pageId: String(r.page_id),
  box: String(r.box),
  urgent: num(r.urgent) === 1,
  createdAt: num(r.created_at),
  handledAt: r.handled_at === null || r.handled_at === undefined ? null : num(r.handled_at),
});

/** The caller's answers, newest first. ONE call: the select, and (after it) the old rows of this owner are deleted. */
export async function listPatientAnswers(db: Db, userId: string, now: number): Promise<PatientAnswersResponse> {
  const cutoff = now - PATIENT_ANSWER_DAYS * DAY_MS;
  const [rows] = await selectBatch(
    db,
    [
      sql`select id, page_id, box, urgent, created_at, handled_at from patient_page_answers
        where owner_user_id = ${userId} and created_at >= ${cutoff} order by created_at desc, id desc limit ${PATIENT_ANSWERS_LIST_MAX}`,
    ],
    [sql`delete from patient_page_answers where owner_user_id = ${userId} and created_at < ${cutoff}`],
  );
  return { answers: (rows ?? []).map(rowDto), serverTime: now };
}

/** Mark the caller's answers handled (a time) or not (null). Only the caller's rows change. ONE statement. */
export async function markPatientAnswersHandled(db: Db, userId: string, ids: readonly string[], handled: boolean, now: number): Promise<void> {
  await db.run(
    sql`update patient_page_answers set handled_at = ${handled ? now : null} where owner_user_id = ${userId} and id in (select value from json_each(${JSON.stringify(ids)}))`,
  );
}

// ---------------------------------------------------------------- a patient's phone (News about your treatment)

/**
 * Remember (or refresh) a patient's phone for ONE page. ONE guarded batch: the probe (page alive?), the upsert per (page, endpoint) that inserts only for a live page, the cap
 * (the phone seen longest ago goes, this one never) and the rows that have been failing for two weeks. Returns false for a page that is not alive (nothing was written).
 */
export async function savePatientPhone(db: Db, pageId: string, body: PutPushBody, now: number): Promise<boolean> {
  const alive = sql`id = ${pageId} and ${aliveSql(now)}`;
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`select id from patient_pages where ${alive}`),
    db.run(
      sql`insert into patient_page_push (id, page_id, endpoint, p256dh, auth, lang, created_at, seen_at, failed_at)
        select ${crypto.randomUUID()}, id, ${body.endpoint}, ${body.keys.p256dh}, ${body.keys.auth}, ${body.lang}, ${now}, ${now}, null from patient_pages where ${alive}
        on conflict (page_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, seen_at = excluded.seen_at, failed_at = null`,
    ),
    db.run(
      sql`delete from patient_page_push where page_id = ${pageId} and id in (
        select id from patient_page_push where page_id = ${pageId} order by (endpoint = ${body.endpoint}) desc, seen_at desc, id limit -1 offset ${PATIENT_PUSH_MAX_DEVICES})`,
    ),
    db.run(sql`delete from patient_page_push where page_id = ${pageId} and failed_at is not null and failed_at < ${now - PUSH_FAILED_KEEP_MS}`),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  return rowsOfBatchEntry(raw[0]).length > 0;
}

/** Forget a patient's phone for a page. Idempotent. ONE statement. */
export async function forgetPatientPhone(db: Db, pageId: string, endpoint: string): Promise<void> {
  await db.run(sql`delete from patient_page_push where page_id = ${pageId} and endpoint = ${endpoint}`);
}

// ---------------------------------------------------------------- "News about your treatment" (the dentist taps notify)

export type NotifyRuntime = Pick<AppDeps, 'db' | 'config' | 'now'> & { fetch?: typeof fetch | undefined; allowPrivatePushEndpoints?: boolean | undefined };

/**
 * Tell the phones of one page "News about your treatment". The week is claimed by ONE guarded statement inside the batch that also reads the phones (one D1 call):
 *   `update patient_pages set notified_at = now where <theirs and alive> and (never notified or a week ago) and exists (a usable phone)`.
 * - not their page / not alive: 404 `page_gone`.
 * - the patient engine is free for a few cases and Pro after that (services/patientEngine.ts): a dentist without Pro whose free cases are used and whose page never used it gets 402 `patient_engine_locked` (nothing is sent). The same
 *   claim statement marks the page as using the engine (`engine_at`), so the count needs no extra call; when no phone received the news, a mark made by THIS call is taken back.
 * - the week is not free: 429 `notify_too_soon` with `retryAt` (ms) next to `error`; but no phone at all answers `{ sent: 0 }` and uses nothing up.
 * - `kind` is a hint with no patient data: 'aftercare' (the day 1 / 3 / 7 check-ins after a surgery) has its OWN allowance, at most PATIENT_AFTERCARE_PER_WEEK in the 7 days from the first one, and never touches
 *   the weekly note's clock; anything else ('reminder', or no hint) is the weekly note. The 429 `retryAt` is when the matching allowance frees up.
 * - the push is `{type:'patient_news', page, lang}` per phone (its own language). A phone that forgot its subscription (404/410) is deleted, a failing one is marked; when NOT ONE phone received it, the
 *   week is given back so the dentist can try again.
 */
export async function notifyPatientPage(rt: NotifyRuntime, userId: string, pageId: string, kind: PatientNotifyKind = 'reminder'): Promise<{ sent: number }> {
  const { db } = rt;
  const now = rt.now();
  const mine = sql`id = ${pageId} and user_id = ${userId} and ${aliveSql(now)}`;
  const aftercare = kind === 'aftercare';
  const weekAgo = now - PATIENT_NOTIFY_INTERVAL_MS;
  const hasPhone = sql`exists (select 1 from patient_page_push s where s.page_id = ${pageId} and (s.failed_at is null or s.failed_at > ${now - PUSH_FAILED_KEEP_MS}))`;
  // The claim: ONE guarded statement that uses a slot of the right allowance up (it changes nothing when the allowance is used up or nobody listens).
  const claim = aftercare
    ? db.all(
        sql`update patient_pages set
            aftercare_n = case when aftercare_from is null or aftercare_from <= ${weekAgo} then 1 else aftercare_n + 1 end,
            aftercare_from = case when aftercare_from is null or aftercare_from <= ${weekAgo} then ${now} else aftercare_from end,
            engine_at = ${engineMarkSql(userId, now)}
          where ${mine} and ${engineAllowedSql(userId, now)} and (aftercare_from is null or aftercare_from <= ${weekAgo} or aftercare_n < ${PATIENT_AFTERCARE_PER_WEEK}) and ${hasPhone}
          returning id`,
      )
    : db.all(sql`update patient_pages set notified_at = ${now}, engine_at = ${engineMarkSql(userId, now)} where ${mine} and ${engineAllowedSql(userId, now)} and (notified_at is null or notified_at <= ${weekAgo}) and ${hasPhone} returning id`);
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`select notified_at, aftercare_from, aftercare_n, engine_at, ${planKindSql(userId, now)} as kind, ${engineAllowedSql(userId, now)} as engine_ok from patient_pages where ${mine}`),
    claim,
    db.all(
      sql`select s.id as sub_id, s.endpoint as endpoint, s.p256dh as p256dh, s.auth as auth, s.lang as lang, s.failed_at as failed_at
        from patient_page_push s
        where s.page_id = ${pageId} and (s.failed_at is null or s.failed_at > ${now - PUSH_FAILED_KEEP_MS})
          and exists (select 1 from patient_pages where ${mine})
        order by s.created_at, s.id limit ${PATIENT_PUSH_MAX_DEVICES}`,
    ),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const page = rowsOfBatchEntry(raw[0])[0];
  if (!page) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
  if (num(page.engine_ok) !== 1) throw new ApiError(402, PATIENT_ENGINE_ERROR.locked, 'The free cases for reminders are used. Upgrade to Pro to use them on every case.');
  const claimed = rowsOfBatchEntry(raw[1]).length > 0;
  const phones = rowsOfBatchEntry(raw[2]);
  if (!claimed) {
    if (phones.length === 0) return { sent: 0 };
    const startOf = aftercare ? page.aftercare_from : page.notified_at;
    const last = startOf === null || startOf === undefined ? now : num(startOf);
    throw new ApiError(429, PATIENT_NOTIFY_ERROR.tooSoon, 'News was already sent to this patient this week.', undefined, { retryAt: last + PATIENT_NOTIFY_INTERVAL_MS });
  }

  const vapid = await ensureVapid(db, now);
  const deps = { fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => (rt.fetch ?? fetch)(input, init), vapid, subject: vapidSubject(rt.config), now: rt.now, allowPrivateEndpoints: rt.allowPrivatePushEndpoints };
  const outcomes = await Promise.all(
    phones.map(async (phone) => {
      const payload = patientNewsPayloadSchema.safeParse({ type: 'patient_news', page: pageId, lang: phone.lang });
      if (!payload.success) return 'failed' as const;
      return sendPush({ endpoint: String(phone.endpoint), p256dh: String(phone.p256dh), auth: String(phone.auth) }, payload.data, deps, `patient:${pageId}`);
    }),
  );
  const gone: string[] = [];
  const failed: string[] = [];
  const recovered: string[] = [];
  phones.forEach((phone, i) => {
    const wasFailing = phone.failed_at !== null && phone.failed_at !== undefined && num(phone.failed_at) > 0;
    if (outcomes[i] === 'gone') gone.push(String(phone.sub_id));
    else if (outcomes[i] === 'failed' && !wasFailing) failed.push(String(phone.sub_id));
    else if (outcomes[i] === 'sent' && wasFailing) recovered.push(String(phone.sub_id));
  });
  const sent = outcomes.filter((o) => o === 'sent').length;
  // Housekeeping, best effort (the notification has gone out already): forget gone phones, mark failing ones, and give the week back when nobody received anything.
  try {
    const tidy: BatchItem<'sqlite'>[] = [];
    const list = (ids: string[]) => sql`select value from json_each(${JSON.stringify(ids)})`;
    if (gone.length > 0) tidy.push(db.run(sql`delete from patient_page_push where page_id = ${pageId} and id in (${list(gone)})`));
    if (failed.length > 0) tidy.push(db.run(sql`update patient_page_push set failed_at = ${now} where failed_at is null and page_id = ${pageId} and id in (${list(failed)})`));
    if (recovered.length > 0) tidy.push(db.run(sql`update patient_page_push set failed_at = null where page_id = ${pageId} and id in (${list(recovered)})`));
    if (sent === 0) {
      if (aftercare) {
        // Put the slot back: the window as it was, and one fewer in it (only if nobody changed it meanwhile).
        const from = page.aftercare_from === null || page.aftercare_from === undefined ? null : num(page.aftercare_from);
        const n = page.aftercare_n === null || page.aftercare_n === undefined ? 0 : num(page.aftercare_n);
        const startedNew = from === null || from <= weekAgo;
        tidy.push(
          db.run(
            sql`update patient_pages set aftercare_from = ${from}, aftercare_n = ${n} where id = ${pageId} and user_id = ${userId} and aftercare_n = ${startedNew ? 1 : n + 1} and aftercare_from = ${startedNew ? now : from}`,
          ),
        );
      } else {
        const before = page.notified_at === null || page.notified_at === undefined ? null : num(page.notified_at);
        tidy.push(db.run(sql`update patient_pages set notified_at = ${before} where id = ${pageId} and user_id = ${userId} and notified_at = ${now}`));
      }
    }
    // A mark made by this call (the page never used the engine before, the dentist is not on Pro) is taken back when no phone got the news.
    if (sent === 0 && (page.engine_at === null || page.engine_at === undefined) && page.kind !== 'pro') tidy.push(db.run(sql`update patient_pages set engine_at = null where id = ${pageId} and user_id = ${userId} and engine_at = ${now}`));
    if (tidy.length > 0) await db.batch(tidy as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  } catch (err) {
    console.error('[patient-push] housekeeping failed:', err instanceof Error ? err.name : 'unknown error');
  }
  return { sent };
}
