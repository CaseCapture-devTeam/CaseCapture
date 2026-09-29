import { and, eq } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { AdminSubscriptionRowDto, AdminSubscriptionsResponse, BillingCycle, BulkApproveResult } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { lockUser, queryRows, runTx } from '../db/tx.js';
import { subscriptions } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import { audit, type AuditCtx } from './audit.js';
import { approveRequest, likePattern, type BillingDeps } from './billing.js';
import { isoSql, num } from './adminOverview.js';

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
  starts_at_iso: string;
  ends_at_iso: string;
  price_paid: unknown;
  extra_days: unknown;
  source: string;
  ended_reason: string | null;
}

function base(now: number): SQL {
  const at = sql`${new Date(now).toISOString()}::timestamptz`;
  return sql`
    with subs as (
      select
        s.id, s.user_id, u.name, u.email, u.phone, p.code as plan_code, p.name_en, p.name_ar, s.billing,
        s.starts_at, s.ends_at, s.created_at, s.price_paid, s.extra_days, s.source, s.ended_reason,
        ${isoSql('s.starts_at')} as starts_at_iso,
        ${isoSql('s.ends_at')} as ends_at_iso,
        -- The stored status is only tidied lazily, so work out what is really true right now.
        case
          when s.status in ('active', 'scheduled') and s.ends_at <= ${at} then 'expired'
          when s.status = 'scheduled' and s.starts_at <= ${at} then 'active'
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
    parts.push(sql`ends_at <= ${new Date(now + f.expiringWithinDays * DAY_MS).toISOString()}::timestamptz`);
  }
  if (f.q && f.q.trim()) {
    const like = likePattern(f.q);
    parts.push(sql`(name ilike ${like} or email ilike ${like} or phone ilike ${like})`);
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
  const [count] = await queryRows<{ n: unknown }>(db, sql`${b} select count(*)::int as n from subs ${w}`);
  const items: AdminSubscriptionRowDto[] = rows.slice(0, limit).map((r) => {
    const ends = Date.parse(r.ends_at_iso);
    return {
      id: r.id,
      user: { id: r.user_id, name: r.name, email: r.email, phone: r.phone },
      planCode: r.plan_code,
      planName: { en: r.name_en, ar: r.name_ar },
      billing: r.billing as BillingCycle,
      status: r.eff_status as AdminSubscriptionRowDto['status'],
      startsAt: r.starts_at_iso,
      endsAt: r.ends_at_iso,
      daysLeft: r.eff_status === 'active' ? Math.max(0, Math.ceil((ends - now) / DAY_MS)) : null,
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
  return runTx(db, async (tx) => {
    const [found] = await tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
    if (!found) throw new ApiError(404, 'not_found', 'Subscription not found.');
    await lockUser(tx, found.userId);
    const [sub] = await tx.select().from(subscriptions).where(and(eq(subscriptions.id, subscriptionId))).for('update');
    const at = ctx.now;
    if (!sub || (sub.status !== 'active' && sub.status !== 'scheduled') || sub.endsAt.getTime() <= at) {
      throw new ApiError(409, 'subscription_not_cancellable', 'Only a running or scheduled subscription can be cancelled.');
    }
    const endsAt = new Date(Math.max(sub.startsAt.getTime(), Math.min(at, sub.endsAt.getTime())));
    await tx.update(subscriptions).set({ status: 'cancelled', endsAt, endedReason: 'admin_cancelled', updatedAt: new Date(at) }).where(eq(subscriptions.id, sub.id));
    await audit(
      tx,
      ctx,
      'subscription.cancel',
      { type: 'subscription', id: sub.id },
      { status: sub.status, endsAt: sub.endsAt.toISOString() },
      { status: 'cancelled', endsAt: endsAt.toISOString() },
      { reason, userId: sub.userId },
    );
    return { id: sub.id, status: 'cancelled' as const, endsAt: endsAt.toISOString() };
  });
}

/** Approve several payment requests; each one is its own transaction, so one failure never blocks the others. */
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
