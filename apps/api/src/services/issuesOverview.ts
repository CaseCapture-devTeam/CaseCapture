import { sql, type SQL } from 'drizzle-orm';
import {
  ISSUE_REQUEST_KINDS,
  histPercentile,
  type BreakdownCell,
  type IssueBreakdownDim,
  type IssueRequestKind,
  type IssuesDrillResponse,
  type IssuesOverviewResponse,
  type KindTiming,
  type WorstPlace,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS } from '../lib/billingMath.js';
import { reportRowOf } from './issues.js';

type Row = Record<string, unknown>;
type StatDim = Exclude<IssueBreakdownDim, 'kind' | 'status'>;

const dayString = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** A place needs at least this many requests, failures and devices before it can be called "the worst" (a handful of requests proves nothing). */
export const WORST_MIN_REQUESTS = 40;
export const WORST_MIN_FAILED = 4;
export const WORST_MIN_DEVICES = 2;
/** How many cells of each breakdown the Console shows. */
const SHOWN = 8;

/** How a stats dimension reads from `issue_request_stats` (alias `s`): the value a cell is asked for by, its label, and the SQL that picks it. */
const DIMS: Record<StatDim, { select: SQL; group: SQL; where: (value: string) => SQL; cell: (r: Row) => { value: string; label: string } }> = {
  provider: {
    select: sql`s.asn as a, s.as_org as b`,
    group: sql`s.asn, s.as_org`,
    where: (v) => (v === '-' ? sql`s.asn is null` : sql`s.asn = ${Number(v)}`),
    cell: (r) => (r.a === null || r.a === undefined ? { value: '-', label: '' } : { value: String(r.a), label: `${r.b ? String(r.b) : 'AS' + String(r.a)} (AS${String(r.a)})` }),
  },
  region: {
    select: sql`s.country as a, s.region as b`,
    group: sql`s.country, s.region`,
    where: (v) => {
      if (v === '-') return sql`s.country is null`;
      const [country, region = ''] = v.split('|');
      return region ? sql`(s.country = ${country} and s.region = ${region})` : sql`(s.country = ${country} and s.region is null)`;
    },
    cell: (r) => (r.a === null || r.a === undefined ? { value: '-', label: '' } : { value: r.b ? `${String(r.a)}|${String(r.b)}` : String(r.a), label: r.b ? `${String(r.b)}, ${String(r.a)}` : String(r.a) }),
  },
  colo: { select: sql`s.colo as a, null as b`, group: sql`s.colo`, where: (v) => (v === '-' ? sql`s.colo is null` : sql`s.colo = ${v}`), cell: (r) => (r.a === null || r.a === undefined ? { value: '-', label: '' } : { value: String(r.a), label: String(r.a) }) },
  formFactor: { select: sql`s.form_factor as a, null as b`, group: sql`s.form_factor`, where: (v) => sql`s.form_factor = ${v}`, cell: (r) => ({ value: String(r.a), label: String(r.a) }) },
  os: { select: sql`s.os as a, null as b`, group: sql`s.os`, where: (v) => (v === '-' ? sql`s.os is null` : sql`s.os = ${v}`), cell: (r) => (r.a === null || r.a === undefined ? { value: '-', label: '' } : { value: String(r.a), label: String(r.a) }) },
  browser: { select: sql`s.browser as a, null as b`, group: sql`s.browser`, where: (v) => (v === '-' ? sql`s.browser is null` : sql`s.browser = ${v}`), cell: (r) => (r.a === null || r.a === undefined ? { value: '-', label: '' } : { value: String(r.a), label: String(r.a) }) },
};
const STAT_DIMS = Object.keys(DIMS) as StatDim[];

