import { sql, type SQL } from 'drizzle-orm';
import { OPPORTUNITY_IDS, type OpportunityId } from '@casecapture/shared';
import { DAY_MS } from '../lib/billingMath.js';

/**
 * OPPORTUNITIES: named groups of active dentists the owner could act on (Insights page, and later the "segments" of
 * Messaging, which reuse these ids). Everything is defined here, in ONE table:
 *
 *   `OPPORTUNITIES[id].when` is a SQL condition over the columns of the per-dentist row `d` (see `dentistRowsSql`).
 *   - `opportunityCountsSql` counts every group in one statement (the Insights page),
 *   - `opportunityMembersSql` lists the dentist ids of one group (a later segment / "see the list").
 *
 * The definitions reuse what the rest of the console already means:
 *   - trial used up   = trial-source rows in quota_ledger >= trial limit (owner override, else the app setting) - as in adminUsers
 *   - active plan     = a subscription 'active'/'scheduled' with starts_at <= now < ends_at                      - as in adminUsers/entitlement
 *   - ends soon       = such a plan ends within 7 days and no later one is queued behind it                     - as in adminOverview
 *   - last active     = the later of last_login_at and the newest usage event                                    - as in adminUsers
 *   - wallet cases    = whole cases the wallet pays for = floor(balance / price per case), 0 when empty/negative - as casesLeft()
 * Only active (not suspended) dentists (role 'user') are counted.
 */

/** Numbers the definitions need (read once from the owner's settings). */
export interface OpportunityContext {
  now: number;
  /** The app-wide free-trial case limit (a dentist's own override wins). */
  trialCases: number;
  /** Piasters one case costs on the wallet; 0 = pay-as-you-go has no price. */
  pricePerCase: number;
  /** Loyalty levels (only the segment field "level" needs them): the tiers from the owner's settings, or null/absent when levels are switched off. */
  levelTiers?: readonly { id: string; minCases: number }[] | null;
}

/** Options of `dentistRowsSql`. */
export interface DentistRowsOptions {
  /** Only this dentist's row (a sync computing one dentist's facts). The `where` keeps the same "active dentist" rule. */
  userId?: string;
  /** Also compute the extra columns the segment fields need (see `services/segmentSql.ts`). Insights does not pay for them. */
  segmentFacts?: boolean;
}

/** "Has created a case" / "has exported a case" for the user row aliased `alias` (a plain identifier). The same words as in the funnel. */
export const hasCreatedCaseSql = (alias: string): SQL =>
  sql`(exists (select 1 from usage_events ce where ce.user_id = ${sql.raw(alias)}.id and ce.type = 'case_created') or exists (select 1 from case_fingerprints cf where cf.user_id = ${sql.raw(alias)}.id))`;
export const hasExportedSql = (alias: string): SQL =>
  sql`(exists (select 1 from case_fingerprints xf where xf.user_id = ${sql.raw(alias)}.id and xf.first_exported_at is not null) or exists (select 1 from quota_ledger xq where xq.user_id = ${sql.raw(alias)}.id and xq.kind = 'export'))`;

export interface OpportunityDef {
  id: OpportunityId;
  /** SQL condition over the columns of `d`. */
  when: string;
}

/** The six groups. Order here is the order the page shows them. */
export const OPPORTUNITIES: readonly OpportunityDef[] = [
  {
    // Used every free case and never paid, and has no plan running now.
    id: 'trial_used_up_unpaid',
    when: 'd.trial_used >= d.trial_limit and d.paid = 0 and d.has_plan = 0',
  },
  {
    // Subscription ends within 7 days and nothing is queued after it.
    id: 'plan_ends_7d',
    when: 'd.plan_ends_soon = 1',
  },
  {
    // No plan, and what they exported in the last 30 days would have cost more on credits than the cheapest monthly plan.
    id: 'credits_would_save_on_monthly',
    when: 'd.has_plan = 0 and d.plan_price is not null and d.price_per_case > 0 and d.cases_30d * d.price_per_case > d.plan_price',
  },
  {
    // Has bought or been given credits before, has at most one case of credit left, and no plan running.
    id: 'one_credit_left',
    when: 'd.has_plan = 0 and d.ever_credited = 1 and d.wallet_cases <= 1',
  },
  {
    // Exported at least once, but nothing (no sign-in, no sync) for 14 days or more.
    id: 'quiet_14d',
    when: 'd.has_export = 1 and (d.last_active_at is null or d.last_active_at < d.quiet_before)',
  },
  {
    // Registered 3+ days ago and still has not created a case (a dentist whose export is on record has obviously made one).
    id: 'never_created_case',
    when: 'd.has_case = 0 and d.has_export = 0 and d.created_at <= d.new_before',
  },
];

