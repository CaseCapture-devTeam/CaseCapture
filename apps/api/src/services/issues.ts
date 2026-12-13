import { sql, type SQL } from 'drizzle-orm';
import {
  ISSUE_DEVICE_DAILY_MAX,
  ISSUE_FACTS_MAX_BYTES,
  ISSUE_FORM_FACTORS,
  ISSUE_KINDS,
  ISSUE_RETENTION_DAYS,
  ISSUE_STATUSES,
  ISSUE_USER_REPORT_RETENTION_DAYS,
  ISSUE_USER_REPORTS_PER_DAY,
  buildTimeOf,
  scrubDeep,
  type IssueDetailResponse,
  type IssueFormFactor,
  type IssueGroup,
  type IssueKind,
  type IssueNetwork,
  type IssuePatch,
  type IssueReportFull,
  type IssueReportRow,
  type IssueStatus,
  type IssuesListQuery,
  type IssuesListResponse,
  type PostIssuesAnswer,
  type PostIssuesBody,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, queryRows, runAtomic, runAtomicProbe, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS } from '../lib/billingMath.js';
import { auditStmt, type AuditCtx } from './audit.js';

type Row = Record<string, unknown>;

/* ------------------------------ what Cloudflare knows about the request ------------------------------ */

const cleanWord = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = v.trim().replace(/[\u0000-\u001f]/g, '').slice(0, max);
  return t || null;
};

/**
 * Cloudflare's own facts about a request (`request.cf`): the country, region, internet provider (ASN number and name), data center and protocol. The IP address is NOT among
 * the things kept. The app keeps the request's `cf` object aside before any middleware can replace the request (`c.get('cf')`). Missing on Node and in most tests: then every field is null.
 */
export function networkFacts(cfFacts: unknown, netType: string | null): IssueNetwork {
  const cf = (cfFacts && typeof cfFacts === 'object' ? cfFacts : {}) as Record<string, unknown>;
  const country = typeof cf.country === 'string' && /^[A-Za-z]{2}$/.test(cf.country) ? cf.country.toUpperCase() : null;
  const colo = typeof cf.colo === 'string' && /^[A-Za-z0-9]{2,5}$/.test(cf.colo) ? cf.colo.toUpperCase() : null;
  const asn = typeof cf.asn === 'number' && Number.isInteger(cf.asn) && cf.asn > 0 && cf.asn < 4_294_967_296 ? cf.asn : null;
  return {
    country,
    region: cleanWord(cf.region, 80),
    asn,
    asOrg: cleanWord(cf.asOrganization, 80),
    colo,
    http: cleanWord(cf.httpProtocol, 12),
    netType,
  };
}

/* ------------------------------ receiving reports ------------------------------ */

const dayString = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The server's own pass over a report's facts: every string is scrubbed again, and facts that are still too big are replaced by a marker. */
function cleanFacts(facts: Record<string, unknown>): Record<string, unknown> {
  const clean = scrubDeep(facts) as Record<string, unknown>;
  return JSON.stringify(clean).length <= ISSUE_FACTS_MAX_BYTES ? clean : { truncated: true };
}

/**
 * Stores a device's reports and tallies. ONE batch (one database call on D1): each report is inserted only while the device is under its daily limit (the limit is counted INSIDE the
 * batch, so it is exact), the group row is created or updated for every report that is really stored (a "fixed" group that returns on a newer build is opened again), the counts of
 * each touched group are worked out again from the reports, and the day's request totals replace the older ones. A repeated send changes nothing but the group's "last seen".
 */
