import { sql } from 'drizzle-orm';
import { DEFAULT_CREDITS_SETTINGS, creditsSettingsSchema, type FinanceFactsPlan, type FinanceFactsResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { DEFAULT_TRIAL_CASES } from './settings.js';
import { localMonthSql, reportMonth, reportMonthStart, reportMonthStartOf } from '../lib/localTime.js';

const DAY_MS = 86_400_000;
const num = (v: unknown): number => Number(v ?? 0);
const parse = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** `YYYY-MM` of the month `back` months before the month of `now`, on the owner's calendar (Egypt, summer time included). */
const monthsBack = (now: number, back: number): string => reportMonth(reportMonthStart(now, -back));

/**
 * THE READINGS BEHIND THE DECISIONS (owner only): what the owner has saved as prices, what plan dentists really use, what wallet dentists really pay, how many free cases new
 * dentists use and who paid within 30 days, and how long paying dentists stay. Counts and money only, never a name. ONE database call (eight selects in one batch).
 * The console turns these into the three readings and their suggested numbers (apps/web/src/features/admin/financeSmart.ts); nothing here suggests anything itself.
 */
export async function getFinanceFacts(db: Db, now: number): Promise<FinanceFactsResponse> {
  const since90 = now - 90 * DAY_MS;
  const since30 = now - 30 * DAY_MS;
  const signedFrom = now - 120 * DAY_MS;
  const signedTo = now - 30 * DAY_MS;
  const firstMonth = monthsBack(now, 23);
  const casesFrom = reportMonthStartOf(monthsBack(now, 5));
  const [settings, planRows, wallet, cases, trial, retention, signups] = await selectBatch(db, [
    sql`select key, value from app_settings where key in ('credits', 'trial_cases')`,
    sql`select p.code as code, p.name_en as name_en, p.name_ar as name_ar, p.price_monthly as price_monthly, p.price_yearly as price_yearly, p.cases_per_month as cases_per_month, p.active as active,
        (select count(distinct s.user_id) from subscriptions s where s.plan_id = p.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now}) as subscribers,
        (select count(distinct s.user_id) from subscriptions s where s.plan_id = p.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} and s.billing = 'monthly') as monthly,
        (select count(distinct s.user_id) from subscriptions s where s.plan_id = p.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} and s.billing = 'yearly') as yearly,
        (select count(*) from quota_ledger q where q.source = 'plan' and q.kind = 'export' and q.counted_at > ${since30}
          and q.user_id in (select s.user_id from subscriptions s where s.plan_id = p.id and s.status = 'active' and s.starts_at <= ${now} and s.ends_at > ${now})) as used
      from plans p where p.removed_at is null order by p.sort, p.code`,
    sql`select count(*) as cases, coalesce(sum(charged), 0) as paid, count(distinct user_id) as dentists from quota_ledger where source = 'wallet' and counted_at >= ${since90}`,
    sql`select ${localMonthSql(sql.raw('counted_at'), now)} as m, count(*) as n from quota_ledger where kind = 'export' and counted_at >= ${casesFrom} group by 1 order by 1`,
    sql`select min(t.used, 20) as used, count(*) as accounts, coalesce(sum(t.paid), 0) as paid from (
          select (select count(*) from quota_ledger q where q.user_id = u.id and q.source = 'trial') as used,
            case when exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved' and coalesce(r.decided_at, r.updated_at) <= u.created_at + ${30 * DAY_MS}) then 1 else 0 end as paid
          from users u where u.role = 'user' and u.created_at >= ${signedFrom} and u.created_at <= ${signedTo}
        ) t group by 1 order by 1`,
    sql`with pm as (select distinct user_id as u, ${localMonthSql(sql.raw('coalesce(decided_at, updated_at)'), now)} as m from payment_requests where status = 'approved')
        select a.m as m, count(*) as payers,
          sum(case when exists (select 1 from pm b where b.u = a.u and b.m > a.m and b.m <= strftime('%Y-%m', a.m || '-01', '+2 months')) then 1 else 0 end) as stayed
        from pm a where a.m >= ${firstMonth} group by a.m order by a.m`,
    sql`select count(*) as n from users where role = 'user' and created_at >= ${since30}`,
  ]);

  const stored = new Map((settings ?? []).map((r) => [String(r.key), parse(r.value)]));
  const creditsRaw = stored.get('credits');
  const merged = typeof creditsRaw === 'object' && creditsRaw !== null && !Array.isArray(creditsRaw) ? { ...DEFAULT_CREDITS_SETTINGS, ...creditsRaw } : DEFAULT_CREDITS_SETTINGS;
  const credits = creditsSettingsSchema.safeParse(merged);
  const prices = credits.success ? credits.data : DEFAULT_CREDITS_SETTINGS;
  const trialRaw = stored.get('trial_cases');

  const plans: FinanceFactsPlan[] = (planRows ?? []).map((r) => ({
    code: String(r.code),
    nameEn: String(r.name_en),
    nameAr: String(r.name_ar),
    priceMonthly: num(r.price_monthly),
    priceYearly: num(r.price_yearly) > 0 ? num(r.price_yearly) : null,
    casesPerMonth: r.cases_per_month === null || r.cases_per_month === undefined ? null : num(r.cases_per_month),
    active: num(r.active) === 1,
    subscribers: num(r.subscribers),
    subscribersMonthly: num(r.monthly),
    subscribersYearly: num(r.yearly),
    casesUsed30d: num(r.used),
  }));

  return {
    prices: { pricePerCase: prices.pricePerCase, trialCases: typeof trialRaw === 'number' ? trialRaw : DEFAULT_TRIAL_CASES, walletEnabled: prices.enabled },
    plans,
    wallet: { cases90: num(wallet?.[0]?.cases), paid90: num(wallet?.[0]?.paid), dentists90: num(wallet?.[0]?.dentists) },
    casesByMonth: (cases ?? []).map((r) => ({ month: String(r.m), cases: num(r.n) })),
    trial: (trial ?? []).map((r) => ({ used: num(r.used), accounts: num(r.accounts), paid30: num(r.paid) })),
    retention: (retention ?? []).map((r) => ({ month: String(r.m), payers: num(r.payers), stayed: num(r.stayed) })),
    newAccounts30d: num(signups?.[0]?.n),
  };
}
