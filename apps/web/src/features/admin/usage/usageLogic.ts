import { localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import { usageStorageTotal, type HostingPrices, type UsageDentistDetail, type UsageDentistRow } from '@casecapture/shared';
import { dentistMonthlyCost } from './usageCost';
import { USAGE_THRESHOLDS } from './usageThresholds';

/** What the heaviest-dentists table (and the rule engine) works with: one row per dentist, money already worked out. Pure, no React. */
export interface DentistView {
  id: string;
  /** Null: the account no longer exists (its past usage stays in the totals). */
  name: string | null;
  specialty: string | null;
  governorate: string | null;
  requests: number;
  rowsRead: number;
  storageBytes: number;
  /** USD in a 30-day month: counted work plus files held. */
  cost: number;
  lastDay: string | null;
}

export function dentistViews(rows: readonly UsageDentistRow[], factor: number, prices: HostingPrices): DentistView[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    specialty: r.specialty,
    governorate: r.governorate,
    requests: r.counters.requests,
    rowsRead: r.counters.rowsRead,
    storageBytes: usageStorageTotal(r.storage),
    cost: dentistMonthlyCost(r.counters, r.storage, factor, prices),
    lastDay: r.lastDay,
  }));
}

/** The middle value of a list of numbers (0 for an empty list). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The dentists who cost the most, highest first. */
export const topCost = (views: readonly DentistView[], n: number): DentistView[] => [...views].sort((a, b) => b.cost - a.cost || b.requests - a.requests).slice(0, n);

/** Dentists with at least `times` x the typical (median) requests and at least `minRequests`. Empty when there are too few dentists to know what typical is. */
export function heavyDentists(views: readonly DentistView[], times: number = USAGE_THRESHOLDS.heavyDentistTimes, minRequests: number = USAGE_THRESHOLDS.heavyDentistMinRequests): { heavy: DentistView[]; typical: number } {
  const active = views.filter((v) => v.requests > 0);
  if (active.length < USAGE_THRESHOLDS.minActiveForTypical) return { heavy: [], typical: 0 };
  const typical = median(active.map((v) => v.requests));
  const heavy = active.filter((v) => v.requests >= minRequests && v.requests >= typical * times);
  return { heavy: heavy.sort((a, b) => b.requests - a.requests), typical };
}

/* ---------------------------------------------------------------- CSV ("Download as Excel") */

/** A cell that a spreadsheet would run as a formula starts with one of these; a leading apostrophe keeps it plain text. */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CSV_BOM = '﻿';

/** A CSV file Excel opens directly (Arabic included): a byte-order mark first, comma-separated, CRLF lines. Not a real .xlsx. */
export function toCsv(header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return CSV_BOM + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export interface CsvLabels {
  header: readonly string[];
  /** The name of an account that no longer exists. */
  removed: string;
  specialty: (id: string) => string;
  governorate: (code: string) => string;
}

/** One line per dentist: name, specialty, governorate, requests, rows read, files (GB), cost (USD a month), last seen (UTC day). */
export function dentistsCsv(views: readonly DentistView[], labels: CsvLabels): string {
  const rows = views.map((v) => [
    v.name ?? labels.removed,
    v.specialty ? labels.specialty(v.specialty) : '',
    v.governorate ? labels.governorate(v.governorate) : '',
    v.requests,
    v.rowsRead,
    Math.round((v.storageBytes / 1_000_000_000) * 1000) / 1000,
    Math.round(v.cost * 10_000) / 10_000,
    v.lastDay ?? '',
  ]);
  return toCsv(labels.header, rows);
}

/** "casecapture-usage-dentists-2026-10-12.csv" */
export const csvFileName = (now = new Date()): string => `casecapture-usage-dentists-${localDay(now.getTime(), userTimeZone())}.csv`;

/* ---------------------------------------------------------------- the price dialog */

export const PRICE_MAX = 1_000_000;
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** What someone typed ("0.3", "٠٫٣", "1,000") -> a number from 0 to 1,000,000 with at most 4 decimals; null when it is not one. */
export function parsePrice(input: string): number | null {
  const s = input
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '')
    .trim();
  if (!/^\d+(\.\d{1,4})?$/.test(s)) return null;
  const n = Number(s);
  return n <= PRICE_MAX ? n : null;
}