export async function ingestIssues(db: Db, userId: string, body: PostIssuesBody, net: IssueNetwork, now: number): Promise<PostIssuesAnswer> {
  const buildAt = buildTimeOf(body.build);
  const dev = body.device;
  const seenIds = new Set<string>();
  const reports = body.reports.filter((r) => (seenIds.has(r.id) ? false : (seenIds.add(r.id), true)));
  const since = now - DAY_MS;
  const items: BatchItem<'sqlite'>[] = [];

  for (const r of reports) {
    const isUser = r.kind === 'user_report';
    const under = isUser
      ? sql`(select count(*) from issue_reports where user_id = ${userId} and kind = 'user_report' and created_at > ${since}) < ${ISSUE_USER_REPORTS_PER_DAY}`
      : sql`(select count(*) from issue_reports where device_id = ${body.deviceId} and kind <> 'user_report' and created_at > ${since}) < ${ISSUE_DEVICE_DAILY_MAX}`;
    const note = isUser && r.note ? r.note.trim().slice(0, 500) || null : null;
    items.push(
      db.run(sql`insert or ignore into issue_reports (id, user_id, device_id, kind, signature, build, build_at, form_factor, os, browser, installed, device_json, facts_json, note,
          country, region, asn, as_org, colo, http, net_type, occurred_at, created_at)
        select ${r.id}, ${userId}, ${body.deviceId}, ${r.kind}, ${r.signature}, ${body.build}, ${buildAt}, ${dev.formFactor}, ${dev.os}, ${dev.browser}, ${dev.installed === null ? null : dev.installed ? 1 : 0},
          ${JSON.stringify(dev)}, ${JSON.stringify(cleanFacts(r.facts))}, ${note},
          ${net.country}, ${net.region}, ${net.asn}, ${net.asOrg}, ${net.colo}, ${net.http}, ${dev.netType}, ${Math.min(r.at, now)}, ${now}
        where ${under}`),
    );
  }

  // One group row per signature (from the newest report of it in this send), only when that report is really stored.
  const latest = new Map<string, (typeof reports)[number]>();
  for (const r of reports) latest.set(r.signature, r);
  for (const [signature, r] of latest) {
    const reopens = sql`issues.status = 'fixed' and issues.fixed_build_at is not null and excluded.last_build_at is not null and excluded.last_build_at > issues.fixed_build_at`;
    items.push(
      db.run(sql`insert into issues (signature, kind, first_seen, last_seen, status, count_reports, count_users, count_devices, last_build, last_build_at, sample_report_id, updated_at)
        select ${signature}, ${r.kind}, ${now}, ${now}, 'new', 0, 0, 0, ${body.build}, ${buildAt}, ${r.id}, ${now}
        where exists (select 1 from issue_reports where id = ${r.id} and user_id = ${userId})
        on conflict (signature) do update set
          last_seen = max(issues.last_seen, excluded.last_seen),
          status = case when ${reopens} then 'new' else issues.status end,
          reopened_at = case when ${reopens} then excluded.last_seen else issues.reopened_at end,
          last_build = case when excluded.last_build_at is not null and (issues.last_build_at is null or excluded.last_build_at >= issues.last_build_at) then excluded.last_build else issues.last_build end,
          last_build_at = case when excluded.last_build_at is not null and (issues.last_build_at is null or excluded.last_build_at >= issues.last_build_at) then excluded.last_build_at else issues.last_build_at end,
          sample_report_id = excluded.sample_report_id,
          updated_at = excluded.updated_at`),
      db.run(sql`update issues set
          count_reports = (select count(*) from issue_reports where signature = ${signature}),
          count_users = (select count(distinct user_id) from issue_reports where signature = ${signature}),
          count_devices = (select count(distinct device_id) from issue_reports where signature = ${signature})
        where signature = ${signature}`),
    );
  }

  // The day's request totals: ABSOLUTE numbers, so the newest replaces the older (a device cannot overwrite another account's row).
  const today = dayString(now);
  const earliest = dayString(now - 2 * DAY_MS);
  for (const t of body.tallies) {
    if (t.day < earliest || t.day > today) continue;
    for (const [kind, k] of Object.entries(t.kinds)) {
      if (!k) continue;
      items.push(
        db.run(sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, build, build_at, form_factor, os, browser, country, region, asn, as_org, colo, http, net_type, updated_at)
          values (${body.deviceId}, ${t.day}, ${kind}, ${userId}, ${k.n}, ${Math.min(k.failed, k.n)}, ${Math.min(k.slow, k.n)}, ${JSON.stringify(k.hist)}, ${JSON.stringify(k.codes)}, ${body.build}, ${buildAt}, ${dev.formFactor}, ${dev.os}, ${dev.browser},
            ${net.country}, ${net.region}, ${net.asn}, ${net.asOrg}, ${net.colo}, ${net.http}, ${dev.netType}, ${now})
          on conflict (device_id, day, kind) do update set n = excluded.n, failed = excluded.failed, slow = excluded.slow, hist = excluded.hist, codes = excluded.codes, build = excluded.build, build_at = excluded.build_at,
            form_factor = excluded.form_factor, os = excluded.os, browser = excluded.browser, country = excluded.country, region = excluded.region, asn = excluded.asn, as_org = excluded.as_org, colo = excluded.colo,
            http = excluded.http, net_type = excluded.net_type, updated_at = excluded.updated_at
          where issue_request_stats.user_id = excluded.user_id`),
      );
    }
  }

  if (items.length === 0) return { accepted: 0, dropped: 0 };
  const ids = reports.map((r) => r.id);
  let probeIndex: number | null = null;
  if (ids.length > 0) {
    probeIndex = items.length;
    items.push(db.all(sql`select count(*) as c from issue_reports where user_id = ${userId} and id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`));
  }
  const result = await runAtomicProbe(db, items, probeIndex);
  if (!result.ok) throw new ApiError(409, 'concurrent_update', 'Please try again.');
  const accepted = probeIndex === null ? 0 : num(result.probe[0]?.c);
  return { accepted, dropped: Math.max(0, ids.length - accepted) };
}

/* ------------------------------ reading ------------------------------ */

const asKind = (v: unknown): IssueKind => ((ISSUE_KINDS as readonly string[]).includes(String(v)) ? (v as IssueKind) : 'app_error');
const asStatus = (v: unknown): IssueStatus => ((ISSUE_STATUSES as readonly string[]).includes(String(v)) ? (v as IssueStatus) : 'new');
const asForm = (v: unknown): IssueFormFactor => ((ISSUE_FORM_FACTORS as readonly string[]).includes(String(v)) ? (v as IssueFormFactor) : 'unknown');
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function groupOf(r: Row): IssueGroup {
  return {
    signature: String(r.signature),
    kind: asKind(r.kind),
    status: asStatus(r.status),
    firstSeen: num(r.first_seen),
    lastSeen: num(r.last_seen),
    reports: num(r.count_reports),
    dentists: num(r.count_users),
    devices: num(r.count_devices),
    lastBuild: str(r.last_build),
    fixedBuild: str(r.fixed_build),
    ownerNote: str(r.owner_note),
    reopenedAt: r.reopened_at === null || r.reopened_at === undefined ? null : num(r.reopened_at),
  };
}

export function reportRowOf(r: Row): IssueReportRow {
  return {
    id: String(r.id),
    kind: asKind(r.kind),
    signature: String(r.signature),
    build: str(r.build),
    formFactor: asForm(r.form_factor),
    os: str(r.os),
    browser: str(r.browser),
    installed: r.installed === null || r.installed === undefined ? null : num(r.installed) === 1,
    createdAt: num(r.created_at),
    occurredAt: num(r.occurred_at),
    note: str(r.note),
    country: str(r.country),
    region: str(r.region),
    asn: r.asn === null || r.asn === undefined ? null : num(r.asn),
    asOrg: str(r.as_org),
    colo: str(r.colo),
    http: str(r.http),
    netType: str(r.net_type),
    dentist: r.user_id ? { id: String(r.user_id), name: str(r.user_name) ?? '' } : null,
  };
}

const parseObject = (text: unknown): Record<string, unknown> => {
  try {
    const v = JSON.parse(String(text));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const REPORT_COLUMNS = sql`r.id, r.user_id, u.name as user_name, r.kind, r.signature, r.build, r.form_factor, r.os, r.browser, r.installed, r.note, r.country, r.region, r.asn, r.as_org, r.colo, r.http, r.net_type, r.occurred_at, r.created_at`;

export async function listIssues(db: Db, q: IssuesListQuery, now: number): Promise<IssuesListResponse> {
  const since = now - q.days * DAY_MS;
  const startOfDay = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const where: SQL[] = [sql`g.last_seen >= ${since}`];
  if (q.kind) where.push(sql`g.kind = ${q.kind}`);
  if (q.status) where.push(sql`g.status = ${q.status}`);
  if (q.q) where.push(sql`g.signature like ${`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`} escape '\\'`);
  if (q.build || q.formFactor) {
    const inner: SQL[] = [sql`r.signature = g.signature`, sql`r.created_at >= ${since}`];
    if (q.build) inner.push(sql`r.build = ${q.build}`);
    if (q.formFactor) inner.push(sql`r.form_factor = ${q.formFactor}`);
    where.push(sql`exists (select 1 from issue_reports r where ${sql.join(inner, sql` and `)})`);
  }
  const [groups, tiles, top] = await selectBatch(db, [
    sql`select g.* from issues g where ${sql.join(where, sql` and `)} order by g.last_seen desc limit 200`,
    sql`select (select count(*) from issues where first_seen >= ${now - 7 * DAY_MS}) as new_groups,
        (select count(distinct user_id) from issue_reports where created_at >= ${since}) as dentists,
        (select count(*) from issue_reports where created_at >= ${startOfDay}) as today`,
    sql`select form_factor, count(*) as c from issue_reports where created_at >= ${since} and form_factor <> 'unknown' group by form_factor order by c desc limit 1`,
  ]);
  return {
    tiles: {
      newGroups7d: num(tiles?.[0]?.new_groups),
      dentistsAffected: num(tiles?.[0]?.dentists),
      topFormFactor: top?.[0] ? asForm(top[0].form_factor) : null,
      reportsToday: num(tiles?.[0]?.today),
    },
    groups: (groups ?? []).map(groupOf),
  };
}

export async function getIssue(db: Db, signature: string): Promise<IssueDetailResponse> {
  const [group, sample, list] = await selectBatch(db, [
    sql`select * from issues where signature = ${signature}`,
    sql`select ${REPORT_COLUMNS}, r.device_json, r.facts_json from issue_reports r left join users u on u.id = r.user_id where r.signature = ${signature}
        order by (r.id = (select sample_report_id from issues where signature = ${signature})) desc, r.created_at desc limit 1`,
    sql`select ${REPORT_COLUMNS} from issue_reports r left join users u on u.id = r.user_id where r.signature = ${signature} order by r.created_at desc limit 50`,
  ]);
  if (!group?.[0]) throw new ApiError(404, 'not_found', 'Issue not found.');
  const s = sample?.[0];
  const full: IssueReportFull | null = s ? { ...reportRowOf(s), device: parseObject(s.device_json), facts: parseObject(s.facts_json) } : null;
  return { group: groupOf(group[0]), sample: full, reports: (list ?? []).map(reportRowOf) };
}

/** The reports of the last `days` days as flat rows for the CSV (without the facts: those are for the Console's drawer). */
export async function exportIssueReports(db: Db, now: number, days: number, limit: number) {
  const rows = await queryRows<Row>(
    db,
    sql`select ${REPORT_COLUMNS} from issue_reports r left join users u on u.id = r.user_id where r.created_at >= ${now - days * DAY_MS} order by r.created_at desc limit ${limit}`,
  );
  return rows.map(reportRowOf);
}

/* ------------------------------ the owner's changes ------------------------------ */

/** Status, "fixed in build" and note of one group. ONE guarded batch with its audit line. Moving a group away from `fixed` clears the build it was fixed in. */
export async function patchIssue(db: Db, ctx: AuditCtx, signature: string, patch: IssuePatch, defaultBuild: string | null): Promise<IssueGroup> {
  const [before] = await queryRows<Row>(db, sql`select * from issues where signature = ${signature}`);
  if (!before) throw new ApiError(404, 'not_found', 'Issue not found.');
  const prevStatus = asStatus(before.status);
  const status = patch.status ?? prevStatus;
  // The build a group was fixed in only means something while it is fixed (a manual build without a status is kept as typed; a fixed group with none takes the running one).
  const existing = before.fixed_build === null || before.fixed_build === undefined ? null : String(before.fixed_build);
  const fixedBuild = status === 'fixed' ? (patch.fixedBuild !== undefined ? patch.fixedBuild : existing) ?? defaultBuild : null;
  const fixedBuildAt = buildTimeOf(fixedBuild);
  const ownerNote = patch.ownerNote === undefined ? (before.owner_note === null || before.owner_note === undefined ? null : String(before.owner_note)) : patch.ownerNote || null;
  const reopenedAt = status === 'fixed' || before.reopened_at === null || before.reopened_at === undefined ? null : num(before.reopened_at);
  await runAtomic(db, [
    guard(db, sql`(select updated_at from issues where signature = ${signature}) = ${num(before.updated_at)}`),
    db.run(sql`update issues set status = ${status}, fixed_build = ${fixedBuild}, fixed_build_at = ${fixedBuildAt}, owner_note = ${ownerNote},
        reopened_at = ${reopenedAt}, updated_at = ${ctx.now} where signature = ${signature}`),
    auditStmt(db, ctx, 'issue.update', { type: 'issue', id: signature }, { status: prevStatus, fixedBuild: before.fixed_build ?? null }, { status, fixedBuild }, { noteChanged: patch.ownerNote !== undefined }),
  ]);
  const [after] = await queryRows<Row>(db, sql`select * from issues where signature = ${signature}`);
  if (!after) throw new ApiError(404, 'not_found', 'Issue not found.');
  return groupOf(after);
}

/* ------------------------------ the daily clean-up ------------------------------ */

/**
 * Removes old reports (30 days; a dentist's own "Report a problem" 90) and old request tallies (30 days), works the counts of every group out again from what is left, and drops groups that
 * are still new, hold no report any more and were last seen more than 90 days ago. ONE batch. Idempotent: the next daily firing simply runs it again.
 */
export async function pruneIssues(db: Db, now: number): Promise<{ ok: true }> {
  await runAtomic(db, [
    db.run(sql`delete from issue_reports where (kind <> 'user_report' and created_at < ${now - ISSUE_RETENTION_DAYS * DAY_MS}) or (kind = 'user_report' and created_at < ${now - ISSUE_USER_REPORT_RETENTION_DAYS * DAY_MS})`),
    db.run(sql`delete from issue_request_stats where day < ${dayString(now - ISSUE_RETENTION_DAYS * DAY_MS)}`),
    db.run(sql`update issues set
        count_reports = (select count(*) from issue_reports r where r.signature = issues.signature),
        count_users = (select count(distinct r.user_id) from issue_reports r where r.signature = issues.signature),
        count_devices = (select count(distinct r.device_id) from issue_reports r where r.signature = issues.signature),
        sample_report_id = (select r.id from issue_reports r where r.signature = issues.signature order by r.created_at desc limit 1)`),
    db.run(sql`delete from issues where status = 'new' and count_reports = 0 and last_seen < ${now - 90 * DAY_MS}`),
  ]);
  return { ok: true };
}

/** The weekly e-mail's issue numbers: groups first seen in the last 7 days, and the three with the most dentists. One call. */
export async function weeklyIssueLine(db: Db, now: number): Promise<{ newGroups: number; top: { signature: string; kind: IssueKind; dentists: number }[] }> {
  const [count, top] = await selectBatch(db, [
    sql`select count(*) as c from issues where first_seen >= ${now - 7 * DAY_MS}`,
    sql`select g.signature, g.kind, (select count(distinct r.user_id) from issue_reports r where r.signature = g.signature and r.created_at >= ${now - 7 * DAY_MS}) as dentists
        from issues g where g.last_seen >= ${now - 7 * DAY_MS} and g.status <> 'fixed' order by dentists desc, g.last_seen desc limit 3`,
  ]);
  return { newGroups: num(count?.[0]?.c), top: (top ?? []).map((r) => ({ signature: String(r.signature), kind: asKind(r.kind), dentists: num(r.dentists) })) };
}
