import { sql, type SQL } from 'drizzle-orm';
import {
  USAGE_FEATURES,
  USAGE_METER_FEATURE,
  emptyUsageCounters,
  emptyUsageStorage,
  mergeHostingPrices,
  projectStorageRunway,
  USAGE_BYTES_PER_GB,
  USAGE_FREE_FILE_STORE_GB,
  type HostingPrices,
  type UsageCounters,
  type UsageDentistDetail,
  type UsageDentistRow,
  type UsageDentists,
  type UsageFeature,
  type UsageStorage,
  type UsageSummary,
  USAGE_ANONYMOUS,
  USAGE_DENTIST_SORTS,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { rowsOfBatchEntry } from '../db/atomic.js';
import { appSettings } from '../db/schema.js';
import { num } from '../db/sql.js';
import { getSetting } from './settings.js';

/**
 * The owner's "Usage & hosting" answers, read from the meter's tables. Every read here is ONE database call (a batch of selects). Nothing in these answers can
 * carry a path, a case or a page: the tables hold only dentist ids, days, feature words and numbers (see services/meter.ts).
 */

type Row = Record<string, unknown>;
type Statement = ReturnType<Db['all']>;

const DAY_MS = 86_400_000;
export const HOSTING_PRICES_KEY = 'hosting_prices';

const COUNTER_COLUMNS: readonly [keyof UsageCounters, string][] = [
  ['requests', 'requests'],
  ['d1Reads', 'd1_reads'],
  ['d1Writes', 'd1_writes'],
  ['rowsRead', 'rows_read'],
  ['rowsWritten', 'rows_written'],
  ['kvReads', 'kv_reads'],
  ['kvWrites', 'kv_writes'],
  ['kvDeletes', 'kv_deletes'],
  ['kvBytes', 'kv_bytes'],
  ['bytesIn', 'bytes_in'],
  ['bytesOut', 'bytes_out'],
  ['cpuMs', 'cpu_ms'],
];
const STORAGE_COLUMNS: readonly [keyof UsageStorage, string][] = [
  ['teamBytes', 'team_bytes'],
  ['pagesBytes', 'pages_bytes'],
  ['shareBytes', 'share_bytes'],
  ['logoBytes', 'logo_bytes'],
  ['libraryBytes', 'library_bytes'],
];

/** `sum(requests) as requests, ...` for a table alias (a constant list, never user input). */
const sums = (alias = '') => sql.raw(COUNTER_COLUMNS.map(([, c]) => `coalesce(sum(${alias}${c}), 0) as ${c}`).join(', '));
const plain = (alias = '') => sql.raw(COUNTER_COLUMNS.map(([, c]) => `${alias}${c}`).join(', '));

const countersOf = (row: Row | undefined): UsageCounters => {
  const out = emptyUsageCounters();
  if (row) for (const [field, column] of COUNTER_COLUMNS) out[field] = num(row[column]);
  return out;
};
const storageOf = (row: Row | undefined, prefix = ''): UsageStorage => {
  const out = emptyUsageStorage();
  if (row) for (const [field, column] of STORAGE_COLUMNS) out[field] = num(row[prefix + column]);
  return out;
};
const addTo = (target: UsageCounters, add: UsageCounters) => {
  for (const [field] of COUNTER_COLUMNS) target[field] += add[field];
};

const dayString = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The last `days` UTC days up to and including today, and the same number of days before them. */
export function usagePeriods(now: number, days: number) {
  const to = dayString(now);
  const from = dayString(now - (days - 1) * DAY_MS);
  const previousTo = dayString(now - days * DAY_MS);
  const previousFrom = dayString(now - (2 * days - 1) * DAY_MS);
  return { from, to, previousFrom, previousTo };
}

const batch = async (db: Db, statements: Statement[]): Promise<Row[][]> => {
  const raw = (await db.batch(statements as unknown as [Statement, ...Statement[]])) as unknown as unknown[];
  return raw.map((entry) => rowsOfBatchEntry(entry));
};

const notMeter = sql`feature != ${USAGE_METER_FEATURE}`;

// ---------------------------------------------------------------- summary

export async function getUsageSummary(db: Db, now: number, days: number): Promise<UsageSummary> {
  const p = usagePeriods(now, days);
  const monthStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const [byFeature, perDay, active, storage, own, ai, held] = await batch(db, [
    db.all(sql`select feature, case when day >= ${p.from} then 1 else 0 end as cur, ${sums()} from usage_daily
      where day >= ${p.previousFrom} and day <= ${p.to} and ${notMeter} group by feature, cur`),
    db.all(sql`select day, ${sums()} from usage_daily where day >= ${p.from} and day <= ${p.to} and ${notMeter} group by day order by day`),
    db.all(sql`select count(distinct case when day >= ${p.from} then user_id end) as cur, count(distinct case when day < ${p.from} then user_id end) as prev
      from usage_daily where day >= ${p.previousFrom} and day <= ${p.to} and user_id != ${USAGE_ANONYMOUS} and ${notMeter} and requests > 0`),
    db.all(sql`select day, count(*) as dentists, coalesce(sum(team_bytes), 0) as team_bytes, coalesce(sum(pages_bytes), 0) as pages_bytes, coalesce(sum(share_bytes), 0) as share_bytes,
      coalesce(sum(logo_bytes), 0) as logo_bytes, coalesce(sum(library_bytes), 0) as library_bytes
      from usage_storage where day = (select max(day) from usage_storage)`),
    db.all(sql`select
      (select coalesce(sum(requests), 0) from usage_daily where feature = ${USAGE_METER_FEATURE} and day >= ${p.from} and day <= ${p.to}) as flushes,
      (select coalesce(sum(d1_writes), 0) from usage_daily where feature = ${USAGE_METER_FEATURE} and day >= ${p.from} and day <= ${p.to}) as d1_writes,
      (select coalesce(sum(rows_written), 0) from usage_daily where feature = ${USAGE_METER_FEATURE} and day >= ${p.from} and day <= ${p.to}) as rows_written,
      ((select count(*) from usage_daily) + (select count(*) from usage_storage)) as rows_stored,
      (select min(day) from usage_daily) as first_day`),
    // the AI reader of payment screenshots: this month's reads and their estimated cost (numbers only)
    db.all(sql`select count(*) as reads, coalesce(sum(cost_micro_usd), 0) as micro from receipt_reads where created_at >= ${monthStart}`),
    // the total held on each of the last 30 days (for "how long the included storage lasts")
    db.all(sql`select day, coalesce(sum(team_bytes + pages_bytes + share_bytes + logo_bytes + library_bytes), 0) as total from usage_storage
      where day >= ${dayString(now - 29 * DAY_MS)} and day <= ${p.to} group by day order by day`),
  ]);

  const totals = emptyUsageCounters();
  const previousTotals = emptyUsageCounters();
  const features = USAGE_FEATURES.map((feature) => {
    const current = countersOf((byFeature ?? []).find((r) => r.feature === feature && num(r.cur) === 1));
    const previous = countersOf((byFeature ?? []).find((r) => r.feature === feature && num(r.cur) === 0));
    addTo(totals, current);
    addTo(previousTotals, previous);
    return { feature: feature as UsageFeature, current, previous };
  });
  // a feature word the code no longer knows (an old row) still counts in the totals
  for (const row of byFeature ?? []) {
    if ((USAGE_FEATURES as readonly string[]).includes(String(row.feature))) continue;
    addTo(num(row.cur) === 1 ? totals : previousTotals, countersOf(row));
  }

  const storageRow = storage?.[0];
  const storageDay = storageRow && storageRow.day ? String(storageRow.day) : null;
  const ownRow = own?.[0];
  return {
    days,
    period: { from: p.from, to: p.to },
    previousPeriod: { from: p.previousFrom, to: p.previousTo },
    totals,
    previousTotals,
    features,
    perDay: (perDay ?? []).map((r) => ({ day: String(r.day), counters: countersOf(r) })),
    activeDentists: num(active?.[0]?.cur),
    previousActiveDentists: num(active?.[0]?.prev),
    storage: { day: storageDay, totals: storageOf(storageDay ? storageRow : undefined), dentistsHolding: storageDay ? num(storageRow?.dentists) : 0 },
    meterCost: {
      flushes: num(ownRow?.flushes),
      d1Writes: num(ownRow?.d1_writes),
      rowsWritten: num(ownRow?.rows_written),
      rowsStored: num(ownRow?.rows_stored),
      firstDay: ownRow?.first_day ? String(ownRow.first_day) : null,
    },
    aiReader: { reads: num(ai?.[0]?.reads), costMicroUsd: num(ai?.[0]?.micro) },
    storageRunway: projectStorageRunway((held ?? []).map((r) => ({ day: String(r.day), bytes: num(r.total) })), USAGE_FREE_FILE_STORE_GB * USAGE_BYTES_PER_GB),
  };
}

// ---------------------------------------------------------------- dentists

/** The ORDER BY of each sort word (constant text: the word comes from a list, never from the caller's string). */
const SORT_SQL: Record<(typeof USAGE_DENTIST_SORTS)[number], SQL> = {
  requests: sql.raw('d.requests'),
  rowsWritten: sql.raw('d.rows_written'),
  kvWrites: sql.raw('d.kv_writes'),
  bytes: sql.raw('(d.bytes_in + d.bytes_out)'),
  storage: sql.raw('(coalesce(s.team_bytes, 0) + coalesce(s.pages_bytes, 0) + coalesce(s.share_bytes, 0) + coalesce(s.logo_bytes, 0) + coalesce(s.library_bytes, 0))'),
  lastDay: sql.raw('d.last_day'),
};

export async function getUsageDentists(db: Db, now: number, days: number, sort: (typeof USAGE_DENTIST_SORTS)[number], limit: number): Promise<UsageDentists> {
  const p = usagePeriods(now, days);
  const storageCols = sql.raw(STORAGE_COLUMNS.map(([, c]) => `s.${c} as s_${c}`).join(', '));
  const [list, total, latest] = await batch(db, [
    db.all(sql`select d.user_id as id, u.name as name, u.main_specialty as specialty, u.governorate as governorate, ${plain('d.')}, d.last_day as last_day, ${storageCols}
      from (
        select user_id, ${sums()}, (select max(x.day) from usage_daily x where x.user_id = usage_daily.user_id and x.feature != ${USAGE_METER_FEATURE}) as last_day
        from usage_daily where day >= ${p.from} and day <= ${p.to} and user_id != ${USAGE_ANONYMOUS} and ${notMeter} group by user_id
      ) d
      left join users u on u.id = d.user_id
      left join usage_storage s on s.user_id = d.user_id and s.day = (select max(day) from usage_storage)
      order by ${SORT_SQL[sort]} desc, d.user_id limit ${limit}`),
    db.all(sql`select count(distinct user_id) as n from usage_daily where day >= ${p.from} and day <= ${p.to} and user_id != ${USAGE_ANONYMOUS} and ${notMeter}`),
    db.all(sql`select max(day) as day from usage_storage`),
  ]);
  const dentists: UsageDentistRow[] = (list ?? []).map((r) => ({
    id: String(r.id),
    name: r.name === null || r.name === undefined ? null : String(r.name),
    specialty: r.specialty === null || r.specialty === undefined ? null : String(r.specialty),
    governorate: r.governorate === null || r.governorate === undefined ? null : String(r.governorate),
    counters: countersOf(r),
    lastDay: r.last_day ? String(r.last_day) : null,
    storage: storageOf(r, 's_'),
  }));
  return { days, period: { from: p.from, to: p.to }, sort, total: num(total?.[0]?.n), storageDay: latest?.[0]?.day ? String(latest[0].day) : null, dentists };
}

// ---------------------------------------------------------------- one dentist

/** Null when the dentist is unknown AND the meter has nothing for them. */
export async function getUsageDentist(db: Db, now: number, days: number, id: string): Promise<UsageDentistDetail | null> {
  const p = usagePeriods(now, days);
  const [user, rows, storageRows] = await batch(db, [
    db.all(sql`select name, main_specialty, governorate from users where id = ${id}`),
    db.all(sql`select day, feature, ${plain()} from usage_daily where user_id = ${id} and day >= ${p.from} and day <= ${p.to} and ${notMeter} order by day, feature`),
    db.all(sql`select day, team_bytes, pages_bytes, share_bytes, logo_bytes, library_bytes from usage_storage where user_id = ${id} and day >= ${p.from} and day <= ${p.to} order by day`),
  ]);
  const found = user?.[0];
  if (!found && (rows ?? []).length === 0 && (storageRows ?? []).length === 0) return null;
  const text = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return {
    id,
    name: text(found?.name),
    specialty: text(found?.main_specialty),
    governorate: text(found?.governorate),
    days,
    period: { from: p.from, to: p.to },
    rows: (rows ?? []).map((r) => ({ day: String(r.day), feature: String(r.feature), counters: countersOf(r) })),
    storageHistory: (storageRows ?? []).map((r) => ({ day: String(r.day), storage: storageOf(r) })),
  };
}

// ---------------------------------------------------------------- the price list

export async function getHostingPrices(db: Db): Promise<HostingPrices> {
  return mergeHostingPrices(await getSetting(db, HOSTING_PRICES_KEY));
}

/** Save the whole price list and record before -> after in the audit log, in one batch. */
export async function putHostingPrices(db: Db, ctx: AuditCtx, prices: HostingPrices): Promise<HostingPrices> {
  const before = await getHostingPrices(db);
  await db.batch([
    db
      .insert(appSettings)
      .values({ key: HOSTING_PRICES_KEY, value: prices, updatedAt: new Date(ctx.now) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: prices, updatedAt: new Date(ctx.now) } }),
    auditStmt(db, ctx, 'settings.update', { type: 'settings', id: HOSTING_PRICES_KEY }, before, prices),
  ]);
  return prices;
}