/** Every box of the price dialog: which group it belongs to, its key in the price list and the unit that is written next to it. */
export const PRICE_FIELDS = [
  { group: 'cloudflare', key: 'baseUsd', unit: 'usdMonth' },
  { group: 'cloudflare', key: 'requestsPerM', unit: 'usdPerM' },
  { group: 'cloudflare', key: 'kvReadsPerM', unit: 'usdPerM' },
  { group: 'cloudflare', key: 'kvWritesPerM', unit: 'usdPerM' },
  { group: 'cloudflare', key: 'd1RowsReadPerM', unit: 'usdPerM' },
  { group: 'cloudflare', key: 'd1RowsWrittenPerM', unit: 'usdPerM' },
  { group: 'cloudflare', key: 'r2PerGb', unit: 'usdPerGb' },
  { group: 'server', key: 'monthlyEur', unit: 'eurMonth' },
  { group: 'server', key: 'includedTb', unit: 'tb' },
  { group: 'managed', key: 'monthlyUsd', unit: 'usdMonth' },
] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export const priceFieldId = (f: PriceField): string => `${f.group}.${f.key}`;

/** The price list as the boxes show it. */
export function pricesToDraft(prices: HostingPrices): Record<string, string> {
  return Object.fromEntries(PRICE_FIELDS.map((f) => [priceFieldId(f), String((prices[f.group] as Record<string, number>)[f.key])]));
}

export interface DraftResult {
  prices: HostingPrices | null;
  /** Field id -> true for every box that is not a valid number. */
  invalid: Record<string, true>;
}

/** The price list the boxes make, stamped as checked on `today` (UTC, YYYY-MM-DD). `prices` is null while any box is invalid. */
export function draftToPrices(draft: Record<string, string>, today: string): DraftResult {
  const invalid: Record<string, true> = {};
  const out = { cloudflare: {}, server: {}, managed: {} } as Record<'cloudflare' | 'server' | 'managed', Record<string, number>>;
  for (const f of PRICE_FIELDS) {
    const n = parsePrice(draft[priceFieldId(f)] ?? '');
    if (n === null) invalid[priceFieldId(f)] = true;
    else out[f.group][f.key] = n;
  }
  if (Object.keys(invalid).length > 0) return { prices: null, invalid };
  return { prices: { checkedAt: today, cloudflare: out.cloudflare, server: out.server, managed: out.managed } as unknown as HostingPrices, invalid };
}

/* ---------------------------------------------------------------- one dentist's details */

export type DetailPoint = { date: string } & Record<string, number | string>;

export interface DetailSeries {
  /** The kinds of work that get their own line, biggest first. */
  features: string[];
  /** Everything smaller, grouped as one line (false when nothing is left over). */
  hasOther: boolean;
  /** One point for every day from the first day with a request to the end of the period (a quiet day is a zero, not a gap). */
  points: DetailPoint[];
  total: number;
}

const DAY_MS = 86_400_000;
const addDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The per-day requests of one dentist: the `top` biggest kinds of work as lines and the rest as "other". */
export function detailSeries(detail: UsageDentistDetail, top = 3): DetailSeries {
  const perFeature = new Map<string, number>();
  for (const r of detail.rows) perFeature.set(r.feature, (perFeature.get(r.feature) ?? 0) + r.counters.requests);
  const ranked = [...perFeature.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const features = ranked.slice(0, top).map(([f]) => f);
  const hasOther = ranked.length > top;
  const total = ranked.reduce((sum, [, n]) => sum + n, 0);
  if (detail.rows.length === 0) return { features, hasOther, points: [], total };

  const byDay = new Map<string, Map<string, number>>();
  for (const r of detail.rows) {
    const day = byDay.get(r.day) ?? new Map<string, number>();
    day.set(r.feature, (day.get(r.feature) ?? 0) + r.counters.requests);
    byDay.set(r.day, day);
  }
  const first = [...byDay.keys()].sort()[0]!;
  const points: DetailPoint[] = [];
  for (let day = first, guard = 0; day <= detail.period.to && guard < 400; day = addDay(day), guard++) {
    const counts = byDay.get(day);
    const point: DetailPoint = { date: day };
    let other = 0;
    for (const [f, n] of counts ?? []) if (!features.includes(f)) other += n;
    for (const f of features) point[f] = counts?.get(f) ?? 0;
    if (hasOther) point.other = other;
    points.push(point);
  }
  return { features, hasOther, points, total };
}

/** What one dentist held on each day the daily count looked, in whole MB (the chart's axis is whole numbers). */
export function storagePoints(detail: UsageDentistDetail): DetailPoint[] {
  return [...detail.storageHistory]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((s) => ({ date: s.day, mb: Math.round(usageStorageTotal(s.storage) / 1_000_000) }));
}

/* ---------------------------------------------------------------- the range switch */

export const USAGE_RANGES = [7, 30, 90] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** The range from the address bar (`?range=90`), or 30 when it is missing or not one of the three. */
export const parseUsageRange = (value: string | null | undefined): UsageRange => ((USAGE_RANGES as readonly number[]).includes(Number(value)) ? (Number(value) as UsageRange) : 30);
