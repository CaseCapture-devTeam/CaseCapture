import { sql } from 'drizzle-orm';
import { rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import type { PushRuntime } from './pushNotify.js';
import { deliverPushes, noticePushStmt } from './pushNotify.js';

/**
 * "YOUR PLAN ENDS SOON": the daily pass (Cloudflare cron `0 7 * * *`, see `handleScheduled`) that writes one `subscription_expiring` notice for every ACTIVE
 * subscription that ends within the next `EXPIRY_NOTICE_DAYS` days and sends the phone notification for it. Nothing else writes this notice.
 *
 * ONE batch, ONE database call: the INSERT ... SELECT (the notices), then the push probe (the subscriptions of exactly those notices, found by `created_at = now`),
 * then a count. The SQL itself keeps the pass honest:
 *  - IDEMPOTENT: a notice is written only when the dentist has none for THIS subscription (`data.subscriptionId`), so a second run on the same day writes nothing and
 *    pushes nothing, and a renewal (a new subscription, a new id) is announced again when its own end comes near;
 *  - BOUNDED: at most `EXPIRY_NOTICE_MAX` notices per run, the soonest end first (the rest are written by the next daily run, still inside their 3 days);
 *  - TRUE: an account that is not active, or whose paid renewal is already waiting (a `scheduled` subscription), is not told the plan "ends soon".
 * The notice holds the subscription id and the end date only (what the bell wording at `describeNotification` reads): no plan name, no amount, no price.
 */
export const EXPIRY_NOTICE_DAYS = 3;
export const EXPIRY_NOTICE_MAX = 200;
const DAY_MS = 86_400_000;
/** A Worker may only make so many calls: the pushes of one pass are sent in slices of this many rows. */
const PUSH_SLICE = 60;

export interface ExpiryResult {
  /** Notices written by this run. */
  written: number;
  /** Phone notifications attempted (one per notice and registered device). */
  pushRows: number;
}

/** Never throws into the cron: the caller logs a failure. `rt.now` is the clock the pass uses (a fake one in tests). */
export async function runExpiryNotices(rt: PushRuntime, now: number = rt.now()): Promise<ExpiryResult> {
  const db = rt.db;
  const horizon = now + EXPIRY_NOTICE_DAYS * DAY_MS;
  const items: BatchItem<'sqlite'>[] = [
    // What already carries this very millisecond (only a re-run at the same instant can): the probe below finds notices by time, so those are not pushed twice.
    db.all(sql`select count(*) as n from notifications where type = 'subscription_expiring' and created_at = ${now}`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at)
      select lower(hex(randomblob(16))), s.user_id, 'subscription_expiring',
        json_object('subscriptionId', s.id, 'endsAt', strftime('%Y-%m-%dT%H:%M:%fZ', s.ends_at / 1000.0, 'unixepoch')), ${now}
      from subscriptions s
      where s.status = 'active' and s.ends_at > ${now} and s.ends_at <= ${horizon}
        and exists (select 1 from users u where u.id = s.user_id and u.status = 'active')
        and not exists (select 1 from subscriptions q where q.user_id = s.user_id and q.status = 'scheduled')
        and not exists (select 1 from notifications n where n.user_id = s.user_id and n.type = 'subscription_expiring' and json_extract(n.data, '$.subscriptionId') = s.id)
      order by s.ends_at, s.id
      limit ${EXPIRY_NOTICE_MAX}`),
    noticePushStmt(db, { now, types: ['subscription_expiring'] }),
    db.all(sql`select count(*) as n from notifications where type = 'subscription_expiring' and created_at = ${now}`),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const before = num(rowsOfBatchEntry(raw[0])[0]?.n);
  const written = num(rowsOfBatchEntry(raw[3])[0]?.n) - before;
  const rows = before > 0 ? [] : rowsOfBatchEntry(raw[2]);
  for (let i = 0; i < rows.length; i += PUSH_SLICE) await deliverPushes(rt, rows.slice(i, i + PUSH_SLICE));
  return { written, pushRows: rows.length };
}
