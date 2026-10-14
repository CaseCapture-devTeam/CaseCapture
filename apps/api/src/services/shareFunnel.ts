import { sql, type SQL } from 'drizzle-orm';
import type { ShareFunnel } from '@casecapture/shared';
import { num } from '../db/sql.js';
import { hasCreatedCaseSql, hasExportedSql } from './insightOpportunities.js';

/**
 * The share-link funnel, as SQL. Visits come from `share_visits` (one row per link and browser, see services/shareVisits.ts). A visit is counted
 * in the period its page was OPENED (`opened_at`); it counts as "signed up / first case / paid" when the account created from that browser did it,
 * at any later time. `cta_signup` is ALL sign-up taps (the top bar `signup`, the end card `signup_end` and the slide-up bar `signup_nudge`), so the tile and its history
 * do not change; the other two columns say how many of those came from the end card and the slide-up bar (the rest are the top button). `cta_forward` is its own number (visits whose last button was "Forward"): it is never part of `cta_signup`. "Dentists" are role 'user' for the link counts. Nothing here reads or returns anything about a person.
 */

/**
 * ONE select for the period `lo..hi` (both inclusive, ms). Columns: see `toShareFunnel`. The median is the middle visit by seconds on the page
 * (the mean of the two middle ones when the count is even; a visit that never reported counts as 0 seconds).
 */
export function shareFunnelSql(lo: number, hi: number): SQL {
  const inRange = sql`opened_at >= ${lo} and opened_at <= ${hi}`;
  const visitCount = sql`(select count(*) from share_visits where ${inRange})`;
  return sql`select
      count(*) as visits,
      count(distinct v.visitor) as unique_visitors,
      count(distinct v.share_id) as links_opened,
      coalesce(sum(case when v.scroll_pct < 25 then 1 else 0 end), 0) as under25,
      coalesce(sum(case when v.scroll_pct >= 25 and v.scroll_pct < 50 then 1 else 0 end), 0) as under50,
      coalesce(sum(case when v.scroll_pct >= 50 and v.scroll_pct < 75 then 1 else 0 end), 0) as under75,
      coalesce(sum(case when v.scroll_pct >= 75 then 1 else 0 end), 0) as over75,
      coalesce(sum(case when v.cta in ('signup', 'signup_end', 'signup_nudge') then 1 else 0 end), 0) as cta_signup,
      coalesce(sum(case when v.cta = 'signup_end' then 1 else 0 end), 0) as cta_signup_end,
      coalesce(sum(case when v.cta = 'signup_nudge' then 1 else 0 end), 0) as cta_signup_nudge,
      coalesce(sum(case when v.cta = 'login' then 1 else 0 end), 0) as cta_login,
      coalesce(sum(case when v.cta = 'forward' then 1 else 0 end), 0) as cta_forward,
      coalesce(sum(case when v.signup_user_id is not null then 1 else 0 end), 0) as signed_up,
      coalesce(sum(case when v.signup_user_id is not null and (${hasCreatedCaseSql('su')} or ${hasExportedSql('su')}) then 1 else 0 end), 0) as first_case,
      coalesce(sum(case when v.signup_user_id is not null and exists (select 1 from payment_requests r where r.user_id = su.id and r.status = 'approved') then 1 else 0 end), 0) as paid,
      (select avg(m.seconds) from (select seconds from share_visits where ${inRange} order by seconds limit 2 - ${visitCount} % 2 offset (${visitCount} - 1) / 2) m) as median_seconds,
      (select count(*) from share_links l join users lu on lu.id = l.user_id where lu.role = 'user' and l.created_at >= ${lo} and l.created_at <= ${hi}) as links_rows,
      (select count(*) from usage_events e join users eu on eu.id = e.user_id
         where eu.role = 'user' and e.type = 'feature_used' and json_extract(e.data, '$.feature') = 'share_link' and e.occurred_at >= ${lo} and e.occurred_at <= ${hi}) as links_events
    from share_visits v left join users su on su.id = v.signup_user_id
    where v.opened_at >= ${lo} and v.opened_at <= ${hi}`;
}

/**
 * The answer shape. Links created = the larger of "the dentists' devices said they made one" (durable) and "the links still on the server created
 * in the period" (a device that never synced yet): finished links are purged from the server, so neither number alone is complete.
 */
export function toShareFunnel(row: Record<string, unknown> | undefined): ShareFunnel {
  const r = row ?? {};
  return {
    linksCreated: Math.max(num(r.links_rows), num(r.links_events)),
    linksOpened: num(r.links_opened),
    visits: num(r.visits),
    uniqueVisitors: num(r.unique_visitors),
    medianSeconds: Math.round(num(r.median_seconds)),
    scrollBuckets: { under25: num(r.under25), under50: num(r.under50), under75: num(r.under75), over75: num(r.over75) },
    ctaSignup: num(r.cta_signup),
    ctaSignupEnd: num(r.cta_signup_end),
    ctaSignupNudge: num(r.cta_signup_nudge),
    ctaLogin: num(r.cta_login),
    ctaForward: num(r.cta_forward),
    signedUp: num(r.signed_up),
    firstCase: num(r.first_case),
    paid: num(r.paid),
  };
}

/** One dentist's features (all time): uses and the last time each was used. */
export const userFeaturesSql = (userId: string): SQL =>
  sql`select json_extract(e.data, '$.feature') as feature, count(*) as uses, max(e.occurred_at) as last_at
      from usage_events e where e.user_id = ${userId} and e.type = 'feature_used' group by 1`;

/** How one dentist's share links did (all time). Visits are counted from their `owner_user_id`, so they survive the links being purged. */
export const userShareStatsSql = (userId: string): SQL =>
  sql`select
      (select count(*) from share_links where user_id = ${userId}) as links_rows,
      (select count(*) from usage_events where user_id = ${userId} and type = 'feature_used' and json_extract(data, '$.feature') = 'share_link') as links_events,
      (select count(distinct share_id) from share_visits where owner_user_id = ${userId}) as opens,
      (select count(*) from share_visits where owner_user_id = ${userId}) as visits,
      (select count(*) from share_visits where owner_user_id = ${userId} and signup_user_id is not null) as signups`;
