import { and, asc, desc, eq, gt, inArray, lte } from 'drizzle-orm';
import type { SubscriptionDto } from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { plans, subscriptions } from '../db/schema.js';

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;

export interface SubscriptionWithPlan {
  sub: SubscriptionRow;
  plan: PlanRow;
}

/** Db and DbExecutor share the same query surface; a union of the two is not directly callable in TypeScript. */
function exec(conn: Db | DbExecutor): DbExecutor {
  return conn as DbExecutor;
}

/**
 * Keep statuses honest as time passes (lazy, no background job needed):
 * anything past its end becomes 'expired'; a queued ('scheduled') subscription whose start has arrived becomes 'active'.
 * "What is in force" is always decided by the dates, so this only tidies the stored status.
 */
export async function settleSubscriptions(conn: Db | DbExecutor, userId: string, now: number): Promise<void> {
  const db = exec(conn);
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

async function loadSubscriptions(conn: Db | DbExecutor, userId: string, where: ReturnType<typeof and>, order: 'asc' | 'desc' = 'asc', limit?: number): Promise<SubscriptionWithPlan[]> {
  const query = exec(conn)
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(and(eq(subscriptions.userId, userId), where))
    .orderBy(order === 'asc' ? asc(subscriptions.startsAt) : desc(subscriptions.startsAt));
  return limit ? query.limit(limit) : query;
}

/** The subscription in force at `now` (starts_at <= now < ends_at, status active|scheduled), or undefined = on the trial. */
export async function getCurrentSubscription(conn: Db | DbExecutor, userId: string, now: number): Promise<SubscriptionWithPlan | undefined> {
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
export async function getQueuedSubscriptions(conn: Db | DbExecutor, userId: string, now: number): Promise<SubscriptionWithPlan[]> {
  return loadSubscriptions(conn, userId, and(eq(subscriptions.status, 'scheduled'), gt(subscriptions.startsAt, new Date(now))), 'asc');
}

/** Past subscriptions (expired or cancelled), newest first. */
export async function getSubscriptionHistory(conn: Db | DbExecutor, userId: string, limit = 50): Promise<SubscriptionWithPlan[]> {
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
    endedReason: sub.endedReason,
  };
}
