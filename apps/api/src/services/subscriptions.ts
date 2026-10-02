import { and, asc, desc, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { SubscriptionDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { plans, subscriptions } from '../db/schema.js';

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;

export interface SubscriptionWithPlan {
  sub: SubscriptionRow;
  plan: PlanRow;
}

/**
 * A short text that changes whenever the set of a dentist's subscriptions changes (count, dates or statuses).
 * Flows that decide something from a dentist's subscriptions (approve a payment, give a plan, extend) read it first and
 * put `guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`)` at the start of their write batch: if anything changed
 * in between, the batch is rolled back and the flow starts again from fresh data.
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

async function loadSubscriptions(conn: Db, userId: string, where: ReturnType<typeof and>, order: 'asc' | 'desc' = 'asc', limit?: number): Promise<SubscriptionWithPlan[]> {
  const query = conn
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(and(eq(subscriptions.userId, userId), where))
    .orderBy(order === 'asc' ? asc(subscriptions.startsAt) : desc(subscriptions.startsAt));
  return limit ? query.limit(limit) : query;
}

/** The subscription in force at `now` (starts_at <= now < ends_at, status active|scheduled), or undefined = on the trial. */
export async function getCurrentSubscription(conn: Db, userId: string, now: number): Promise<SubscriptionWithPlan | undefined> {
  await settleSubscriptions(conn, userId, now);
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
