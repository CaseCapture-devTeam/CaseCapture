import { sql } from 'drizzle-orm';
import type { AdminOverviewResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { addCalendarDays, addDaysToDateOnly, startOfLocalDay } from '@casecapture/shared';
import { localDaySql, reportDay, reportMonthStart } from '../lib/localTime.js';
import { DAY_MS } from '../lib/billingMath.js';
import { getReferralKpi } from './referrals.js';

/** Every time column is integer milliseconds (UTC), so a timestamp is just a number. */
const ts = (ms: number) => sql`${ms}`;

/** Today's numbers at a glance. "Dentists" = accounts with role 'user'; "Today" and months are on Egypt's calendar (summer time included). */
export async function getOverview(db: Db, now: number): Promise<AdminOverviewResponse> {
  const d7 = now - 7 * DAY_MS;
  const d30 = now - 30 * DAY_MS;
  const h24 = now - DAY_MS;

  const [userStats] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        count(*) as total,
        coalesce(sum(case when u.created_at >= ${ts(d7)} then 1 else 0 end), 0) as new7,
        coalesce(sum(case when u.created_at >= ${ts(d30)} then 1 else 0 end), 0) as new30,
        coalesce(sum(case when u.last_login_at >= ${ts(d7)} or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${ts(d7)}) then 1 else 0 end), 0) as active7,
        coalesce(sum(case when u.last_login_at >= ${ts(d30)} or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${ts(d30)}) then 1 else 0 end), 0) as active30,
        -- where dentists first met us (sign-up source), all time and last 30 days; part of this same read, so no extra database call
        coalesce(sum(case when u.signup_source = 'share' then 1 else 0 end), 0) as src_share_total,
        coalesce(sum(case when u.signup_source = 'file' then 1 else 0 end), 0) as src_file_total,
        coalesce(sum(case when u.signup_source = 'share' and u.created_at >= ${ts(d30)} then 1 else 0 end), 0) as src_share30,
        coalesce(sum(case when u.signup_source = 'file' and u.created_at >= ${ts(d30)} then 1 else 0 end), 0) as src_file30
      from users u
      where u.role = 'user'`,
  );

  const [paying] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select count(distinct s.user_id) as n
      from subscriptions s
      where s.status in ('active', 'scheduled') and s.starts_at <= ${ts(now)} and s.ends_at > ${ts(now)} and s.price_paid > 0`,
  );

  const thisMonth = reportMonthStart(now);
  const lastMonth = reportMonthStart(now, -1);
  const [revenue] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        coalesce(sum(case when decided_at >= ${ts(thisMonth)} then amount else 0 end), 0) as this_month,
        coalesce(sum(case when decided_at >= ${ts(lastMonth)} and decided_at < ${ts(thisMonth)} then amount else 0 end), 0) as last_month
      from payment_requests
      where status = 'approved' and decided_at >= ${ts(lastMonth)}`,
  );

  const [conversion] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select
        count(*) as registered,
        coalesce(sum(case when exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved' and r.kind = 'plan') then 1 else 0 end), 0) as converted
      from users u
      where u.role = 'user' and u.created_at >= ${ts(d30)}`,
  );

  const [pending] = await queryRows<Record<string, unknown>>(db, sql`select count(*) as n from payment_requests where status = 'pending'`);

  // Subscriptions running out within 7 days that have no renewal queued behind them.
  const [expiring] = await queryRows<Record<string, unknown>>(
    db,
    sql`
      select count(distinct s.user_id) as n
      from subscriptions s
      where s.status in ('active', 'scheduled') and s.starts_at <= ${ts(now)} and s.ends_at > ${ts(now)} and s.ends_at <= ${ts(now + 7 * DAY_MS)}
        and not exists (
          select 1 from subscriptions n
          where n.user_id = s.user_id and n.id <> s.id and n.status in ('active', 'scheduled') and n.ends_at > s.ends_at
        )`,
  );

  const [events] = await queryRows<Record<string, unknown>>(db, sql`select count(*) as n from usage_events where received_at >= ${ts(h24)}`);

  // Daily trend for the last 30 days, oldest first (days on Egypt's calendar, zeros included).
  const todayStart = startOfLocalDay(now);
  const trendStart = addCalendarDays(todayStart, -29);
  const firstDay = reportDay(trendStart);
  const signups = await queryRows<{ d: string; n: unknown }>(
    db,
    sql`
      select ${localDaySql(sql.raw('created_at'), now)} as d, count(*) as n
      from users where role = 'user' and created_at >= ${ts(trendStart)}
      group by 1`,
  );
  const exports = await queryRows<{ d: string; n: unknown }>(
    db,
    sql`
      select ${localDaySql(sql.raw('occurred_at'), now)} as d, count(*) as n
      from usage_events where type = 'case_exported' and occurred_at >= ${ts(trendStart)}
      group by 1`,
  );
  const signupByDay = new Map(signups.map((r) => [r.d, num(r.n)]));
  const exportByDay = new Map(exports.map((r) => [r.d, num(r.n)]));
  const trend = Array.from({ length: 30 }, (_, i) => {
    const date = addDaysToDateOnly(firstDay, i);
    return { date, signups: signupByDay.get(date) ?? 0, exports: exportByDay.get(date) ?? 0 };
  });

  // Pay-as-you-go wallet: what was topped up this month, the credit held, and who reuses cases most.
  const [topups] = await queryRows<Record<string, unknown>>(
    db,
    sql`select coalesce(sum(coalesce(topup_amount, amount)), 0) as n from payment_requests where kind = 'topup' and status = 'approved' and decided_at >= ${ts(thisMonth)}`,
  );
  const [held] = await queryRows<Record<string, unknown>>(
    db,
    sql`select coalesce(sum(case when wallet_balance > 0 then wallet_balance else 0 end), 0) as held, coalesce(sum(case when wallet_balance < 0 then 1 else 0 end), 0) as negative from users where role = 'user'`,
  );
  const reuse = await queryRows<{ user_id: string; name: string; flags: unknown }>(
    db,
    sql`select q.user_id as user_id, u.name as name, count(*) as flags
      from quota_ledger q join users u on u.id = q.user_id
      where q.cycle > 1 and q.reason = 'photos_replaced'
      group by q.user_id, u.name order by flags desc, u.name limit 5`,
  );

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
    conversion: {
      registered30,
      converted30,
      trialToPaid30d: registered30 > 0 ? converted30 / registered30 : null,
      sources30: { share: num(userStats?.src_share30), file: num(userStats?.src_file30) },
      sourcesTotal: { share: num(userStats?.src_share_total), file: num(userStats?.src_file_total) },
    },
    pending: { requests: num(pending?.n) },
    expiring7: { count: num(expiring?.n) },
    sync: { events24h: num(events?.n) },
    trend,
    referrals: await getReferralKpi(db, thisMonth),
    wallet: {
      topupRevenueThisMonth: num(topups?.n),
      balanceHeld: num(held?.held),
      negativeBalances: num(held?.negative),
      topReuse: reuse.map((r) => ({ userId: r.user_id, name: r.name, flags: num(r.flags) })),
    },
  };
}
