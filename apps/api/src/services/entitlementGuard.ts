import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { guardExists, guardMissing, type BatchItem } from '../db/atomic.js';
import { subscriptions } from '../db/schema.js';
import type { SubscriptionWithPlan } from './subscriptions.js';

/**
 * The first statement of a batch that charges a case from an entitlement read a moment earlier: the entitlement is still what it was read from.
 *  - On a plan (`current` = the subscription it came from): that subscription is still running ('active' or 'scheduled') and still ends when we read.
 *    Another request may have ended it in the meantime (it started the renewal that was waiting, an approval replaced it, the owner cancelled or
 *    extended it); the case must then be decided again from what is in force NOW, never against the plan that just ended (which would let it
 *    fall to a pack or the wallet while the dentist has a fresh month).
 *  - On the free trial (no `current`): no subscription of this dentist is marked 'active' and still to end after `now`. One that is was started by a
 *    request whose clock is a little ahead of ours, or by an approval at the same moment: the dentist is not on the trial any more.
 * A tripped guard writes nothing; the caller starts again (`optimistic`) from a fresh read.
 */
export function entitlementStillHolds(db: Db, userId: string, current: SubscriptionWithPlan | undefined, now: number): BatchItem<'sqlite'> {
  if (current) {
    return guardExists(
      db,
      sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${current.sub.id} and ${subscriptions.status} in ('active', 'scheduled') and ${subscriptions.endsAt} = ${current.sub.endsAt.getTime()}`,
    );
  }
  return guardMissing(db, sql`select 1 from ${subscriptions} where ${subscriptions.userId} = ${userId} and ${subscriptions.status} = 'active' and ${subscriptions.endsAt} > ${now}`);
}
