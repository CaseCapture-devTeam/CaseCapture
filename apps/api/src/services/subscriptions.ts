import { and, asc, desc, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { SubscriptionDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guardMissing, type BatchItem } from '../db/atomic.js';
import { plans, quotaLedger, subscriptions } from '../db/schema.js';

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;

export interface SubscriptionWithPlan {
  sub: SubscriptionRow;
  plan: PlanRow;
}

/**
 * A short text that changes whenever the set of a dentist's subscriptions changes (count, dates or statuses).
 * Flows that decide something from a dentist's subscriptions (approve a payment, give a plan, extend, start a queued renewal) read it
 * BEFORE they read the subscriptions themselves (see `settleAndFingerprint`) and put `guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`)`
 * at the start of their write batch: if anything changed after that first read - also between two of their own reads - the batch is
 * rolled back and the flow starts again from fresh data. Reading it AFTER the subscriptions would hide a change that landed in between.
 */
export function subscriptionsFingerprintSql(userId: string): SQL {
  return sql`(select count(*) || ':' || coalesce(sum(${subscriptions.startsAt}), 0) || ':' || coalesce(sum(${subscriptions.endsAt}), 0) || ':' || coalesce(sum(case ${subscriptions.status} when 'active' then 1 when 'scheduled' then 3 when 'expired' then 7 else 11 end), 0) from ${subscriptions} where ${subscriptions.userId} = ${userId})`;
}

export async function readSubscriptionsFingerprint(conn: Db, userId: string): Promise<string> {
  const rows = await conn.all<{ fp: string }>(sql`select ${subscriptionsFingerprintSql(userId)} as fp`);
  return String(rows[0]?.fp ?? '');
}

/**
 * Keep statuses honest as time passes (lazy, no background job needed):
 * anything past its end becomes 'expired'; a queued ('scheduled') subscription whose start has arrived becomes 'active'.
 * "What is in force" is always decided by the dates, so this only tidies the stored status.
 */
export async function settleSubscriptions(conn: Db, userId: string, now: number): Promise<void> {
  const db = conn;
  const at = new Date(now);
  await db
    .update(subscriptions)
    .set({ status: 'expired', updatedAt: at })
    .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, ['active', 'scheduled']), lte(subscriptions.endsAt, at)));
  await db
    .update(subscriptions)
    .set({ status: 'active', updatedAt: at })
    .where(and(eq(subscriptions.userId, userId), eq(subscriptions.status, 'scheduled'), lte(subscriptions.startsAt, at)));
}

/**
 * The first step of every flow that decides from a dentist's subscriptions and then writes behind a fingerprint guard: tidy the stored statuses
 * (see `settleSubscriptions`, which changes the fingerprint when it has something to do), THEN read the fingerprint. Read the subscriptions after it,
 * with `{ settled: true }` so they are not settled a second time.
 * The same read also learns two things and returns `at`: the moment the flow decides at, which is `now` - but never earlier than either of them.
 *  - when the newest subscription that is already running began. A request whose clock is a little behind another one's (the other started a renewal
 *    stamped with its own, later, clock) must not decide as if that subscription did not exist yet: it would see "nothing in force" and start a second
 *    one on top of it;
 *  - the newest plan case counted, plus 1 ms. A subscription that starts at `at` must start AFTER every case the plan before it counted, or that case
 *    would count again in the new subscription's fresh allowance (`planCasesStartedBefore` is the matching guard for the write batch).
 */
export async function settleAndFingerprint(conn: Db, userId: string, now: number): Promise<{ seen: string; at: number }> {
  await settleSubscriptions(conn, userId, now);
  const rows = await conn.all<{ fp: string; running: number | null; newest: number | null }>(
    sql`select ${subscriptionsFingerprintSql(userId)} as fp,
      (select max(${subscriptions.startsAt}) from ${subscriptions} where ${subscriptions.userId} = ${userId} and ${subscriptions.status} = 'active') as running,
      (select max(${quotaLedger.countedAt}) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${quotaLedger.source} = 'plan') as newest`,
  );
  const newest = rows[0]?.newest;
  return { seen: String(rows[0]?.fp ?? ''), at: Math.max(now, Number(rows[0]?.running ?? 0), newest === null || newest === undefined ? 0 : Number(newest) + 1) };
}

/**
 * Batch guard for a write that starts a subscription at `at` (an upgrade, an early renewal, a plan given now, a queued renewal that starts): no plan
 * case was counted at or after `at`. One that was (a charge landed after we read) would count in the new subscription's allowance as well as in the old one;
 * a tripped guard writes nothing and the flow starts again, at a later moment.
 */
export function planCasesStartedBefore(db: Db, userId: string, at: number): BatchItem<'sqlite'> {
  return guardMissing(db, sql`select 1 from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${at}`);
}

async function loadSubscriptions(conn: Db, userId: string, where: ReturnType<typeof and>, order: 'asc' | 'desc' = 'asc', limit?: number): Promise<SubscriptionWithPlan[]> {
  const query = conn
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(and(eq(subscriptions.userId, userId), where))
    .orderBy(order === 'asc' ? asc(subscriptions.startsAt) : desc(subscriptions.startsAt));
  return limit ? query.limit(limit) : query;
}

/**
 * The subscription in force at `now` (starts_at <= now < ends_at, status active|scheduled), or undefined = on the trial.
 * `settled: true` = the caller has just run `settleAndFingerprint` for this `now`, so the statuses are already tidy.
 */
export async function getCurrentSubscription(conn: Db, userId: string, now: number, opts: { settled?: boolean } = {}): Promise<SubscriptionWithPlan | undefined> {
  if (!opts.settled) await settleSubscriptions(conn, userId, now);
  const at = new Date(now);
  const rows = await loadSubscriptions(
    conn,
    userId,
    and(inArray(subscriptions.status, ['active', 'scheduled']), lte(subscriptions.startsAt, at), gt(subscriptions.endsAt, at)),
    'desc',
    1,
  );
  return rows[0];
}

/** Queued subscriptions that have not started yet, in the order they will start. */
export async function getQueuedSubscriptions(conn: Db, userId: string, now: number): Promise<SubscriptionWithPlan[]> {
  return loadSubscriptions(conn, userId, and(eq(subscriptions.status, 'scheduled'), gt(subscriptions.startsAt, new Date(now))), 'asc');
}

/** Past subscriptions (expired or cancelled), newest first. */
export async function getSubscriptionHistory(conn: Db, userId: string, limit = 50): Promise<SubscriptionWithPlan[]> {
  return loadSubscriptions(conn, userId, inArray(subscriptions.status, ['expired', 'cancelled']), 'desc', limit);
}

export function toSubscriptionDto({ sub, plan }: SubscriptionWithPlan): SubscriptionDto {
  return {
    id: sub.id,
    planCode: plan.code,
    planName: { en: plan.nameEn, ar: plan.nameAr },
    billing: sub.billing as SubscriptionDto['billing'],
    status: sub.status as SubscriptionDto['status'],
    startsAt: sub.startsAt.toISOString(),
    endsAt: sub.endsAt.toISOString(),
    extraDays: sub.extraDays,
    pricePaid: sub.pricePaid,
    poolCases: sub.poolCases,
    endedReason: sub.endedReason,
  };
}
