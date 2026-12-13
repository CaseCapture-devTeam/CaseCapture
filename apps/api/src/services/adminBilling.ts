import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { wallDaysUntil, type AdminSubscriptionRowDto, type AdminSubscriptionsResponse, type BillingCycle, type BulkApproveResult } from '@casecapture/shared';
import { REPORT_TIME_ZONE } from '../lib/localTime.js';
import type { Db } from '../db/client.js';
import { guardExists, optimistic, queryRows, RETRY, runAtomic } from '../db/atomic.js';
import { likeCi, likePattern, num } from '../db/sql.js';
import { subscriptions } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { approveRequest, type BillingDeps } from './billing.js';
import { emitNudge } from './live.js';

export interface SubscriptionListFilter {
  status?: 'active' | 'scheduled' | 'expired' | 'cancelled';
  plan?: string;
  expiringWithinDays?: number;
  q?: string;
  cursor?: string;
  limit?: number;
}

interface Row {
  id: string;
  user_id: string;
  name: string;
  email: string;
  phone: string;
  plan_code: string;
  name_en: string;
  name_ar: string;
  billing: string;
  eff_status: string;
  starts_at: number;
  ends_at: number;
  price_paid: unknown;
  extra_days: unknown;
  source: string;
  ended_reason: string | null;
}

function base(now: number): SQL {
  return sql`
    with subs as (
      select
        s.id, s.user_id, u.name, u.email, u.phone, p.code as plan_code, p.name_en, p.name_ar, s.billing,
        s.starts_at, s.ends_at, s.created_at, s.price_paid, s.extra_days, s.source, s.ended_reason,
        -- The stored status is only tidied lazily, so work out what is really true right now.
        case
          when s.status in ('active', 'scheduled') and s.ends_at <= ${now} then 'expired'
          when s.status = 'scheduled' and s.starts_at <= ${now} then 'active'
          else s.status
        end as eff_status
      from subscriptions s
      join users u on u.id = s.user_id
      join plans p on p.id = s.plan_id
    )`;
}

function where(f: SubscriptionListFilter, now: number): SQL {
  const parts: SQL[] = [];
  if (f.status) parts.push(sql`eff_status = ${f.status}`);
  if (f.plan) parts.push(sql`plan_code = ${f.plan}`);
  if (f.expiringWithinDays !== undefined) {
    parts.push(sql`eff_status = 'active'`);
    parts.push(sql`ends_at <= ${now + f.expiringWithinDays * DAY_MS}`);
  }
  if (f.q && f.q.trim()) {
    const like = likePattern(f.q);
    parts.push(sql`(${likeCi(sql.raw('name'), like)} or ${likeCi(sql.raw('email'), like)} or ${likeCi(sql.raw('phone'), like)})`);
  }
  return parts.length > 0 ? sql`where ${sql.join(parts, sql` and `)}` : sql``;
}

export async function listSubscriptions(db: Db, f: SubscriptionListFilter, now: number, maxLimit = 100): Promise<AdminSubscriptionsResponse> {
  const limit = Math.min(Math.max(f.limit ?? 25, 1), maxLimit);
  const offset = decodeOffsetCursor(f.cursor);
  const order = f.expiringWithinDays !== undefined ? sql`ends_at asc, id` : sql`created_at desc, id`;
  const b = base(now);
  const w = where(f, now);
  const rows = await queryRows<Row>(db, sql`${b} select * from subs ${w} order by ${order} limit ${limit + 1} offset ${offset}`);
  const [count] = await queryRows<{ n: unknown }>(db, sql`${b} select count(*) as n from subs ${w}`);
  const items: AdminSubscriptionRowDto[] = rows.slice(0, limit).map((r) => {
    const ends = Number(r.ends_at);
    return {
      id: r.id,
      user: { id: r.user_id, name: r.name, email: r.email, phone: r.phone },
      planCode: r.plan_code,
      planName: { en: r.name_en, ar: r.name_ar },
      billing: r.billing as BillingCycle,
      status: r.eff_status as AdminSubscriptionRowDto['status'],
      startsAt: new Date(Number(r.starts_at)).toISOString(),
      endsAt: new Date(ends).toISOString(),
      daysLeft: r.eff_status === 'active' ? Math.max(0, wallDaysUntil(now, ends, REPORT_TIME_ZONE)) : null,
      pricePaid: num(r.price_paid),
      extraDays: num(r.extra_days),
      source: r.source as 'payment' | 'admin',
      endedReason: r.ended_reason,
    };
  });
  return { items, total: num(count?.n), nextCursor: rows.length > limit ? encodeOffsetCursor(offset + limit) : null };
}

/** End a subscription now (or, if it has not started yet, cancel it before it starts). Queued renewals are left as they are. */
export async function cancelSubscription(db: Db, ctx: AuditCtx, subscriptionId: string, reason: string): Promise<{ id: string; status: 'cancelled'; endsAt: string }> {
  return optimistic(async () => {
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
    if (!sub) throw new ApiError(404, 'not_found', 'Subscription not found.');
    const at = ctx.now;
    if ((sub.status !== 'active' && sub.status !== 'scheduled') || sub.endsAt.getTime() <= at) {
      throw new ApiError(409, 'subscription_not_cancellable', 'Only a running or scheduled subscription can be cancelled.');
    }
    const endsAt = new Date(Math.max(sub.startsAt.getTime(), Math.min(at, sub.endsAt.getTime())));
    const done = await runAtomic(db, [
      // Still exactly as we read it (nobody cancelled, extended or expired it in between).
      guardExists(db, sql`select 1 from ${subscriptions} where ${subscriptions.id} = ${sub.id} and ${subscriptions.status} = ${sub.status} and ${subscriptions.endsAt} = ${sub.endsAt.getTime()}`),
      db.update(subscriptions).set({ status: 'cancelled', endsAt, endedReason: 'admin_cancelled', updatedAt: new Date(at) }).where(eq(subscriptions.id, sub.id)),
      auditStmt(
        db,
        ctx,
        'subscription.cancel',
        { type: 'subscription', id: sub.id },
        { status: sub.status, endsAt: sub.endsAt.toISOString() },
        { status: 'cancelled', endsAt: endsAt.toISOString() },
        { reason, userId: sub.userId },
      ),
    ]);
    if (!done) return RETRY;
    emitNudge(sub.userId, 'licence');
    return { id: sub.id, status: 'cancelled' as const, endsAt: endsAt.toISOString() };
  });
}

/** Approve several payment requests; each one is its own atomic change, so one failure never blocks the others. */
export async function bulkApprove(deps: BillingDeps, ctx: AuditCtx, ids: string[]): Promise<BulkApproveResult[]> {
  const results: BulkApproveResult[] = [];
  for (const id of [...new Set(ids)]) {
    try {
      await approveRequest(deps, ctx, id, { bulk: true });
      results.push({ id, ok: true });
    } catch (err) {
      if (err instanceof ApiError) results.push({ id, ok: false, error: err.code });
      else {
        console.error('Bulk approve failed for a request', err);
        results.push({ id, ok: false, error: 'internal_error' });
      }
    }
  }
  return results;
}
