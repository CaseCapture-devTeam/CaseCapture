import { sql, type SQL } from 'drizzle-orm';
import {
  DEFAULT_CREDITS_SETTINGS,
  DEFAULT_ENGAGEMENT_SETTINGS,
  DEVICE_TYPES,
  EXPORT_FORMATS,
  FEATURES,
  FUNNEL_STEP_IDS,
  SIGNUP_SOURCE_IDS,
  OPPORTUNITY_IDS,
  classifyDevice,
  creditsSettingsSchema,
  engagementSettingsSchema,
  type AdminInsightsResponse,
  type DeviceType,
  type InsightRange,
  type InsightsSignupSourceCounts,
  type SignupSourceId,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows, selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { DAY_MS } from '../lib/billingMath.js';
import { DEFAULT_TIMEZONE, buildActivityGrid, weekIndex, weekStartDate, weekStartMs } from '../lib/insightsTime.js';
import { localMonthSql, reportMonth, reportMonthStart, weekSql } from '../lib/localTime.js';
import { DEFAULT_TRIAL_CASES } from './settings.js';
import { hasCreatedCaseSql, hasExportedSql, opportunityCountsSql, type OpportunityContext } from './insightOpportunities.js';
import { shareFunnelSql, toShareFunnel } from './shareFunnel.js';
import { purgeOldVisitsSql } from './shareVisits.js';

/** Insights are computed for this many signup weeks and this many weeks since signup. */
export const RETENTION_WEEKS = 12;
/** Revenue is shown for this many UTC months, ending with the current one. */
export const REVENUE_MONTHS = 12;

type Row = Record<string, unknown>;
export type InsightsBody = Omit<AdminInsightsResponse, 'fromCache'>;

/** What the definitions need from the owner's settings: the trial limit and the price of one case (2 values, ONE query). */
export async function readInsightSettings(db: Db): Promise<Pick<OpportunityContext, 'trialCases' | 'pricePerCase' | 'levelTiers'>> {
  const rows = await queryRows<{ key: string; value: unknown }>(db, sql`select key, value from app_settings where key in ('trial_cases', 'credits', 'engagement')`);
  const parse = (key: string): unknown => {
    const raw = rows.find((r) => r.key === key)?.value;
    if (typeof raw !== 'string') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const trial = parse('trial_cases');
  const creditsRaw = parse('credits');
  const merged = typeof creditsRaw === 'object' && creditsRaw !== null && !Array.isArray(creditsRaw) ? { ...DEFAULT_CREDITS_SETTINGS, ...creditsRaw } : DEFAULT_CREDITS_SETTINGS;
  const credits = creditsSettingsSchema.safeParse(merged);
  // Loyalty tiers (only the segment field "level" uses them).
  const engagementRaw = parse('engagement');
  const engagementMerged = typeof engagementRaw === 'object' && engagementRaw !== null && !Array.isArray(engagementRaw) ? { ...DEFAULT_ENGAGEMENT_SETTINGS, ...engagementRaw } : DEFAULT_ENGAGEMENT_SETTINGS;
  const engagement = engagementSettingsSchema.safeParse(engagementMerged);
  const levels = engagement.success ? engagement.data.levels : DEFAULT_ENGAGEMENT_SETTINGS.levels;
  return {
    levelTiers: levels.enabled ? levels.tiers.map((t) => ({ id: t.id, minCases: t.minCases })) : null,
    trialCases: typeof trial === 'number' ? trial : DEFAULT_TRIAL_CASES,
    pricePerCase: credits.success ? credits.data.pricePerCase : DEFAULT_CREDITS_SETTINGS.pricePerCase,
  };
}

const share = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null);

const monthKey = (ms: number): string => reportMonth(ms);

/**
 * The funnel of the dentists who registered between `lo` and `hi` (both included): registered -> created a case -> exported -> paid
 * (each step also did the ones before it). "Created / exported / paid" is read as of now, for the current and the previous period alike.
 */
const funnelSql = (lo: number, hi: number, dentist: SQL): SQL =>
  sql`select
        count(*) as registered,
        coalesce(sum(case when f.has_case = 1 or f.has_export = 1 then 1 else 0 end), 0) as created_case,
        coalesce(sum(case when f.has_export = 1 then 1 else 0 end), 0) as exported,
        coalesce(sum(case when f.has_export = 1 and f.paid = 1 then 1 else 0 end), 0) as paid
      from (
        select ${hasCreatedCaseSql('u')} as has_case, ${hasExportedSql('u')} as has_export,
          exists (select 1 from payment_requests r where r.user_id = u.id and r.status = 'approved') as paid
        from users u where ${dentist} and u.created_at >= ${lo} and u.created_at <= ${hi}
      ) f`;

/** The funnel row as the four step counts, in the order of FUNNEL_STEP_IDS. */
const funnelCounts = (row: Row | undefined): number[] => [num(row?.registered), num(row?.created_case), num(row?.exported), num(row?.paid)];

type SourcePeriod = 'cur' | 'prev';
const SOURCE_PERIODS: readonly SourcePeriod[] = ['cur', 'prev'];
/** The sign-up sources select has one column per period and source (`cur_share` ... `prev_direct`). */
const sourceColumn = (period: SourcePeriod, source: SignupSourceId) => `${period}_${source}`;
const toSignupSources = (row: Row | undefined, period: SourcePeriod): InsightsSignupSourceCounts =>
  Object.fromEntries(SIGNUP_SOURCE_IDS.map((id) => [id, num(row?.[sourceColumn(period, id)])])) as InsightsSignupSourceCounts;

/**
 * Everything the Insights page shows, from accounts, payments and anonymous usage events only.
 * Two database calls: the settings, then ONE batch with all the aggregate selects and the visit-retention delete (see `selectBatch`).
 * "Dentists" = role 'user'. All times are UTC except the busiest-hours grid, which is read on Egypt's clock.
 */
export async function getInsights(db: Db, now: number, range: InsightRange): Promise<InsightsBody> {
  const settings = await readInsightSettings(db);
  const ctx: OpportunityContext = { now, ...settings };
  const since = now - range * DAY_MS;
  /** The previous period of the same length (feature adoption, the share funnel and the other period comparisons use it). */
  const prevSince = since - range * DAY_MS;

  // Retention: the last RETENTION_WEEKS signup weeks (Monday-first weeks on Egypt's calendar).
  const currentWeek = weekIndex(now);
  const firstWeek = currentWeek - (RETENTION_WEEKS - 1);
  const cohortStart = weekStartMs(firstWeek);
  const week = (column: string) => weekSql(sql.raw(column), now);

  // Revenue: the last REVENUE_MONTHS months on Egypt's calendar.
  const revenueStart = reportMonthStart(now, -(REVENUE_MONTHS - 1));

  const dentist = sql`u.role = 'user'`;
  const [totals, funnel, cohortSizes, cohortActivity, revenue, specDentists, specCases, formats, features, hours, governorates, clinicTypes, devices, opportunities, shareNow, sharePrev, funnelPrev, activeRows, exportRows, sourceRows] = await selectBatch(db, [
    // 0 total dentists
    sql`select count(*) as n from users u where ${dentist}`,
    // 1 funnel: registered inside the range -> created a case -> exported -> paid (each step also did the ones before it)
    funnelSql(since, now, dentist),
    // 2 retention: how many dentists signed up in each week
    sql`select ${week('u.created_at')} as cw, count(*) as n from users u where ${dentist} and u.created_at >= ${cohortStart} and u.created_at <= ${now} group by 1`,
    // 3 retention: dentists active (an event or their last sign-in) in each week after signing up
    sql`with c as (select u.id as id, ${week('u.created_at')} as cw from users u where ${dentist} and u.created_at >= ${cohortStart} and u.created_at <= ${now}),
        a as (
          select e.user_id as uid, ${week('e.occurred_at')} as aw from usage_events e join c on c.id = e.user_id where e.occurred_at >= ${cohortStart} and e.occurred_at <= ${now}
          union
          select u.id as uid, ${week('u.last_login_at')} as aw from users u join c on c.id = u.id where u.last_login_at >= ${cohortStart} and u.last_login_at <= ${now}
        )
        select c.cw as cw, a.aw - c.cw as k, count(distinct c.id) as n from c join a on a.uid = c.id and a.aw >= c.cw group by 1, 2`,
    // 4 revenue by month (Egypt's calendar) and track
    sql`select ${localMonthSql(sql.raw('r.decided_at'), now)} as m, r.kind as kind, coalesce(sum(r.amount), 0) as amount
        from payment_requests r where r.status = 'approved' and r.decided_at >= ${revenueStart} and r.decided_at <= ${now} group by 1, 2`,
    // 5 specialties: dentists per main specialty
    sql`select u.main_specialty as s, count(*) as n from users u where ${dentist} and u.main_specialty is not null group by 1`,
    // 6 specialties: cases first seen / first exported inside the range
    sql`select f.specialty as s,
          coalesce(sum(case when f.created_at >= ${since} and f.created_at <= ${now} then 1 else 0 end), 0) as cases,
          coalesce(sum(case when f.first_exported_at >= ${since} and f.first_exported_at <= ${now} then 1 else 0 end), 0) as exports
        from case_fingerprints f join users u on u.id = f.user_id
        where ${dentist} and f.specialty is not null group by 1`,
    // 7 export formats (one count per format of every export event)
    sql`select j.value as format, count(*) as n
        from usage_events e join users u on u.id = e.user_id, json_each(e.data, '$.formats') j
        where ${dentist} and e.type = 'case_exported' and e.occurred_at >= ${since} and e.occurred_at <= ${now} group by 1`,
    // 8 feature use: the range and the previous range of the same length in one pass (distinct dentists and uses of each)
    sql`select json_extract(e.data, '$.feature') as feature,
          count(case when e.occurred_at >= ${since} then 1 end) as uses,
          count(distinct case when e.occurred_at >= ${since} then e.user_id end) as dentists,
          count(case when e.occurred_at < ${since} then 1 end) as prev_uses,
          count(distinct case when e.occurred_at < ${since} then e.user_id end) as prev_dentists
        from usage_events e join users u on u.id = e.user_id
        where ${dentist} and e.type = 'feature_used' and e.occurred_at >= ${prevSince} and e.occurred_at <= ${now} group by 1`,
    // 9 busiest hours: cases created + exported per UTC hour (turned into Egypt's clock in JavaScript)
    sql`select e.occurred_at / 3600000 as h, count(*) as n
        from usage_events e join users u on u.id = e.user_id
        where ${dentist} and e.type in ('case_exported', 'case_created') and e.occurred_at >= ${since} and e.occurred_at <= ${now} group by 1`,
    // 10 governorates, 11 clinic types (all dentists)
    sql`select u.governorate as code, count(*) as n from users u where ${dentist} group by 1`,
    sql`select u.clinic_type as code, count(*) as n from users u where ${dentist} group by 1`,
    // 12 devices: one row per dentist and browser signature seen inside the range
    sql`select distinct s.user_id as uid, s.user_agent as ua from sessions s join users u on u.id = s.user_id where ${dentist} and s.last_used_at >= ${since} and s.last_used_at <= ${now}`,
    // 13 opportunities
    opportunityCountsSql(ctx),
    // 14 share-link funnel of outsiders: the range, 15 the previous range of the same length
    shareFunnelSql(since, now),
    shareFunnelSql(prevSince, since - 1),
    // 16 the same funnel for the dentists who registered in the previous range of the same length
    funnelSql(prevSince, since - 1, dentist),
    // 17 active dentists in the range and in the previous range: their last sign-in or any usage event falls inside the period
    sql`select
          coalesce(sum(case when (u.last_login_at >= ${since} and u.last_login_at <= ${now})
            or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${since} and e.occurred_at <= ${now}) then 1 else 0 end), 0) as active,
          coalesce(sum(case when (u.last_login_at >= ${prevSince} and u.last_login_at <= ${since - 1})
            or exists (select 1 from usage_events e where e.user_id = u.id and e.occurred_at >= ${prevSince} and e.occurred_at <= ${since - 1}) then 1 else 0 end), 0) as prev_active
        from users u where ${dentist}`,
    // 18 cases exported (export events): the range and the previous range in one pass
    sql`select
          count(case when e.occurred_at >= ${since} then 1 end) as n,
          count(case when e.occurred_at < ${since} then 1 end) as prev_n
        from usage_events e join users u on u.id = e.user_id
        where ${dentist} and e.type = 'case_exported' and e.occurred_at >= ${prevSince} and e.occurred_at <= ${now}`,
    // 19 where the dentists who registered in the range / the previous range came from: a shared link, a received file, an invite (a code, or a stage-specialist WhatsApp invite), or none of these.
    // One label per dentist (the first rule that fits), so the four always add up to the number registered.
    sql`select ${sql.join(
      SOURCE_PERIODS.flatMap((period) => SIGNUP_SOURCE_IDS.map((id) => sql.raw(`coalesce(sum(case when t.period = '${period}' and t.src = '${id}' then 1 else 0 end), 0) as ${sourceColumn(period, id)}`))),
      sql`, `,
    )}
        from (
          select case when u.created_at >= ${since} then 'cur' else 'prev' end as period,
            case when u.signup_source = 'share' then 'share' when u.signup_source = 'file' then 'file' when u.signup_source = 'portfolio' then 'portfolio' when u.signup_source in ('invite_step', 'team') or u.referred_by is not null then 'invite' else 'direct' end as src
          from users u where ${dentist} and u.created_at >= ${prevSince} and u.created_at <= ${now}
        ) t`,
  ], [
    // Retention: anonymous visit rows are kept 180 days (a write in the same call, after the reads)
    purgeOldVisitsSql(now),
  ]);

  // ---- funnel
  const counts = funnelCounts(funnel?.[0]);
  const prevCounts = funnelCounts(funnelPrev?.[0]);
  const funnelSteps = FUNNEL_STEP_IDS.map((id, i) => ({
    id,
    count: counts[i]!,
    prevCount: prevCounts[i]!,
    ofPrevious: i === 0 ? null : share(counts[i]!, counts[i - 1]!),
    ofRegistered: share(counts[i]!, counts[0]!),
  }));

  // ---- retention
  const sizes = new Map(cohortSizes!.map((r) => [num(r.cw), num(r.n)]));
  const activeBy = new Map(cohortActivity!.map((r) => [`${num(r.cw)}:${num(r.k)}`, num(r.n)]));
  const cohorts = Array.from({ length: RETENTION_WEEKS }, (_, i) => {
    const cw = firstWeek + i;
    return {
      weekStart: weekStartDate(cw),
      size: sizes.get(cw) ?? 0,
      active: Array.from({ length: RETENTION_WEEKS }, (_, k) => (cw + k > currentWeek ? null : (activeBy.get(`${cw}:${k}`) ?? 0))),
    };
  });

  // ---- revenue
  const byMonth = new Map<string, { plan: number; topup: number; pack: number }>();
  for (const r of revenue!) {
    const key = String(r.m);
    const slot = byMonth.get(key) ?? { plan: 0, topup: 0, pack: 0 };
    if (r.kind === 'plan' || r.kind === 'topup' || r.kind === 'pack') slot[r.kind] += num(r.amount);
    byMonth.set(key, slot);
  }
  const months = Array.from({ length: REVENUE_MONTHS }, (_, i) => {
    const month = monthKey(reportMonthStart(now, -(REVENUE_MONTHS - 1) + i));
    const slot = byMonth.get(month) ?? { plan: 0, topup: 0, pack: 0 };
    return { month, ...slot, total: slot.plan + slot.topup + slot.pack };
  });
  const revenueTotals = months.reduce((t, m) => ({ plan: t.plan + m.plan, topup: t.topup + m.topup, pack: t.pack + m.pack, total: t.total + m.total }), { plan: 0, topup: 0, pack: 0, total: 0 });

  // ---- specialties
  const spec = new Map<string, { specialty: string; dentists: number; cases: number; exports: number }>();
  const specOf = (code: string) => {
    let s = spec.get(code);
    if (!s) spec.set(code, (s = { specialty: code, dentists: 0, cases: 0, exports: 0 }));
    return s;
  };
  for (const r of specDentists!) specOf(String(r.s)).dentists = num(r.n);
  for (const r of specCases!) {
    const s = specOf(String(r.s));
    s.cases = num(r.cases);
    s.exports = num(r.exports);
  }
  const specialtyItems = [...spec.values()].filter((s) => s.dentists + s.cases + s.exports > 0).sort((a, b) => b.dentists - a.dentists || b.cases - a.cases || b.exports - a.exports || a.specialty.localeCompare(b.specialty));
  const withSpecialty = specDentists!.reduce((sum, r) => sum + num(r.n), 0);

  // ---- formats and features
  const formatCounts = new Map(formats!.map((r) => [String(r.format), num(r.n)]));
  const featureRows = new Map(features!.map((r) => [String(r.feature), r]));

  // ---- geography
  const distribution = (rows: Row[]) => ({
    items: rows
      .filter((r) => r.code !== null && r.code !== undefined)
      .map((r) => ({ code: String(r.code), dentists: num(r.n) }))
      .sort((a, b) => b.dentists - a.dentists || a.code.localeCompare(b.code)),
    unknown: rows.filter((r) => r.code === null || r.code === undefined).reduce((sum, r) => sum + num(r.n), 0),
  });
  const gov = distribution(governorates!);
  const clinic = distribution(clinicTypes!);

  // ---- devices
  const perType = new Map<DeviceType, Set<string>>();
  const everyone = new Set<string>();
  for (const r of devices!) {
    const uid = String(r.uid);
    everyone.add(uid);
    const type = classifyDevice(typeof r.ua === 'string' ? r.ua : null);
    const set = perType.get(type) ?? new Set<string>();
    set.add(uid);
    perType.set(type, set);
  }

  // ---- busiest hours
  const grid = buildActivityGrid(
    hours!.map((r) => ({ hour: num(r.h), n: num(r.n) })),
    DEFAULT_TIMEZONE,
  );

  const opp = opportunities?.[0] ?? {};

  return {
    range,
    computedAt: new Date(now).toISOString(),
    totals: { dentists: num(totals?.[0]?.n) },
    funnel: { steps: funnelSteps },
    retention: { weeks: RETENTION_WEEKS, cohorts },
    revenue: { months, totals: revenueTotals },
    specialties: { items: specialtyItems, dentistsWithoutSpecialty: Math.max(0, num(totals?.[0]?.n) - withSpecialty) },
    formats: EXPORT_FORMATS.map((format) => ({ format, exports: formatCounts.get(format) ?? 0 })),
    features: FEATURES.map((feature) => ({ feature, uses: num(featureRows.get(feature)?.uses), dentists: num(featureRows.get(feature)?.dentists) })).sort((a, b) => b.uses - a.uses || a.feature.localeCompare(b.feature)),
    featureAdoption: {
      items: FEATURES.map((feature) => {
        const row = featureRows.get(feature);
        return { feature, dentists: num(row?.dentists), uses: num(row?.uses), prevDentists: num(row?.prev_dentists), prevUses: num(row?.prev_uses) };
      }).sort((a, b) => b.uses - a.uses || b.dentists - a.dentists || b.prevUses - a.prevUses || a.feature.localeCompare(b.feature)),
    },
    shareFunnel: { ...toShareFunnel(shareNow?.[0]), prev: toShareFunnel(sharePrev?.[0]) },
    activity: { timezone: DEFAULT_TIMEZONE, total: grid.flat().reduce((a, b) => a + b, 0), grid, activeDentists: num(activeRows?.[0]?.active), prevActiveDentists: num(activeRows?.[0]?.prev_active) },
    exports: { count: num(exportRows?.[0]?.n), prevCount: num(exportRows?.[0]?.prev_n) },
    signupSources: { ...toSignupSources(sourceRows?.[0], 'cur'), prev: toSignupSources(sourceRows?.[0], 'prev') },
    geography: { governorates: gov.items, governoratesUnknown: gov.unknown, clinicTypes: clinic.items, clinicTypesUnknown: clinic.unknown },
    devices: {
      dentists: everyone.size,
      items: DEVICE_TYPES.map((type) => ({ type, dentists: perType.get(type)?.size ?? 0 }))
        .filter((d) => d.dentists > 0)
        .sort((a, b) => b.dentists - a.dentists),
    },
    opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: num(opp[id]) })),
  };
}
