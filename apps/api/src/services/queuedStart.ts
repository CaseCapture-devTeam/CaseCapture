import { movedEnd } from '../lib/billingMath.js';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { guard, guardExists, selectBatch, type BatchItem } from '../db/atomic.js';
import { plans, quotaLedger, subscriptions } from '../db/schema.js';
import { allowanceWindow, type AllowanceSub } from '../lib/period.js';
import { auditStmt } from './audit.js';
import type { RetryClock } from '../lib/clock.js';
import { entitlementOf, getEntitlementDetail, type Entitlement } from './entitlement.js';
import { canStartQueuedRenewal, queuedStartDeferSql } from './quota.js';
import { notificationStmt } from './notifications.js';
import { noticePushStmt, runAtomicPush } from './pushNotify.js';
import type { AppSettings } from './settings.js';
import { getQueuedSubscriptions, planCasesStartedBefore, subscriptionsFingerprintSql, type SubscriptionWithPlan } from './subscriptions.js';
import { emitNudge } from './live.js';

const iso = (ms: number) => new Date(ms).toISOString();

/** The renewal that is in force after `startQueuedNow`. */
export interface StartedRenewal {
  /** The entitlement of the renewal, built from the rows that were just written (no further read). */
  ent: Entitlement;
  /** The renewal as it is now (active, starting at `at`). */
  current: SubscriptionWithPlan;
  /**
   * When it started (ms). Never earlier than the request's own clock, and always LATER than every plan case already counted: a case counted a
   * moment before (by this request or another one with a slightly later clock) belongs to the plan that just ended and must not count again in the
   * renewal's fresh allowance. Whatever is charged next in the same request is charged at this moment or later.
   */
  at: number;
}

/**
 * A renewal that is already PAID and waiting in the queue (status 'scheduled') starts the moment the current plan's cases run out, instead of
 * waiting for the period to end. Same "used up" definition as the early renewal at approval (`planCasesUsedUp`: this month's cases of a monthly
 * plan, or the whole yearly pool; never an unlimited plan, never a yearly subscription from before pools, and not while a long tail of extra
 * days still brings a fresh allowance).
 *
 * Called by the charge and by sync when the batch that took a case found "plan cases all used AND a renewal waits" (the case that took the LAST plan
 * case, or one that found the plan already gone and wrote nothing). The caller has just read `current` (the subscription in force) and the probe inside
 * its own batch has just seen the cases all used, so this reads only the fingerprint, the newest plan case and the queue, then ONE guarded batch:
 *   - the current subscription ends at the start of the renewal ('cancelled', reason 'renewed_early');
 *   - the first queued one becomes active with a FULL fresh period (it keeps its length and its pool snapshot);
 *   - the queued ones behind it are re-chained one after the other (they keep their lengths);
 *   - an audit row (no staff actor: the system did it) and a notice for the dentist.
 * The reads are in this order on purpose: the fingerprint of the dentist's subscriptions FIRST, then the queue. A change that lands before the fingerprint is
 * seen by the queue read, one that lands after it is caught by the fingerprint guard; whichever gap it falls in, nothing is written on a stale picture.
 * Guards, in the same batch: the dentist's subscriptions are exactly as read, the subscription we end is the one the caller read and still runs, the one we
 * start is still waiting with the dates we read, the allowance limit is unchanged, the cases are still all used, and no plan case was counted at or after
 * the moment the renewal starts. If any guard trips, NOTHING is written and `null` is returned: someone else changed the dentist's subscriptions at the same
 * moment (an approval, a console action, another request that started the same renewal first). The caller then starts again from the new state, so two
 * simultaneous requests can never start two renewals, and a charge never skips the allowance.
 */
