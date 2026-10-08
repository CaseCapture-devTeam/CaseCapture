import type { Context } from 'hono';
import { sql, type SQL } from 'drizzle-orm';
import { PUSH_NOTICE_TYPES, pushPayloadSchema, type PushPayload } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { BatchItem } from '../db/atomic.js';
import { rowsOfBatchEntry, sqlValues } from '../db/atomic.js';
import type { Db } from '../db/client.js';
import { num } from '../db/sql.js';
import { ensureVapid, sendPush, vapidSubject } from './webPush.js';

/**
 * PHONE NOTIFICATIONS FOR TEAM NOTICES. Wherever a `shared_*` notice is written for a colleague, the SAME batch also READS the push subscriptions of that colleague
 * (one trailing `select`, so there is no extra database call), the route hands the rows to the dispatcher, and the actual sends happen AFTER the answer is
 * on its way (Workers: `ctx.waitUntil`; Node: fire-and-forget; both can never fail or delay the request, see `createPushDispatcher`).
 *
 * WHICH notices a batch wrote is found by looking at the notices table itself: the rows with this actor and this very millisecond (`created_at = now`), so every
 * writer of a notice gets its pushes by appending ONE statement and does not need to know how the notices were produced. A person with no subscription costs
 * the join nothing. The comment of a team case is the one exception, see `commentPushStmt`.
 *
 * PRIVACY. A push carries what a notice carries and nothing more: the type, the team-case id, the name of the dentist who acted, the entry kind of an
 * activity, the stage id of a mention and the device's language (the contract is packages/shared/src/push.ts). It is encrypted to the device.
 */

export type PushRow = Record<string, unknown>;

/** A subscription whose sends have been failing for this long is left alone until the device checks in again (the PUT refreshes it). */
export const PUSH_FAILED_KEEP_MS = 14 * 86_400_000;
/** At most this many pushes are sent for one request (a case has at most 20 people with 10 devices each; a Worker may only make so many calls). */
const PUSH_SEND_MAX = 60;
const PUSH_CONCURRENCY = 6;

const COLUMNS = sql.raw(
  's.id as sub_id, s.endpoint as endpoint, s.p256dh as p256dh, s.auth as auth, s.lang as lang, s.failed_at as failed_at',
);

/** Subscriptions of active accounts that have not been failing for two weeks. `s` is `push_subscriptions`. */
const usable = (now: number): SQL =>
  sql`exists (select 1 from users su where su.id = s.user_id and su.status = 'active') and (s.failed_at is null or s.failed_at > ${now - PUSH_FAILED_KEEP_MS})`;

/**
 * The statement to put LAST in a batch that may have written notices: the pushes for every notice with `actor` as the actor (or `recipient` as the receiver)
 * written at `now`, one row per (notice, subscription). `caseId` narrows to one case, `types` to some notice types (default: all that buzz the phone).
 */
export function noticePushStmt(
  db: Db,
  o: { now: number; actor?: string; recipient?: string; caseId?: string; types?: readonly string[] },
): BatchItem<'sqlite'> {
  return db.all(noticePushSql(o));
}

function noticePushSql(o: { now: number; actor?: string; recipient?: string; caseId?: string; types?: readonly string[] }): SQL {
  const conditions: SQL[] = [sql`n.created_at = ${o.now}`, sql`n.type in (${sqlValues(o.types ?? PUSH_NOTICE_TYPES)})`];
  if (o.actor !== undefined) conditions.push(sql`n.actor_id = ${o.actor}`);
  if (o.recipient !== undefined) conditions.push(sql`n.user_id = ${o.recipient}`);
  if (o.caseId !== undefined) conditions.push(sql`json_extract(n.data, '$.teamCaseId') = ${o.caseId}`);
  // Driven from the subscriptions of the receiver when it is known (a dentist with no phone registered costs one index probe).
  return sql`select n.type as type, json_extract(n.data, '$.teamCaseId') as team_case_id, json_extract(n.data, '$.fromName') as from_name,
      json_extract(n.data, '$.kind') as kind, json_extract(n.data, '$.stageId') as stage_id, ${COLUMNS}
    from notifications n join push_subscriptions s on s.user_id = n.user_id
    where ${sql.join(conditions, sql` and `)} and ${usable(o.now)}`;
}

/**
 * The pushes of a new COMMENT. The owner wants EVERY comment on the phone, but the bell notice of an ordinary comment is written at most once an hour per person
 * while unread, so this statement does not read notices for them: it reads the lead and the active members (never the author, never anybody who was mentioned,
 * they get the mention) joined to their subscriptions, as `shared_activity` with kind `comment`. The mentioned people come from the `shared_mention` notices this
 * very batch wrote. Put it LAST in the batch, and use its rows only when the entry was really written (not a retry of an entry that existed).
 */
export function commentPushStmt(db: Db, o: { now: number; me: string; caseId: string; entryId: string; mentionIds: string }): BatchItem<'sqlite'> {
  const mentions = noticePushSql({ now: o.now, actor: o.me, caseId: o.caseId, types: ['shared_mention'] });
  return db.all(sql`${mentions}
    union all
    select 'shared_activity' as type, c.id as team_case_id, a.name as from_name, 'comment' as kind, null as stage_id, ${COLUMNS}
    from team_cases c
    join users a on a.id = ${o.me}
    join (select cc.lead_id as user_id from team_cases cc where cc.id = ${o.caseId}
          union select tm.user_id from team_members tm where tm.team_case_id = ${o.caseId} and tm.removed_at is null) r on r.user_id <> ${o.me}
    join push_subscriptions s on s.user_id = r.user_id
    where c.id = ${o.caseId}
      and exists (select 1 from team_entries te where te.team_case_id = c.id and te.id = ${o.entryId} and te.author_id = ${o.me})
      and r.user_id not in (select mj.value from json_each(${o.mentionIds}) mj)
      and ${usable(o.now)}`);
}

