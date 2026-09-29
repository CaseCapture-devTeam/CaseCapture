import { desc, eq, sql } from 'drizzle-orm';
import type { TimelineItemDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/tx.js';
import { adminAuditLog, authEvents, bonusCredits, paymentRequests, plans, subscriptions, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { isoSql, num } from './adminOverview.js';

interface Entry extends TimelineItemDto {
  /** Stable tie-breaker for entries with the same timestamp. */
  key: string;
  ms: number;
}

const encode = (e: Entry) => Buffer.from(JSON.stringify([e.ms, e.key])).toString('base64url');

function decode(cursor: string): { ms: number; key: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(parsed) && typeof parsed[0] === 'number' && typeof parsed[1] === 'string') return { ms: parsed[0], key: parsed[1] };
  } catch {
    // fall through
  }
  throw new ApiError(422, 'invalid_cursor', 'The cursor is not valid.');
}

const entry = (at: Date | string, key: string, source: string, kind: string, data: Record<string, unknown> = {}, count = 1): Entry => {
  const date = typeof at === 'string' ? new Date(at) : at;
  return { at: date.toISOString(), ms: date.getTime(), key, source, kind, count, data };
};

/**
 * One dentist's history, newest first: sign-ins, usage (summarised per day), payments, subscriptions, bonus cases and
 * staff actions on the account. Merged from several tables; paged with an opaque cursor.
 */
export async function getTimeline(db: Db, userId: string, now: number, opts: { cursor?: string; limit?: number } = {}): Promise<{ items: TimelineItemDto[]; nextCursor: string | null }> {
  void now;
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const cursor = opts.cursor ? decode(opts.cursor) : undefined;
  const upTo = cursor ? new Date(cursor.ms).toISOString() : null;
  const entries: Entry[] = [];

  // 1. sign-ins (token refreshes are noise and left out)
  const authRows = await db
    .select()
    .from(authEvents)
    .where(
      upTo
        ? sql`${authEvents.userId} = ${userId} and ${authEvents.type} <> 'refresh' and date_trunc('milliseconds', ${authEvents.createdAt}) <= ${upTo}::timestamptz`
        : sql`${authEvents.userId} = ${userId} and ${authEvents.type} <> 'refresh'`,
    )
    .orderBy(desc(authEvents.createdAt), desc(authEvents.id))
    .limit(limit + 1);
  for (const r of authRows) entries.push(entry(r.createdAt, `auth:${r.id}`, 'auth', r.type, { ip: r.ip, deviceLabel: r.deviceLabel }));

  // 2. anonymous usage, one line per day and event type
  const usageRows = await queryRows<{ type: string; day: string; n: unknown; last_at: string }>(
    db,
    sql`
      select type, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int as n, ${isoSql('max(occurred_at)')} as last_at
      from usage_events
      where user_id = ${userId}::uuid
      group by type, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD')
      ${upTo ? sql`having date_trunc('milliseconds', max(occurred_at)) <= ${upTo}::timestamptz` : sql``}
      order by max(occurred_at) desc
      limit ${limit + 1}`,
  );
  for (const r of usageRows) entries.push(entry(r.last_at, `usage:${r.day}:${r.type}`, 'usage', r.type, { day: r.day }, num(r.n)));

  // 3. payment requests (a dentist has few; load them all)
  const requestRows = await db
    .select({ r: paymentRequests, planCode: plans.code })
    .from(paymentRequests)
    .leftJoin(plans, eq(paymentRequests.planId, plans.id))
    .where(eq(paymentRequests.userId, userId))
    .orderBy(desc(paymentRequests.createdAt))
    .limit(200);
  for (const { r, planCode } of requestRows) {
    const data = { requestId: r.id, referenceCode: r.referenceCode, kind: r.kind, planCode, billing: r.billing, amount: r.amount, method: r.method };
    entries.push(entry(r.createdAt, `payment:${r.id}:submitted`, 'payment', 'payment_request.submitted', data));
    if (r.status === 'approved' || r.status === 'rejected') entries.push(entry(r.decidedAt ?? r.updatedAt, `payment:${r.id}:${r.status}`, 'payment', `payment_request.${r.status}`, data));
    if (r.status === 'cancelled') entries.push(entry(r.updatedAt, `payment:${r.id}:cancelled`, 'payment', 'payment_request.cancelled', data));
  }

  // 4. subscriptions
  const subRows = await db
    .select({ s: subscriptions, planCode: plans.code })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.createdAt))
    .limit(200);
  for (const { s, planCode } of subRows) {
    const data = { subscriptionId: s.id, planCode, billing: s.billing, source: s.source, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), pricePaid: s.pricePaid };
    entries.push(entry(s.createdAt, `sub:${s.id}:started`, 'subscription', 'subscription.started', data));
    if (s.status === 'cancelled') entries.push(entry(s.updatedAt, `sub:${s.id}:cancelled`, 'subscription', 'subscription.cancelled', { ...data, reason: s.endedReason }));
  }

  // 5. bonus cases (never expose the staff id inside the source string)
  const bonusRows = await db.select().from(bonusCredits).where(eq(bonusCredits.userId, userId)).orderBy(desc(bonusCredits.createdAt)).limit(200);
  for (const b of bonusRows) {
    entries.push(entry(b.createdAt, `bonus:${b.id}`, 'bonus', 'bonus.granted', { cases: b.cases, from: b.source.startsWith('admin:') ? 'admin' : b.source.startsWith('pack:') ? 'pack' : 'other' }));
  }

  // 6. what staff did to this account (including who opened the profile)
  const auditRows = await db
    .select({ log: adminAuditLog, actorName: users.name })
    .from(adminAuditLog)
    .leftJoin(users, eq(adminAuditLog.actorId, users.id))
    .where(
      upTo
        ? sql`${adminAuditLog.targetType} = 'user' and ${adminAuditLog.targetId} = ${userId} and date_trunc('milliseconds', ${adminAuditLog.createdAt}) <= ${upTo}::timestamptz`
        : sql`${adminAuditLog.targetType} = 'user' and ${adminAuditLog.targetId} = ${userId}`,
    )
    .orderBy(desc(adminAuditLog.createdAt), desc(adminAuditLog.id))
    .limit(limit + 1);
  for (const { log, actorName } of auditRows) entries.push(entry(log.createdAt, `audit:${log.id}`, 'audit', `audit:${log.action}`, { actorId: log.actorId, actorName }));

  entries.sort((a, b) => b.ms - a.ms || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  const visible = cursor ? entries.filter((e) => e.ms < cursor.ms || (e.ms === cursor.ms && e.key < cursor.key)) : entries;
  const page = visible.slice(0, limit);
  const items: TimelineItemDto[] = page.map(({ at, source, kind, count, data }) => ({ at, source, kind, count, data }));
  return { items, nextCursor: visible.length > limit ? encode(page[page.length - 1]!) : null };
}
