import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { guard, guardExists, runAtomic, type BatchItem } from '../db/atomic.js';
import { plans, quotaLedger, subscriptions } from '../db/schema.js';
import { allowanceWindow } from '../lib/period.js';
import { auditStmt } from './audit.js';
import { entitlementOf, type Entitlement } from './entitlement.js';
import { notificationStmt } from './notifications.js';
import type { AppSettings } from './settings.js';
import { getQueuedSubscriptions, readSubscriptionsFingerprint, subscriptionsFingerprintSql, type SubscriptionWithPlan } from './subscriptions.js';

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * A renewal that is already PAID and waiting in the queue (status 'scheduled') starts the moment the current plan's cases run out, instead of
 * waiting for the period to end. Same "used up" definition as the early renewal at approval (`planCasesUsedUp`: this month's cases of a monthly
 * plan, or the whole yearly pool; never an unlimited plan, never a yearly subscription from before pools, and not while a long tail of extra
 * days still brings a fresh allowance).
 *
 * Called by the charge (`POST /v1/charges`) when its batch found "plan cases used up and a renewal waits" and wrote nothing, so the case is
 * charged from the NEW subscription (source 'plan'), never from a pack or the wallet. The caller has just read `current` (the subscription in force)
 * and the probe inside its own batch has just seen the cases all used, so this reads only the queue and the fingerprint, then ONE guarded batch:
 *   - the current subscription ends now ('cancelled', reason 'renewed_early');
 *   - the first queued one becomes active now with a FULL fresh period (it keeps its length and its pool snapshot);
 *   - the queued ones behind it are re-chained one after the other (they keep their lengths);
 *   - an audit row (no staff actor: the system did it) and a notice for the dentist.
 * Guards, in the same batch: the dentist's subscriptions are exactly as read, the allowance limit is unchanged, and the cases are still all used.
 * If any guard trips, NOTHING is written and `null` is returned: someone else changed the dentist's subscriptions at the same moment (an approval,
 * a console action, another charge that started the same renewal first). The caller then starts again from the new state, so two simultaneous
 * charges can never start two renewals, and a charge never skips the allowance.
 *
 * Returns the entitlement of the renewal that is now in force (built from the rows we just wrote, no further read), or null.
 */
export async function startQueuedNow(
  db: Db,
  userId: string,
  now: number,
  current: SubscriptionWithPlan,
  settings: AppSettings,
  trialLimit: number,
): Promise<Entitlement | null> {
  const [next, ...behind] = await getQueuedSubscriptions(db, userId, now);
  if (!next) return null;
  const window = allowanceWindow(current.sub, current.plan.casesPerMonth, now);
  if (window.limit === null) return null;

  const seen = await readSubscriptionsFingerprint(db, userId);
  const at = new Date(now);
  const nextLength = next.sub.endsAt.getTime() - next.sub.startsAt.getTime();
  const nextEnd = now + nextLength;

  const items: BatchItem<'sqlite'>[] = [
    // The dentist's subscriptions are exactly as we read them (nobody approved, cancelled, extended or started anything in between).
    guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`),
    // The subscription we ended is the one the caller read (the fingerprint only knows dates and statuses, not which row is "in force").
    guardExists(db, sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${current.sub.id} and ${subscriptions.endsAt} = ${current.sub.endsAt.getTime()}`),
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
    db.update(subscriptions).set({ status: 'cancelled', endsAt: at, endedReason: 'renewed_early', updatedAt: at }).where(eq(subscriptions.id, current.sub.id)),
    db.update(subscriptions).set({ status: 'active', startsAt: at, endsAt: new Date(nextEnd), updatedAt: at }).where(eq(subscriptions.id, next.sub.id)),
  ];
  // Renewals that were waiting behind it keep their length and now follow it.
  let cursor = nextEnd;
  for (const q of behind) {
    const length = q.sub.endsAt.getTime() - q.sub.startsAt.getTime();
    items.push(db.update(subscriptions).set({ startsAt: new Date(cursor), endsAt: new Date(cursor + length), updatedAt: at }).where(eq(subscriptions.id, q.sub.id)));
    cursor += length;
  }
  items.push(
    auditStmt(
      db,
      { actorId: null, now },
      'subscription.queued_started',
      { type: 'subscription', id: next.sub.id },
      { status: 'scheduled', startsAt: iso(next.sub.startsAt.getTime()), endsAt: iso(next.sub.endsAt.getTime()) },
      { status: 'active', startsAt: iso(now), endsAt: iso(nextEnd) },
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
        startsAt: iso(now),
        endsAt: iso(nextEnd),
        extraDays: 0,
        scheduled: false,
        renewedEarly: true,
        startedFromQueue: true,
        monthlyCases: next.plan.casesPerMonth,
        poolCases: next.sub.poolCases,
      },
      now,
    ),
  );
  if (!(await runAtomic(db, items))) return null;
  // What is in force now, built from the rows we just wrote: the charge goes on from here without reading it back.
  return entitlementOf({ sub: { ...next.sub, status: 'active', startsAt: at, endsAt: new Date(nextEnd) }, plan: next.plan }, settings, trialLimit, now);
}
