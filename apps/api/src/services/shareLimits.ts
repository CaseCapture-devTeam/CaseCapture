import { sql, type SQL } from 'drizzle-orm';
import { SHARE_LINKS_DEFAULTS, SHARE_LINKS_MAX, SHARE_LINKS_MIN, SHARE_LINKS_TRIAL_KEY, SHARE_LINKS_WALLET_KEY, type SharePlanKind } from '@casecapture/shared';

/**
 * HOW MANY LIVE LINKS, AND WHAT A DENTIST PAYS FOR. Every number here is worked out INSIDE the statement that needs it (a create's guard, the list's last select), so a create or a list still costs ONE database call.
 *
 *   - What the dentist pays for: a subscription in force (the same test as `getCurrentSubscription`: status active or scheduled, started and not ended) says 'pro' when its plan's code starts with "pro", otherwise 'basic';
 *     no subscription = the free trial, or "wallet" once the dentist holds wallet credit or has ever spent from it (a wallet-only dentist).
 *   - The number: a plan's own `features.shareLinks` when the owner set one in the Console, otherwise Basic 5 / Pro 15; the trial and the wallet numbers are two app_settings rows (default 2 and 3).
 *   - Paid extras ("One more link"): every extra not yet ended adds one (`share_extras`).
 * A stored value that is not a whole number in range means the default, exactly like the patient pages cap.
 */

/** Constants are written into the statement, not bound: a D1 query may carry at most 100 bound values and the cap is repeated in several places. */
/** A dentist as a bound id, or as a column of the statement (`l.user_id`). */
export type UserRef = string | SQL;
const u = (x: UserRef): SQL => (typeof x === 'string' ? sql`${x}` : x);
const lit = (n: number): SQL => sql.raw(String(Math.trunc(n)));
const str = (t: string): SQL => sql.raw(`'${t.replace(/'/g, "''")}'`);

const planCodeSql = (userId: UserRef, now: number): SQL =>
  sql`(select p.code from subscriptions s join plans p on p.id = s.plan_id where s.user_id = ${u(userId)} and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} order by s.starts_at desc limit 1)`;

const planFeatureSql = (userId: UserRef, now: number): SQL =>
  sql`(select json_extract(p.features, '$.shareLinks') from subscriptions s join plans p on p.id = s.plan_id where s.user_id = ${u(userId)} and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} order by s.starts_at desc limit 1)`;

/** A whole number in range read from an app_settings row, or null (the default applies). */
const settingSql = (key: string): SQL =>
  sql`(select case when value <> '' and value not glob '*[^0-9]*' and cast(value as integer) between ${lit(SHARE_LINKS_MIN)} and ${lit(SHARE_LINKS_MAX)} then cast(value as integer) end from app_settings where key = ${str(key)})`;

/** 'trial' | 'wallet' | 'basic' | 'pro' as a SQL value. */
export function planKindSql(userId: UserRef, now: number): SQL {
  return sql`(case
    when ${planCodeSql(userId, now)} is null then
      (case when (select wallet_balance from users where id = ${u(userId)}) > 0 or exists (select 1 from quota_ledger where user_id = ${u(userId)} and source = 'wallet') then 'wallet' else 'trial' end)
    when ${planCodeSql(userId, now)} like 'pro%' then 'pro'
    else 'basic' end)`;
}

/** What the dentist's plan (or trial, or wallet) holds, without paid extras. */
export function baseCapSql(userId: UserRef, now: number): SQL {
  return sql`(case ${planKindSql(userId, now)}
    when 'trial' then coalesce(${settingSql(SHARE_LINKS_TRIAL_KEY)}, ${lit(SHARE_LINKS_DEFAULTS.trial)})
    when 'wallet' then coalesce(${settingSql(SHARE_LINKS_WALLET_KEY)}, ${lit(SHARE_LINKS_DEFAULTS.wallet)})
    when 'pro' then coalesce(case when ${planFeatureSql(userId, now)} between ${lit(SHARE_LINKS_MIN)} and ${lit(SHARE_LINKS_MAX)} then ${planFeatureSql(userId, now)} end, ${lit(SHARE_LINKS_DEFAULTS.pro)})
    else coalesce(case when ${planFeatureSql(userId, now)} between ${lit(SHARE_LINKS_MIN)} and ${lit(SHARE_LINKS_MAX)} then ${planFeatureSql(userId, now)} end, ${lit(SHARE_LINKS_DEFAULTS.basic)}) end)`;
}

/** How many paid extras are alive now (each adds one to the cap). */
export function extrasAliveSql(userId: UserRef, now: number): SQL {
  return sql`(select count(*) from share_extras where user_id = ${u(userId)} and starts_at <= ${now} and ends_at > ${now})`;
}

/** The most alive links the dentist may hold right now: the base plus the extras alive. */
export function capSql(userId: UserRef, now: number): SQL {
  return sql`(${baseCapSql(userId, now)} + ${extrasAliveSql(userId, now)})`;
}

/** The select that answers "what is this dentist's limit" in one row: `kind`, `base`, `extras`. Used by the list (inside its batch) and by the ones that need only the plan. */
export function limitsSelect(userId: UserRef, now: number): SQL {
  return sql`select ${planKindSql(userId, now)} as kind, ${baseCapSql(userId, now)} as base, ${extrasAliveSql(userId, now)} as extras`;
}

export interface ShareLimitRow {
  kind: SharePlanKind;
  base: number;
  extras: number;
}

export function toLimits(row: Record<string, unknown> | undefined): ShareLimitRow {
  const kind = row?.kind === 'pro' || row?.kind === 'basic' || row?.kind === 'wallet' ? row.kind : 'trial';
  const base = Number(row?.base);
  return { kind, base: Number.isFinite(base) && base > 0 ? base : SHARE_LINKS_DEFAULTS[kind], extras: Number(row?.extras) || 0 };
}

/** The Pro-only things (readable address, no expiry, password, insights, questions, PDF included). */
export const isProKind = (kind: SharePlanKind): boolean => kind === 'pro';
