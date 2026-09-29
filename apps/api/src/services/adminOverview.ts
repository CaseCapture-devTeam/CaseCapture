import { sql } from 'drizzle-orm';
import type { AdminOverviewResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/tx.js';
import { DAY_MS } from '../lib/billingMath.js';

const ts = (ms: number) => sql`${new Date(ms).toISOString()}::timestamptz`;

/** Postgres numbers arrive as numbers or strings depending on the driver; normalise. */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/** SQL for "a timestamptz column as an ISO-8601 UTC string" (identical on both database drivers). */
export const isoSql = (column: string) => sql.raw(`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

function utcMonthStart(ms: number, offsetMonths = 0): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offsetMonths, 1);
}

/** Today's numbers at a glance. "Dentists" = accounts with role 'user'; times are UTC. */
export async function getOverview(db: Db, now: number): Promise<AdminOverviewResponse> {
  const d7 = now - 7 * DAY_MS;
  const d30 = now - 30 * DAY_MS;
  const h24 = now - DAY_MS;

  const [userStats] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        count(*)::int as total,
        count(*) filter (where u.created_at >= ${ts(d7)})::int as new7,
        count(*) filter (where u.created_at >= ${ts(d30)})::int as new30,
        count(*) filter (where u.last_login_at >= ${ts(d7)} or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${ts(d7)}))::int as active7,
        count(*) filter (where u.last_login_at >= ${ts(d30)} or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${ts(d30)}))::int as active30
      from users u
      where u.role = 'user'`,
  );

  const [paying] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select count(distinct s.user_id)::int as n
      from subscriptions s
      where s.status in ('active', 'scheduled') and s.starts_at <= ${ts(now)} and s.ends_at > ${ts(now)} and s.price_paid > 0`,
  );

  const thisMonth = utcMonthStart(now);
  const lastMonth = utcMonthStart(now, -1);
  const [revenue] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        coalesce(sum(amount) filter (where decided_at >= ${ts(thisMonth)}), 0)::float8 as this_month,
        coalesce(sum(amount) filter (where decided_at >= ${ts(lastMonth)} and decided_at < ${ts(thisMonth)}), 0)::float8 as last_month
      from payment_requests
      where status = 'approved' and decided_at >= ${ts(lastMonth)}`,
  );

  const [conversion] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        count(*)::int as registered,
        count(*) filter (where exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved' and r.kind = 'plan'))::int as converted
      from users u
      where u.role = 'user' and u.created_at >= ${ts(d30)}`,
  );

  const [pending] = await queryRows<Record<string, unknown>>(db, sql`select count(*)::int as n from payment_requests where status = 'pending'`);

  // Subscriptions running out within 7 days that have no renewal queued behind them.
  const [expiring] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select count(distinct s.user_id)::int as n
      from subscriptions s
      where s.status in ('active', 'scheduled') and s.starts_at <= ${ts(now)} and s.ends_at > ${ts(now)} and s.ends_at <= ${ts(now + 7 * DAY_MS)}
        and not exists (
          select 1 from subscriptions n
          where n.user_id = s.user_id and n.id <> s.id and n.status in ('active', 'scheduled') and n.ends_at > s.ends_at
        )`,
  );

  const [events] = await queryRows<Record<string, unknown>>(db, sql`select count(*)::int as n from usage_events where received_at >= ${ts(h24)}`);

  // Daily trend for the last 30 days, oldest first (UTC days, zeros included).
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const trendStart = todayStart - 29 * DAY_MS;
  const signups = await queryRows<{ d: string; n: unknown }>(
    db,
    sql`
      select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as d, count(*)::int as n
      from users where role = 'user' and created_at >= ${ts(trendStart)}
      group by 1`,
  );
  const exports = await queryRows<{ d: string; n: unknown }>(
    db,
    sql`
      select to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD') as d, count(*)::int as n
      from usage_events where type = 'case_exported' and occurred_at >= ${ts(trendStart)}
      group by 1`,
  );
  const signupByDay = new Map(signups.map((r) => [r.d, num(r.n)]));
  const exportByDay = new Map(exports.map((r) => [r.d, num(r.n)]));
  const trend = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(trendStart + i * DAY_MS).toISOString().slice(0, 10);
    return { date, signups: signupByDay.get(date) ?? 0, exports: exportByDay.get(date) ?? 0 };
  });

  const registered30 = num(conversion?.registered);
  const converted30 = num(conversion?.converted);
  return {
    users: {
      total: num(userStats?.total),
      new7: num(userStats?.new7),
      new30: num(userStats?.new30),
      active7: num(userStats?.active7),
      active30: num(userStats?.active30),
      paying: num(paying?.n),
    },
    revenue: { thisMonth: num(revenue?.this_month), lastMonth: num(revenue?.last_month) },
    conversion: { registered30, converted30, trialToPaid30d: registered30 > 0 ? converted30 / registered30 : null },
    pending: { requests: num(pending?.n) },
    expiring7: { count: num(expiring?.n) },
    sync: { events24h: num(events?.n) },
    trend,
  };
}