/** The same dimension asked of `issue_reports` (alias `r`). */
function reportWhere(dim: IssueBreakdownDim, value: string): SQL {
  switch (dim) {
    case 'provider':
      return value === '-' ? sql`r.asn is null` : sql`r.asn = ${Number(value)}`;
    case 'region': {
      if (value === '-') return sql`r.country is null`;
      const [country, region = ''] = value.split('|');
      return region ? sql`(r.country = ${country} and r.region = ${region})` : sql`(r.country = ${country} and r.region is null)`;
    }
    case 'colo':
      return value === '-' ? sql`r.colo is null` : sql`r.colo = ${value}`;
    case 'formFactor':
      return sql`r.form_factor = ${value}`;
    case 'os':
      return value === '-' ? sql`r.os is null` : sql`r.os = ${value}`;
    case 'browser':
      return value === '-' ? sql`r.browser is null` : sql`r.browser = ${value}`;
    case 'kind':
      return sql`r.facts_json like ${`%"kind":"${value}"%`}`;
    case 'status':
      return sql`(r.facts_json like ${`%"status":${value}%`} or r.facts_json like ${`%"reason":"${value}"%`})`;
  }
}

/** The same dimension asked of `issue_request_stats` for a drill-down or the worst place's own facts. */
function statsWhere(dim: IssueBreakdownDim, value: string): SQL {
  if (dim === 'kind') return sql`s.kind = ${value}`;
  if (dim === 'status') return sql`exists (select 1 from json_each(s.codes) j where j.key = ${value})`;
  return DIMS[dim].where(value);
}

const cellOf = (dim: StatDim, r: Row): BreakdownCell => {
  const c = DIMS[dim].cell(r);
  return { value: c.value, label: c.label, requests: num(r.n), failed: num(r.failed), slow: num(r.slow), devices: num(r.devices_failed) };
};

/**
 * The Issues tab's analysis, from the daily request tallies: failure and slow rates (against the period before), p50 / p95 per request kind, breakdowns by internet provider, region,
 * data center, device type, system, browser and status / reason, and the one place that stands out most. Two database calls (the second only to explain the worst place).
 */
