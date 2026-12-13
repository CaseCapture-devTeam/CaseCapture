import { sql } from 'drizzle-orm';
import { USAGE_METER_FEATURE, emptyUsageCounters, mergeHostingPrices, monthServerCostUsd, type UsageCounters } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { upsertMeterExpense } from './finance.js';

const num = (v: unknown): number => Number(v ?? 0);
const iso = (ms: number): string => new Date(ms).toISOString();

/** The days of a UTC month (`YYYY-MM`). */
const daysIn = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/**
 * THE DAILY JOB'S FINANCE STEP: put this month's estimated server bill into the "Server and tools" group, so the Finance tab knows what the server costs without the owner typing it.
 * It reads what the usage meter counted since the first of the month, the files dentists hold and the owner's price list (ONE database call), makes the same estimate the Usage page
 * makes (`monthServerCostUsd`) and writes it as the month's usage-meter line (`upsertMeterExpense`: one line per month, a repeat with the same amount writes nothing). A real
 * invoice the owner types for the same group and month still wins (the summary leaves the meter's line out then).
 * Returns what it did; it writes nothing when the meter has counted nothing this month.
 */
export async function writeMeterServerCost(db: Db, now: number): Promise<{ month: string; usd: number | null; written: boolean }> {
  const month = iso(now).slice(0, 7);
  const monthStartDay = `${month}-01`;
  const today = iso(now).slice(0, 10);
  const [counted, first, held, prices] = await selectBatch(db, [
    sql`select coalesce(sum(requests), 0) as requests, coalesce(sum(d1_reads), 0) as d1_reads, coalesce(sum(d1_writes), 0) as d1_writes, coalesce(sum(rows_read), 0) as rows_read,
        coalesce(sum(rows_written), 0) as rows_written, coalesce(sum(kv_reads), 0) as kv_reads, coalesce(sum(kv_writes), 0) as kv_writes, coalesce(sum(kv_deletes), 0) as kv_deletes,
        coalesce(sum(kv_bytes), 0) as kv_bytes, coalesce(sum(bytes_in), 0) as bytes_in, coalesce(sum(bytes_out), 0) as bytes_out, coalesce(sum(cpu_ms), 0) as cpu_ms
      from usage_daily where day >= ${monthStartDay} and day <= ${today} and feature != ${USAGE_METER_FEATURE}`,
    sql`select min(day) as first_day from usage_daily`,
    sql`select coalesce(sum(team_bytes + pages_bytes + share_bytes + logo_bytes + library_bytes), 0) as total from usage_storage where day = (select max(day) from usage_storage)`,
    sql`select value from app_settings where key = 'hosting_prices'`,
  ]);
  const row = counted?.[0];
  const counters: UsageCounters = row
    ? {
        ...emptyUsageCounters(),
        requests: num(row.requests),
        d1Reads: num(row.d1_reads),
        d1Writes: num(row.d1_writes),
        rowsRead: num(row.rows_read),
        rowsWritten: num(row.rows_written),
        kvReads: num(row.kv_reads),
        kvWrites: num(row.kv_writes),
        kvDeletes: num(row.kv_deletes),
        kvBytes: num(row.kv_bytes),
        bytesIn: num(row.bytes_in),
        bytesOut: num(row.bytes_out),
        cpuMs: num(row.cpu_ms),
      }
    : emptyUsageCounters();
  let stored: unknown = prices?.[0]?.value;
  if (typeof stored === 'string') {
    try {
      stored = JSON.parse(stored);
    } catch {
      stored = undefined;
    }
  }
  const usd = monthServerCostUsd({
    counters,
    meterFirstDay: first?.[0]?.first_day ? String(first[0].first_day) : null,
    month,
    today,
    storageBytes: num(held?.[0]?.total),
    prices: mergeHostingPrices(stored),
    monthDays: daysIn(month),
  });
  if (usd === null) return { month, usd: null, written: false };
  const written = await upsertMeterExpense(db, month, usd, now);
  return { month, usd, written };
}