export async function startQueuedNow(
  db: Db,
  userId: string,
  now: number,
  current: SubscriptionWithPlan,
  settings: AppSettings,
  trialLimit: number,
): Promise<StartedRenewal | null> {
  // One call for both: the fingerprint of the dentist's subscriptions (read BEFORE the queue) and the newest plan case counted so far.
  const [fingerprintRows, newestRows] = await selectBatch(db, [
    sql`select ${subscriptionsFingerprintSql(userId)} as fp`,
    sql`select max(${quotaLedger.countedAt}) as newest from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${quotaLedger.source} = 'plan'`,
  ]);
  const seen = String(fingerprintRows?.[0]?.fp ?? '');
  const newest = Number(newestRows?.[0]?.newest ?? 0);

  const [next, ...behind] = await getQueuedSubscriptions(db, userId, now);
  if (!next) return null;
  const window = allowanceWindow(current.sub as AllowanceSub, current.plan.casesPerMonth, now);
  if (window.limit === null) return null;

  const startMs = Math.max(now, newest + 1);
  const at = new Date(startMs);
  const nextEnd = movedEnd(next.sub.startsAt.getTime(), next.sub.endsAt.getTime(), startMs);

  const items: BatchItem<'sqlite'>[] = [
    // The dentist's subscriptions are exactly as we read them (nobody approved, cancelled, extended or started anything since).
    guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`),
    // The subscription we end is the one the caller read, and it still runs (the fingerprint only knows dates and statuses, not which row is "in force").
    guardExists(
      db,
      sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${current.sub.id} and ${subscriptions.status} in ('active', 'scheduled') and ${subscriptions.endsAt} = ${current.sub.endsAt.getTime()}`,
    ),
    // The one we start is still waiting, with the dates we read (a refund or a move since would otherwise bring it back to life or leave a hole).
    guardExists(
      db,
      sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${next.sub.id} and ${subscriptions.status} = 'scheduled' and ${subscriptions.startsAt} = ${next.sub.startsAt.getTime()} and ${subscriptions.endsAt} = ${next.sub.endsAt.getTime()}`,
    ),
    // The limit we decided on is still the limit (the owner did not edit the plan; a pool is the subscription's own number).
    window.pooled
      ? guardExists(
          db,
          sql`select 1 from ${subscriptions} s join ${plans} p on p.id = s.plan_id where s.id = ${current.sub.id} and s.pool_cases is ${window.limit} and p.cases_per_month is not null`,
        )
      : guard(db, sql`(select ${plans.casesPerMonth} from ${plans} where ${plans.id} = ${current.plan.id}) is ${window.limit}`),
    // The cases are still all used up.
    guard(
      db,
      sql`(select count(*) from ${quotaLedger} where ${quotaLedger.userId} = ${userId} and ${quotaLedger.source} = 'plan' and ${quotaLedger.countedAt} >= ${window.start} and ${quotaLedger.countedAt} < ${window.end}) >= ${window.limit}`,
    ),
    // No plan case was counted at or after the moment the renewal starts (it would count again in the renewal's fresh allowance).
    planCasesStartedBefore(db, userId, startMs),
    db.update(subscriptions).set({ status: 'cancelled', endsAt: at, endedReason: 'renewed_early', updatedAt: at }).where(eq(subscriptions.id, current.sub.id)),
    db.update(subscriptions).set({ status: 'active', startsAt: at, endsAt: new Date(nextEnd), updatedAt: at }).where(and(eq(subscriptions.id, next.sub.id), eq(subscriptions.status, 'scheduled'))),
  ];
  // Renewals that were waiting behind it keep their length and now follow it.
  let cursor = nextEnd;
  for (const q of behind) {
    const end = movedEnd(q.sub.startsAt.getTime(), q.sub.endsAt.getTime(), cursor);
    items.push(db.update(subscriptions).set({ startsAt: new Date(cursor), endsAt: new Date(end), updatedAt: at }).where(eq(subscriptions.id, q.sub.id)));
    cursor = end;
  }
  items.push(
    auditStmt(
      db,
      { actorId: null, now: startMs },
      'subscription.queued_started',
      { type: 'subscription', id: next.sub.id },
      { status: 'scheduled', startsAt: iso(next.sub.startsAt.getTime()), endsAt: iso(next.sub.endsAt.getTime()) },
      { status: 'active', startsAt: iso(startMs), endsAt: iso(nextEnd) },
      { userId, reason: 'cases_used_up', planCode: next.plan.code, billing: next.sub.billing, poolCases: next.sub.poolCases, replacedSubscriptionId: current.sub.id, limit: window.limit },
    ),
    // The same notice an approval writes when a paid renewal starts now ("Your new year started with 180 cases").
    notificationStmt(
      db,
      userId,
      'payment_approved',
      {
        ...(next.sub.sourceRequestId ? { requestId: next.sub.sourceRequestId } : {}),
        kind: 'plan',
        name: { en: next.plan.nameEn, ar: next.plan.nameAr },
        planCode: next.plan.code,
        billing: next.sub.billing,
        amount: next.sub.pricePaid,
        startsAt: iso(startMs),
        endsAt: iso(nextEnd),
        extraDays: 0,
        scheduled: false,
        renewedEarly: true,
        startedFromQueue: true,
        // WHY it started now (not on its date) and WHEN it was paid, so the app can say "your renewal, paid on ..., started today because your cases ran out".
        // `paidAt` is the moment the approved renewal was written (the row's own createdAt, already read: no extra query on the charge / sync path).
        startedBecause: 'cases_used_up',
        paidAt: iso(next.sub.createdAt.getTime()),
        monthlyCases: next.plan.casesPerMonth,
        poolCases: next.sub.poolCases,
      },
      startMs,
    ),
  );
  // The phone notice of the renewal that just started rides in the same batch (type only: no plan, no dates), see pushNotify.ts.
  if (!(await runAtomicPush(db, items, noticePushStmt(db, { now: startMs, recipient: userId, types: ['payment_approved'] })))) return null;
  emitNudge(userId, 'licence');
  // What is in force now, built from the rows we just wrote: the caller goes on from here without reading it back.
  const started: SubscriptionWithPlan = { sub: { ...next.sub, status: 'active', startsAt: at, endsAt: new Date(nextEnd), updatedAt: at }, plan: next.plan };
  return { ent: entitlementOf(started, settings, trialLimit, startMs), current: started, at: startMs };
}

/**
 * The charge that took the plan's LAST case has just committed, and a paid renewal waits: start it, and see to it that it IS started. The first try uses the
 * subscription the caller read; when a guard trips (the owner extended the plan, an approval moved the queue, a second request got there at the same moment) the
 * state is read again, and while the plan is still used up with a renewal waiting the start is tried again, up to three times in all. The device never asks
 * for a case again once its licence card says "0 left" (no wallet, no pack), so a renewal left queued here would wait for its date with nothing left to use.
 * Returns the renewal that is now in force, or null when nothing was started (nothing waits any more, or the cases are not all used any more).
 */
export async function startRenewalAfterLastCase(
  db: Db,
  userId: string,
  from: { now: number; current: SubscriptionWithPlan; trialLimit: number },
  settings: AppSettings,
  time: RetryClock,
): Promise<StartedRenewal | null> {
  let { now, current, trialLimit } = from;
  for (let attempt = 0; attempt < 3; attempt++) {
    const started = await startQueuedNow(db, userId, now, current, settings, trialLimit);
    if (started) return started;
    // Somebody changed the subscriptions under us: look again from what is in force now, and go on only while the plan is used up with a renewal waiting.
    now = time.next();
    const fresh = await getEntitlementDetail(db, userId, now, settings);
    if (!fresh.current || !canStartQueuedRenewal(fresh.ent)) return null;
    const waiting = await db.all(sql`select 1 as exhausted where ${queuedStartDeferSql(userId, fresh.ent, now)}`);
    if (waiting.length === 0) return null;
    current = fresh.current;
    trialLimit = fresh.ent.trialLimit;
  }
  return null;
}