export async function getIssuesOverview(db: Db, now: number, days: 7 | 30): Promise<IssuesOverviewResponse> {
  const from = dayString(now - (days - 1) * DAY_MS);
  const prevFrom = dayString(now - (2 * days - 1) * DAY_MS);
  const since = now - days * DAY_MS;
  const base = sql`from issue_request_stats s where s.day >= ${from}`;
  const cellsSql = (dim: StatDim, limit: number) =>
    sql`select ${DIMS[dim].select}, sum(s.n) as n, sum(s.failed) as failed, sum(s.slow) as slow, count(distinct case when s.failed > 0 then s.device_id end) as devices_failed, count(distinct s.device_id) as devices_all
        ${base} group by ${DIMS[dim].group} order by sum(s.failed) desc, sum(s.n) desc limit ${limit}`;
  const results = await selectBatch(db, [
    sql`select coalesce(sum(s.n), 0) as n, coalesce(sum(s.failed), 0) as failed, coalesce(sum(s.slow), 0) as slow, count(distinct s.device_id) as devices ${base}`,
    sql`select coalesce(sum(s.n), 0) as n, coalesce(sum(s.failed), 0) as failed, coalesce(sum(s.slow), 0) as slow from issue_request_stats s where s.day >= ${prevFrom} and s.day < ${from}`,
    sql`select count(*) as c from issue_reports where created_at >= ${since}`,
    sql`select s.kind, sum(s.n) as n, sum(s.failed) as failed, sum(s.slow) as slow ${base} group by s.kind`,
    sql`select s.kind, cast(j.key as integer) as b, sum(j.value) as c from issue_request_stats s, json_each(s.hist) j where s.day >= ${from} group by s.kind, j.key`,
    sql`select j.key as code, sum(j.value) as c from issue_request_stats s, json_each(s.codes) j where s.day >= ${from} group by j.key order by c desc limit ${SHOWN}`,
    ...STAT_DIMS.map((d) => cellsSql(d, 30)),
  ]);
  const [totalRow, prevRow, reportRow, kindRows, histRows, codeRows, ...dimRows] = results;
  const totals = { requests: num(totalRow?.[0]?.n), failed: num(totalRow?.[0]?.failed), slow: num(totalRow?.[0]?.slow), devices: num(totalRow?.[0]?.devices) };

  const hist = new Map<string, number[]>();
  for (const h of histRows ?? []) {
    const arr = hist.get(String(h.kind)) ?? new Array(10).fill(0);
    const b = num(h.b);
    if (b >= 0 && b < arr.length) arr[b] += num(h.c);
    hist.set(String(h.kind), arr);
  }
  const byKind: KindTiming[] = ISSUE_REQUEST_KINDS.map((kind) => {
    const r = (kindRows ?? []).find((x) => x.kind === kind);
    const h = hist.get(kind) ?? [];
    return { kind, requests: num(r?.n), failed: num(r?.failed), slow: num(r?.slow), p50Ms: histPercentile(h, 0.5), p95Ms: histPercentile(h, 0.95) };
  })
    .filter((k) => k.requests > 0)
    .sort((a, b) => b.requests - a.requests);

  const breakdowns = {} as IssuesOverviewResponse['breakdowns'];
  const allCells = {} as Record<StatDim, (BreakdownCell & { devicesAll: number })[]>;
  STAT_DIMS.forEach((dim, i) => {
    const rows = dimRows[i] ?? [];
    allCells[dim] = rows.map((r) => ({ ...cellOf(dim, r), devicesAll: num(r.devices_all) }));
    breakdowns[dim] = allCells[dim].slice(0, SHOWN).map(({ devicesAll: _unused, ...c }) => ({ ...c, label: c.label || '-' }));
  });
  breakdowns.status = (codeRows ?? []).map((r) => ({ value: String(r.code), label: String(r.code), requests: num(r.c), failed: num(r.c), slow: 0, devices: 0 }));

  const worstPick = pickWorst(allCells, totals);
  const worst = worstPick ? await explainWorst(db, worstPick, from) : null;
  return {
    days,
    totals: { ...totals, reports: num(reportRow?.[0]?.c), previous: { requests: num(prevRow?.[0]?.n), failed: num(prevRow?.[0]?.failed), slow: num(prevRow?.[0]?.slow) } },
    byKind,
    breakdowns,
    worst,
  };
}

interface Pick {
  dim: StatDim;
  value: string;
  label: string;
  rate: number;
  elsewhereRate: number;
  times: number;
  failed: number;
}

/** The cell whose failure rate is the most times higher than everywhere else (enough requests, failures and devices to mean something, at least twice as high). */
export function pickWorst(cells: Record<StatDim, { value: string; label: string; requests: number; failed: number; devicesAll: number }[]>, totals: { requests: number; failed: number }): Pick | null {
  let best: Pick | null = null;
  for (const dim of STAT_DIMS) {
    for (const c of cells[dim] ?? []) {
      if (c.value === '-' || c.requests < WORST_MIN_REQUESTS || c.failed < WORST_MIN_FAILED || c.devicesAll < WORST_MIN_DEVICES) continue;
      const restRequests = totals.requests - c.requests;
      if (restRequests <= 0) continue;
      const rate = c.failed / c.requests;
      const elsewhereRate = (totals.failed - c.failed) / restRequests;
      const times = elsewhereRate === 0 ? 999 : Math.min(999, rate / elsewhereRate);
      if (times < 2) continue;
      if (!best || times > best.times || (times === best.times && c.failed > best.failed)) best = { dim, value: c.value, label: c.label, rate, elsewhereRate, times, failed: c.failed };
    }
  }
  return best;
}