/** The rows of a probe statement of a batch result. */
export const pushRowsOf = (entry: unknown): PushRow[] => rowsOfBatchEntry(entry);

// ---------------------------------------------------------------- rows -> sends

export interface PushJob {
  subscriptionId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failedBefore: boolean;
  payload: PushPayload;
}

const textOrUndefined = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** Rows -> validated jobs. A row that does not fit the contract is dropped; the same subscription gets one push per (type, case). */
export function jobsFromRows(rows: readonly PushRow[]): PushJob[] {
  const seen = new Set<string>();
  const jobs: PushJob[] = [];
  for (const row of rows) {
    const kind = textOrUndefined(row.kind);
    const stageId = textOrUndefined(row.stage_id);
    const candidate = {
      type: row.type,
      teamCaseId: row.team_case_id,
      fromName: typeof row.from_name === 'string' ? row.from_name.slice(0, 120) : '',
      ...(row.type === 'shared_activity' && kind !== undefined ? { kind } : {}),
      ...(row.type === 'shared_mention' && stageId !== undefined ? { stageId } : {}),
      lang: row.lang,
    };
    const parsed = pushPayloadSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const key = `${String(row.sub_id)}|${parsed.data.type}|${parsed.data.teamCaseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    jobs.push({
      subscriptionId: String(row.sub_id),
      endpoint: String(row.endpoint),
      p256dh: String(row.p256dh),
      auth: String(row.auth),
      failedBefore: row.failed_at !== null && row.failed_at !== undefined && num(row.failed_at) > 0,
      payload: parsed.data,
    });
  }
  return jobs;
}

export interface PushRuntime {
  db: Db;
  config: AppDeps['config'];
  fetch: typeof fetch;
  now: () => number;
  allowPrivateEndpoints?: boolean;
}

/**
 * Send the pushes of a finished request. NEVER throws and never logs an endpoint, a key or a name (only a count / the kind of failure).
 * A `gone` answer (the phone forgot the subscription) deletes the row; a failed send marks it (`failed_at`) so a dead subscription stops being tried after two
 * weeks; a success clears that mark. This housekeeping is one batch and best effort.
 */
export async function deliverPushes(rt: PushRuntime, rows: readonly PushRow[]): Promise<void> {
  try {
    const jobs = jobsFromRows(rows).slice(0, PUSH_SEND_MAX);
    if (jobs.length === 0) return;
    const now = rt.now();
    const vapid = await ensureVapid(rt.db, now);
    const subject = vapidSubject(rt.config);
    const deps = { fetch: rt.fetch, vapid, subject, now: rt.now, allowPrivateEndpoints: rt.allowPrivateEndpoints };
    const outcomes: ('sent' | 'gone' | 'failed')[] = [];
    for (let i = 0; i < jobs.length; i += PUSH_CONCURRENCY) {
      const slice = jobs.slice(i, i + PUSH_CONCURRENCY);
      outcomes.push(...(await Promise.all(slice.map((job) => sendPush(job, job.payload, deps)))));
    }
    const gone: string[] = [];
    const failed: string[] = [];
    const recovered: string[] = [];
    jobs.forEach((job, i) => {
      if (outcomes[i] === 'gone') gone.push(job.subscriptionId);
      else if (outcomes[i] === 'failed' && !job.failedBefore) failed.push(job.subscriptionId);
      else if (outcomes[i] === 'sent' && job.failedBefore) recovered.push(job.subscriptionId);
    });
    const items: BatchItem<'sqlite'>[] = [];
    if (gone.length > 0) items.push(rt.db.run(sql`delete from push_subscriptions where id in (${sqlValues(gone)})`));
    if (failed.length > 0) items.push(rt.db.run(sql`update push_subscriptions set failed_at = ${now} where failed_at is null and id in (${sqlValues(failed)})`));
    if (recovered.length > 0) items.push(rt.db.run(sql`update push_subscriptions set failed_at = null where id in (${sqlValues(recovered)})`));
    if (items.length > 0) await rt.db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  } catch (err) {
    console.error('[push] the notifications could not be sent:', err instanceof Error ? err.name : 'unknown error');
  }
}

// ---------------------------------------------------------------- the hook the routes use

/**
 * The function a route calls with the rows its batch returned. It starts the sends and returns at once: on a Worker the work is handed to `ctx.waitUntil`
 * (the isolate stays alive until it is done, the answer is not held up), on Node it simply runs on (the process stays up) and its own errors are caught.
 * `deps.defer` replaces both (tests await the task through it).
 */
export function createPushDispatcher(deps: AppDeps): (c: Context, rows: readonly PushRow[]) => void {
  const rt: PushRuntime = {
    db: deps.db,
    config: deps.config,
    fetch: (input, init) => (deps.fetch ?? fetch)(input, init),
    now: deps.now,
    allowPrivateEndpoints: deps.allowPrivatePushEndpoints,
  };
  return (c, rows) => {
    if (rows.length === 0) return;
    const task = deliverPushes(rt, rows);
    if (deps.defer) {
      deps.defer(task);
      return;
    }
    try {
      c.executionCtx.waitUntil(task);
    } catch {
      // No ExecutionContext (Node, tests): the promise simply runs on. `deliverPushes` never rejects.
    }
  };
}
