import { sql } from 'drizzle-orm';
import {
  MARKETING_CHANNELS,
  MARKETING_SERIES_MONTHS,
  MARKETING_WEEKS,
  isMarketingChannel,
  type AdminMarketingResponse,
  type FinanceExpenseDto,
  type FinanceRateDto,
  type MarketingChannel,
  type MarketingChannelRow,
  type MarketingSeriesPoint,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { DAY_MS } from '../lib/billingMath.js';
import { weekIndex, weekStartDate, weekStartMs } from '../lib/insightsTime.js';
import { betaStartSql, localMonthSql, reportDay, reportMonthStart, weekSql } from '../lib/localTime.js';
import { expenseCountsIn, lastMonths, rateFor, usdToEgp } from './finance.js';
import { hasCreatedCaseSql, hasExportedSql } from './insightOpportunities.js';
import { shareFunnelSql, toShareFunnel } from './shareFunnel.js';

type Row = Record<string, unknown>;

/** The features that spread the product, counted inside the range. */
export const SPREAD_FEATURES = ['share_link', 'share_link_whatsapp', 'team_share', 'team_invite', 'patient_page_send', 'portfolio_publish', 'portfolio_link_copy', 'case_video_made', 'case_video_shared', 'sample_case_open', 'sample_case_export'] as const;

/** One label per dentist, the first rule that fits (the same order Insights uses, with team cases kept apart from invites). */
const CHANNEL_SQL = sql.raw(
  `case when u.signup_source = 'share' then 'share' when u.signup_source = 'file' then 'file' when u.signup_source = 'portfolio' then 'portfolio' when u.signup_source = 'team' then 'team' when u.signup_source = 'invite_step' or u.referred_by is not null then 'invite' else 'direct' end`,
);
/** Approved money of one dentist (a wallet top-up counts what was paid, like Finance). */
const MONEY_SQL = sql`(select coalesce(sum(case when r.kind = 'topup' then coalesce(r.topup_amount, r.amount) else r.amount end), 0) from payment_requests r where r.user_id = u.id and r.status = 'approved')`;
const PAID_AT = sql.raw('coalesce(decided_at, updated_at)');

const emptyCounts = (): Record<MarketingChannel, number> => Object.fromEntries(MARKETING_CHANNELS.map((c) => [c, 0])) as Record<MarketingChannel, number>;

function series(rows: Row[], keyOf: (r: Row) => string | null, keys: string[]): MarketingSeriesPoint[] {
  const by = new Map<string, Record<MarketingChannel, number>>(keys.map((k) => [k, emptyCounts()]));
  for (const r of rows) {
    const key = keyOf(r);
    const slot = key === null ? undefined : by.get(key);
    if (slot && isMarketingChannel(r.src)) slot[r.src] += num(r.n);
  }
  return keys.map((key) => ({ key, counts: by.get(key)! }));
}

const expenseOf = (r: Row): FinanceExpenseDto =>
  ({
    id: String(r.id),
    title: String(r.title),
    category: String(r.category),
    kind: r.kind as FinanceExpenseDto['kind'],
    amount: num(r.amount),
    currency: r.currency === 'USD' ? 'USD' : 'EGP',
    startsOn: String(r.starts_on),
    endsOn: r.ends_on === null || r.ends_on === undefined ? null : String(r.ends_on),
    note: null,
    channel: isMarketingChannel(r.channel) ? r.channel : null,
    source: 'owner',
    createdAt: '',
    updatedAt: '',
  }) satisfies FinanceExpenseDto;

/**
 * Everything the Marketing tab shows, from accounts, payments, expenses, anonymous usage events, share-visit counters and campaign counters only.
 * ONE database call: a single batch with every aggregate select (plus the owner's ticks and settings). "Dentists" = role 'user'.
 * The range is `months` whole months (Egypt's calendar) ending with the current one; costs are counted by those same months.
 */
export async function getMarketing(db: Db, now: number, ownerId: string, months: number): Promise<AdminMarketingResponse> {
  const since = reportMonthStart(now, -(months - 1));
  const dentist = sql`u.role = 'user'`;
  const d30 = now - 30 * DAY_MS;

  const currentWeek = weekIndex(now);
  const firstWeek = currentWeek - (MARKETING_WEEKS - 1);
  const weeksFrom = weekStartMs(firstWeek);
  const week = (column: string) => weekSql(sql.raw(column), now);
  const seriesFrom = reportMonthStart(now, -(MARKETING_SERIES_MONTHS - 1));
  const costMonths = lastMonths(now, months);
  const firstMonth = costMonths[0]!;
  const lastMonth = costMonths[costMonths.length - 1]!;
  const features = SPREAD_FEATURES.map((f) => `'${f}'`).join(', ');

  const firstPaid = sql`(select user_id, min(${PAID_AT}) as f from payment_requests where status = 'approved' group by user_id)`;

  const [totals, perChannel, weeklyRows, monthlyRows, viral, newPaying, paying, tasks, settings, exportRows, expenses, rates, untagged, campaigns, featureRows, shareRows, portfolios] = await selectBatch(db, [
    // 0 dentists now, and those who registered in the range
    sql`select count(*) as n, coalesce(sum(case when u.created_at >= ${since} then 1 else 0 end), 0) as fresh from users u where ${dentist}`,
    // 1 per channel, the dentists who registered in the range: each step on its own
    sql`select t.src as src, count(*) as signed, coalesce(sum(t.has_case), 0) as first_case, coalesce(sum(t.has_export), 0) as exported, coalesce(sum(t.paid), 0) as paid,
          coalesce(sum(t.paid30), 0) as paid30, coalesce(sum(t.active), 0) as active30, coalesce(sum(t.money), 0) as money
        from (
          select ${CHANNEL_SQL} as src,
            case when ${hasCreatedCaseSql('u')} or ${hasExportedSql('u')} then 1 else 0 end as has_case,
            case when ${hasExportedSql('u')} then 1 else 0 end as has_export,
            case when exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved') then 1 else 0 end as paid,
            case when exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved' and coalesce(r.decided_at, r.updated_at) <= u.created_at + ${30 * DAY_MS}) then 1 else 0 end as paid30,
            case when u.last_login_at >= ${d30} or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${d30}) then 1 else 0 end as active,
            ${MONEY_SQL} as money
          from users u where ${dentist} and u.created_at >= ${since} and u.created_at <= ${now}
        ) t group by 1`,
    // 2 sign-ups per week and channel (the last 12 weeks), 3 per month (the last 6)
    sql`select ${week('u.created_at')} as w, ${CHANNEL_SQL} as src, count(*) as n from users u where ${dentist} and u.created_at >= ${weeksFrom} and u.created_at <= ${now} group by 1, 2`,
    sql`select ${localMonthSql(sql.raw('u.created_at'), now)} as m, ${CHANNEL_SQL} as src, count(*) as n from users u where ${dentist} and u.created_at >= ${seriesFrom} and u.created_at <= ${now} group by 1, 2`,
    // 4 the viral cycle: new dentists, those a dentist brought (share medal, invite code, team case, stage invite), how many dentists brought them, and the base before the range
    sql`select count(*) as fresh,
          coalesce(sum(case when u.signup_share_owner is not null or u.referred_by is not null or u.signup_source in ('team', 'invite_step') then 1 else 0 end), 0) as brought,
          count(distinct coalesce(u.signup_share_owner, u.referred_by)) as sponsors,
          (select count(*) from users b where b.role = 'user' and b.created_at < ${since}) as base
        from users u where ${dentist} and u.created_at >= ${since} and u.created_at <= ${now}`,
    // 5 per channel, dentists whose FIRST payment fell in the range, and the money they have paid so far
    sql`select ${CHANNEL_SQL} as src, count(*) as n, coalesce(sum(${MONEY_SQL}), 0) as money
        from users u join ${firstPaid} p on p.user_id = u.id where ${dentist} and p.f >= ${since} and p.f <= ${now} group by 1`,
    // 6 paying dentists: ever, and since the owner's beta start (no start day = never counted)
    sql`select count(*) as ever,
          coalesce(sum(case when p.f >= coalesce((select ${betaStartSql(sql.raw('s.beta_start'), now)} from marketing_settings s where s.owner_id = ${ownerId}), 9223372036854775807) then 1 else 0 end), 0) as since_beta
        from users u join ${firstPaid} p on p.user_id = u.id where ${dentist}`,
    // 7 the owner's ticks, 8 the owner's settings
    sql`select task_id, done_at from marketing_tasks where owner_id = ${ownerId}`,
    sql`select beta_start, weekly_export_target from marketing_settings where owner_id = ${ownerId}`,
    // 9 cases exported per week
    sql`select ${week('e.occurred_at')} as w, count(*) as n from usage_events e join users u on u.id = e.user_id where ${dentist} and e.type = 'case_exported' and e.occurred_at >= ${weeksFrom} and e.occurred_at <= ${now} group by 1`,
    // 10 the expenses that name a channel and count in the range's months, 11 the exchange rates, 12 marketing money without a channel
    sql`select id, title, category, kind, amount, currency, starts_on, ends_on, channel from finance_expenses
        where channel is not null and starts_on <= ${lastMonth + '-31'} and (ends_on is null or ends_on >= ${firstMonth + '-01'})`,
    sql`select month, egp_per_usd from finance_rates order by month`,
    sql`select id, title, category, kind, amount, currency, starts_on, ends_on, channel from finance_expenses
        where channel is null and category = 'marketing' and starts_on <= ${lastMonth + '-31'} and (ends_on is null or ends_on >= ${firstMonth + '-01'})`,
    // 13 campaigns: e-mail sent, WhatsApp lists contacted, in-app messages delivered / seen / clicked (e-mail opens and clicks are not recorded)
    sql`select
          (select count(distinct d.campaign_id) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind = 'email' and d.sent_at >= ${since} and d.sent_at <= ${now}) as email_campaigns,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind = 'email' and d.sent_at >= ${since} and d.sent_at <= ${now}) as email_sent,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind = 'email' and d.failed_at >= ${since} and d.failed_at <= ${now}) as email_failed,
          (select count(distinct d.campaign_id) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind = 'whatsapp' and d.contacted_at >= ${since} and d.contacted_at <= ${now}) as wa_campaigns,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind = 'whatsapp' and d.contacted_at >= ${since} and d.contacted_at <= ${now}) as wa_contacted,
          (select count(distinct d.campaign_id) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind in ('announcement', 'gift', 'autopilot') and d.delivered_at >= ${since} and d.delivered_at <= ${now}) as app_campaigns,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind in ('announcement', 'gift', 'autopilot') and d.delivered_at >= ${since} and d.delivered_at <= ${now}) as app_delivered,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind in ('announcement', 'gift', 'autopilot') and d.delivered_at >= ${since} and d.delivered_at <= ${now} and d.seen_at is not null) as app_seen,
          (select count(*) from campaign_deliveries d join campaigns c on c.id = d.campaign_id where c.kind in ('announcement', 'gift', 'autopilot') and d.delivered_at >= ${since} and d.delivered_at <= ${now} and d.clicked_at is not null) as app_clicked`,
    // 14 the spreading features
    sql`select json_extract(e.data, '$.feature') as feature, count(*) as uses, count(distinct e.user_id) as dentists
        from usage_events e join users u on u.id = e.user_id
        where ${dentist} and e.type = 'feature_used' and e.occurred_at >= ${since} and e.occurred_at <= ${now} and json_extract(e.data, '$.feature') in (${sql.raw(features)}) group by 1`,
    // 15 the share-link funnel of outsiders over the range
    shareFunnelSql(since, now),
    // 16 public portfolios
    sql`select count(*) as published, coalesce(sum(case when created_at >= ${since} then 1 else 0 end), 0) as fresh, coalesce(sum(open_count), 0) as opens
        from portfolio_pages where published = 1 and taken_down_at is null`,
  ]);

  // ---- channels
  const byChannel = new Map(perChannel!.map((r) => [String(r.src), r]));
  const channels: MarketingChannelRow[] = MARKETING_CHANNELS.map((channel) => {
    const r = byChannel.get(channel);
    return { channel, signedUp: num(r?.signed), firstCase: num(r?.first_case), exported: num(r?.exported), paid: num(r?.paid), paid30: num(r?.paid30), active30: num(r?.active30), money: num(r?.money) };
  });

  // ---- series
  const weekKeys = Array.from({ length: MARKETING_WEEKS }, (_, i) => weekStartDate(firstWeek + i));
  const weekly = series(weeklyRows!, (r) => weekStartDate(num(r.w)), weekKeys);
  const monthly = series(monthlyRows!, (r) => String(r.m), lastMonths(now, MARKETING_SERIES_MONTHS));

  // ---- cost
  const rateList: FinanceRateDto[] = rates!.map((r) => ({ month: String(r.month), egpPerUsd: num(r.egp_per_usd) }));
  const spend = emptyCounts();
  let skipped = 0;
  let untaggedSpend = 0;
  const count = (rows: Row[], into: (e: FinanceExpenseDto, egp: number) => void) => {
    for (const e of rows.map(expenseOf)) {
      for (const month of costMonths) {
        if (!expenseCountsIn(e, month)) continue;
        if (e.currency === 'EGP') into(e, e.amount);
        else {
          const rate = rateFor(month, rateList);
          if (rate === null) skipped += 1;
          else into(e, usdToEgp(e.amount, rate.egpPerUsd));
        }
      }
    }
  };
  count(expenses!, (e, egp) => {
    if (e.channel) spend[e.channel] += egp;
  });
  count(untagged!, (_e, egp) => {
    untaggedSpend += egp;
  });
  const paidBy = new Map(newPaying!.map((r) => [String(r.src), r]));
  const costChannels = MARKETING_CHANNELS.map((channel) => ({ channel, spend: spend[channel], newPaying: num(paidBy.get(channel)?.n), money: num(paidBy.get(channel)?.money) }));

  // ---- plan
  const setting = settings?.[0];
  const betaStart = typeof setting?.beta_start === 'string' ? setting.beta_start : null;
  const exportByWeek = new Map(exportRows!.map((r) => [num(r.w), num(r.n)]));
  const c = campaigns?.[0] ?? {};
  const featureMap = new Map(featureRows!.map((r) => [String(r.feature), r]));
  const p = portfolios?.[0] ?? {};

  return {
    months,
    since: reportDay(since),
    computedAt: new Date(now).toISOString(),
    totals: { dentists: num(totals?.[0]?.n), newDentists: num(totals?.[0]?.fresh) },
    channels,
    weekly,
    monthly,
    viral: { newDentists: num(viral?.[0]?.fresh), brought: num(viral?.[0]?.brought), sponsors: num(viral?.[0]?.sponsors), baseDentists: num(viral?.[0]?.base) },
    cost: {
      channels: costChannels,
      untaggedSpend,
      skipped,
      newPaying: costChannels.reduce((s, x) => s + x.newPaying, 0),
      money: costChannels.reduce((s, x) => s + x.money, 0),
    },
    plan: {
      tasks: tasks!.map((r) => ({ id: String(r.task_id), doneAt: new Date(num(r.done_at)).toISOString() })),
      betaStart,
      weeklyExportTarget: setting?.weekly_export_target === null || setting?.weekly_export_target === undefined ? null : num(setting.weekly_export_target),
      payingAllTime: num(paying?.[0]?.ever),
      payingSinceBeta: betaStart === null ? null : num(paying?.[0]?.since_beta),
      exportsWeekly: weekKeys.map((key, i) => ({ key, count: exportByWeek.get(firstWeek + i) ?? 0 })),
    },
    content: {
      email: { campaigns: num(c.email_campaigns), sent: num(c.email_sent), failed: num(c.email_failed) },
      whatsapp: { campaigns: num(c.wa_campaigns), contacted: num(c.wa_contacted) },
      inApp: { campaigns: num(c.app_campaigns), delivered: num(c.app_delivered), seen: num(c.app_seen), clicked: num(c.app_clicked) },
      share: toShareFunnel(shareRows?.[0]),
      portfolios: { published: num(p.published), newInRange: num(p.fresh), opensSoFar: num(p.opens) },
      features: SPREAD_FEATURES.map((feature) => ({ feature, uses: num(featureMap.get(feature)?.uses), dentists: num(featureMap.get(feature)?.dentists) })),
    },
  };
}