/** A guard so the table above can never drift from the ids the shared package promises. */
export const OPPORTUNITY_ORDER: readonly OpportunityId[] = OPPORTUNITIES.map((o) => o.id);
if (OPPORTUNITY_ORDER.join() !== OPPORTUNITY_IDS.join()) throw new Error('OPPORTUNITIES must list exactly OPPORTUNITY_IDS, in the same order.');

/** `with d as (...)`: one row per active dentist with every fact the conditions above use. */
export function dentistRowsSql(ctx: OpportunityContext, opts: DentistRowsOptions = {}): SQL {
  const { now } = ctx;
  // Extra columns for the segment fields: the raw facts only; the field definitions built on them live in ONE place, segmentSql.ts.
  const extra = opts.segmentFacts
    ? sql`
      cast(${now} as integer) as now_ms,
      u.main_specialty as specialty,
      u.governorate as governorate,
      u.clinic_type as clinic_type,
      u.marketing_opt_in as marketing_opt_in,
      (u.email_verified_at is not null) as email_verified,
      (select count(*) from users iu where iu.referred_by = u.id) as invited_count,
      (select count(*) from quota_ledger lq where lq.user_id = u.id and lq.kind = 'export') as cases_total,
      (select min(ff.first_exported_at) from case_fingerprints ff where ff.user_id = u.id and ff.first_exported_at is not null) as first_export_at,
      (select max(ps.ends_at) from subscriptions ps where ps.user_id = u.id and ps.status in ('active', 'scheduled') and ps.ends_at > ${now}) as plan_end_at,`
    : sql``;
  const only = opts.userId === undefined ? sql`` : sql` and u.id = ${opts.userId}`;
  return sql`with d as (
    select${extra}
      u.id as id,
      u.created_at as created_at,
      (select count(*) from quota_ledger q where q.user_id = u.id and q.source = 'trial') as trial_used,
      coalesce(u.trial_limit_override, ${ctx.trialCases}) as trial_limit,
      exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved') as paid,
      exists (select 1 from subscriptions s where s.user_id = u.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now}) as has_plan,
      exists (
        select 1 from subscriptions s
        where s.user_id = u.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} and s.ends_at <= ${now + 7 * DAY_MS}
          and not exists (select 1 from subscriptions n where n.user_id = s.user_id and n.id <> s.id and n.status in ('active', 'scheduled') and n.ends_at > s.ends_at)
      ) as plan_ends_soon,
      case when ${ctx.pricePerCase} > 0 and u.wallet_balance > 0 then cast(u.wallet_balance / ${ctx.pricePerCase} as integer) else 0 end as wallet_cases,
      exists (select 1 from wallet_ledger w where w.user_id = u.id and w.kind in ('topup', 'bonus')) as ever_credited,
      ${hasCreatedCaseSql('u')} as has_case,
      ${hasExportedSql('u')} as has_export,
      (select count(distinct json_extract(e.data, '$.caseId')) from usage_events e where e.user_id = u.id and e.type = 'case_exported' and e.occurred_at >= ${now - 30 * DAY_MS}) as cases_30d,
      (select max(t) from (select u.last_login_at as t union all select max(e.occurred_at) from usage_events e where e.user_id = u.id)) as last_active_at,
      (select min(p.price_monthly) from plans p where p.active = 1 and p.removed_at is null and p.price_monthly > 0) as plan_price,
      ${ctx.pricePerCase} as price_per_case,
      ${now - 14 * DAY_MS} as quiet_before,
      ${now - 3 * DAY_MS} as new_before
    from users u
    where u.role = 'user' and u.status = 'active'${only}
  )`;
}

/** One statement: a column per group with how many dentists are in it. */
export function opportunityCountsSql(ctx: OpportunityContext): SQL {
  const columns = OPPORTUNITIES.map((o) => `coalesce(sum(case when ${o.when} then 1 else 0 end), 0) as ${o.id}`).join(', ');
  return sql`${dentistRowsSql(ctx)} select ${sql.raw(columns)} from d`;
}

/** One statement: the ids of the dentists in one group (for a later segment or "see the list"). */
export function opportunityMembersSql(id: OpportunityId, ctx: OpportunityContext): SQL {
  const def = OPPORTUNITIES.find((o) => o.id === id);
  if (!def) throw new Error(`Unknown opportunity: ${id}`);
  return sql`${dentistRowsSql(ctx)} select d.id as id from d where ${sql.raw(def.when)} order by d.created_at, d.id`;
}