async function explainWorst(db: Db, p: Pick, from: string): Promise<WorstPlace> {
  const cond = sql`s.day >= ${from} and ${DIMS[p.dim].where(p.value)}`;
  const [kind, reason, mostBuild, firstBuild] = await selectBatch(db, [
    sql`select s.kind, sum(s.failed) as f from issue_request_stats s where ${cond} group by s.kind order by f desc limit 1`,
    sql`select j.key as code, sum(j.value) as c from issue_request_stats s, json_each(s.codes) j where ${cond} group by j.key order by c desc limit 1`,
    sql`select s.build, sum(s.failed) as f from issue_request_stats s where ${cond} and s.failed > 0 and s.build is not null group by s.build order by f desc limit 1`,
    sql`select s.build from issue_request_stats s where ${cond} and s.failed > 0 and s.build is not null order by s.build_at is null, s.build_at asc limit 1`,
  ]);
  const topKind = kind?.[0] && num(kind[0].f) > 0 ? String(kind[0].kind) : null;
  return {
    dim: p.dim,
    value: p.value,
    label: p.label,
    rate: p.rate,
    elsewhereRate: p.elsewhereRate,
    times: p.times,
    topKind: topKind && (ISSUE_REQUEST_KINDS as readonly string[]).includes(topKind) ? (topKind as IssueRequestKind) : null,
    topReason: reason?.[0] ? String(reason[0].code) : null,
    sinceBuild: firstBuild?.[0]?.build ? String(firstBuild[0].build) : mostBuild?.[0]?.build ? String(mostBuild[0].build) : null,
    failed: p.failed,
  };
}

/** "Open the matching reports and dentists" for one cell of the analysis. */
export async function getIssuesDrill(db: Db, now: number, dim: IssueBreakdownDim, value: string, days: 7 | 30): Promise<IssuesDrillResponse> {
  if ((dim === 'kind' && !(ISSUE_REQUEST_KINDS as readonly string[]).includes(value)) || (dim === 'status' && !/^[a-z0-9_]{1,24}$/.test(value)) || (dim !== 'kind' && dim !== 'status' && value.length > 120)) {
    throw new ApiError(422, 'validation_failed', 'Some query parameters are invalid.', [{ path: 'value', code: 'invalid_value' }]);
  }
  const from = dayString(now - (days - 1) * DAY_MS);
  const since = now - days * DAY_MS;
  const REPORT_COLUMNS = sql`r.id, r.user_id, u.name as user_name, r.kind, r.signature, r.build, r.form_factor, r.os, r.browser, r.installed, r.note, r.country, r.region, r.asn, r.as_org, r.colo, r.http, r.net_type, r.occurred_at, r.created_at`;
  const [reports, fromReports, fromStats] = await selectBatch(db, [
    sql`select ${REPORT_COLUMNS} from issue_reports r left join users u on u.id = r.user_id where r.created_at >= ${since} and ${reportWhere(dim, value)} order by r.created_at desc limit 50`,
    sql`select r.user_id as id, u.name as name, count(*) as c from issue_reports r left join users u on u.id = r.user_id where r.created_at >= ${since} and ${reportWhere(dim, value)} group by r.user_id, u.name`,
    sql`select s.user_id as id, u.name as name, sum(s.failed) as f from issue_request_stats s left join users u on u.id = s.user_id where s.day >= ${from} and s.failed > 0 and ${statsWhere(dim, value)} group by s.user_id, u.name`,
  ]);
  const map = new Map<string, { id: string; name: string; reports: number; failedRequests: number }>();
  for (const r of fromReports ?? []) map.set(String(r.id), { id: String(r.id), name: r.name === null ? '' : String(r.name), reports: num(r.c), failedRequests: 0 });
  for (const r of fromStats ?? []) {
    const cur = map.get(String(r.id)) ?? { id: String(r.id), name: r.name === null ? '' : String(r.name), reports: 0, failedRequests: 0 };
    cur.failedRequests = num(r.f);
    map.set(cur.id, cur);
  }
  const dentists = [...map.values()].sort((a, b) => b.failedRequests + b.reports - (a.failedRequests + a.reports)).slice(0, 50);
  return { reports: (reports ?? []).map(reportRowOf), dentists };
}
