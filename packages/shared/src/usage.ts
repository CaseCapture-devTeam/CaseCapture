import { z } from 'zod';

/**
 * THE USAGE METER (Owner Console tab "Usage & hosting"): what each dentist's requests cost us, so the owner can choose the hosting.
 * PRIVACY: the meter counts per dentist and per FEATURE GROUP only - never a path with an id, never content. Nothing here can carry patient data.
 */

// ---------------------------------------------------------------- feature groups

/** The groups every request is sorted into (see `featureOf` in the API). Words, not routes: a group never tells which case or page was touched. */
export const USAGE_FEATURES = ['live', 'account', 'library', 'shared_cases', 'patient_pages', 'share_links', 'payments', 'notifications', 'support', 'console', 'public', 'other'] as const;
export type UsageFeature = (typeof USAGE_FEATURES)[number];

/** The meter's own work (its flushes to the database). Stored like a feature but never part of the totals: it is reported as `meterCost`. */
export const USAGE_METER_FEATURE = 'meter';

/** The literal "dentist" of a request nobody was signed in for (login, the public pages). Not a person. */
export const USAGE_ANONYMOUS = '-';

// ---------------------------------------------------------------- counters

const count = z.number().int().min(0);

/**
 * The numbers kept for one dentist, one day, one feature (and summed for any period).
 * `rowsRead`: what the database tells us it read; where it does not (a plain list read) it is the number of rows returned, a minimum.
 * `cpuMs`: kept for later, always 0 today (a Worker cannot measure its own CPU time per request).
 */
export const usageCountersSchema = z.object({
  requests: count,
  d1Reads: count,
  d1Writes: count,
  rowsRead: count,
  rowsWritten: count,
  kvReads: count,
  kvWrites: count,
  kvDeletes: count,
  kvBytes: count,
  bytesIn: count,
  bytesOut: count,
  cpuMs: count,
});
export type UsageCounters = z.infer<typeof usageCountersSchema>;

export const USAGE_COUNTER_FIELDS = Object.keys(usageCountersSchema.shape) as (keyof UsageCounters)[];

export const emptyUsageCounters = (): UsageCounters => ({ requests: 0, d1Reads: 0, d1Writes: 0, rowsRead: 0, rowsWritten: 0, kvReads: 0, kvWrites: 0, kvDeletes: 0, kvBytes: 0, bytesIn: 0, bytesOut: 0, cpuMs: 0 });

/** What a dentist holds on our side (encrypted team-case files, patient pages, share links, the logo and the synced library), in bytes. */
export const usageStorageSchema = z.object({
  teamBytes: count,
  pagesBytes: count,
  shareBytes: count,
  logoBytes: count,
  libraryBytes: count,
});
export type UsageStorage = z.infer<typeof usageStorageSchema>;
export const emptyUsageStorage = (): UsageStorage => ({ teamBytes: 0, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 0 });
export const usageStorageTotal = (s: UsageStorage): number => s.teamBytes + s.pagesBytes + s.shareBytes + s.logoBytes + s.libraryBytes;

// ---------------------------------------------------------------- how long the included file store lasts

/** The file store that comes inside the plan (GB, decimal). The hosting price list has no allowance of its own, so this is the one the tab uses everywhere. */
export const USAGE_FREE_FILE_STORE_GB = 10;
export const USAGE_BYTES_PER_GB = 1_000_000_000;

/** Fewest days of stored-bytes history before a projection is made, and the most days it looks back. */
export const STORAGE_RUNWAY_MIN_DAYS = 7;
export const STORAGE_RUNWAY_WINDOW_DAYS = 30;
/** A projection longer than this many months is shown as "more than 10 years". */
export const STORAGE_RUNWAY_LONG_MONTHS = 120;
const STORAGE_RUNWAY_CAP_MONTHS = 1200;

/**
 * `months`: how many months until the included storage is used up at the current growth (0 = already used up); null when there is no projection, then `reason` says why:
 * `few_days` = less than 7 days of history, `not_growing` = the files held do not grow. `bytesPerDay` is the growth the projection used (only when growing).
 */
export const storageRunwaySchema = z.object({
  months: z.number().int().min(0).max(STORAGE_RUNWAY_CAP_MONTHS).nullable(),
  reason: z.enum(['few_days', 'not_growing']).optional(),
  bytesPerDay: z.number().min(0).optional(),
});
export type StorageRunway = z.infer<typeof storageRunwaySchema>;

const dayNumber = (d: string): number => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/**
 * The runway from the history of the TOTAL bytes held (one value per day). A straight line (least squares) through the last 30 days of history; at least 7 days are needed.
 * Pure: the server calls it with the stored days, tests with made-up ones.
 */
export function projectStorageRunway(history: readonly { day: string; bytes: number }[], freeBytes: number): StorageRunway {
  const byDay = new Map<number, number>();
  for (const h of history) {
    const n = dayNumber(h.day);
    if (Number.isFinite(n) && Number.isFinite(h.bytes)) byDay.set(n, h.bytes);
  }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const last = days[days.length - 1];
  if (last === undefined) return { months: null, reason: 'few_days' };
  const window = days.filter((d) => d > last - STORAGE_RUNWAY_WINDOW_DAYS);
  if (window.length < STORAGE_RUNWAY_MIN_DAYS) return { months: null, reason: 'few_days' };
  const n = window.length;
  const meanX = window.reduce((s, d) => s + d, 0) / n;
  const meanY = window.reduce((s, d) => s + byDay.get(d)!, 0) / n;
  let num = 0;
  let den = 0;
  for (const d of window) {
    num += (d - meanX) * (byDay.get(d)! - meanY);
    den += (d - meanX) ** 2;
  }
  const slope = den > 0 ? num / den : 0;
  if (!(slope > 0)) return { months: null, reason: 'not_growing' };
  const held = byDay.get(last)!;
  if (held >= freeBytes) return { months: 0, bytesPerDay: slope };
  const months = Math.min(STORAGE_RUNWAY_CAP_MONTHS, Math.max(1, Math.round((freeBytes - held) / (slope * 30))));
  return { months, bytesPerDay: slope };
}

// ---------------------------------------------------------------- GET /v1/admin/usage/summary

/** `?days=30` (1..365): the period is the last N UTC days including today; the previous period is the N days before it. */
export const usageSummaryQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.object({ from: day, to: day });

export const usageSummarySchema = z.object({
  days: z.number().int(),
  period,
  previousPeriod: period,
  /** Everything counted in the period (the meter's own work excluded; see `meterCost`). */
  totals: usageCountersSchema,
  previousTotals: usageCountersSchema,
  features: z.array(z.object({ feature: z.enum(USAGE_FEATURES), current: usageCountersSchema, previous: usageCountersSchema })),
  perDay: z.array(z.object({ day, counters: usageCountersSchema })),
  /** Distinct signed-in dentists with at least one request in the period / in the previous one. */
  activeDentists: count,
  previousActiveDentists: count,
  /** The newest daily snapshot of what dentists hold (null = the daily firing has not run yet). */
  storage: z.object({ day: day.nullable(), totals: usageStorageSchema, dentistsHolding: count }),
  /** What the meter itself costs: its flushes (`flushes` = batches sent, `rowsWritten` = rows they wrote) and the rows it keeps. */
  meterCost: z.object({ flushes: count, d1Writes: count, rowsWritten: count, rowsStored: count, firstDay: day.nullable() }),
  /** The AI that reads payment screenshots, THIS UTC month (not the period): how many reads and what they cost in millionths of a US dollar (an estimate from the token counts). */
  aiReader: z.object({ reads: count, costMicroUsd: count }),
  /** How long the included file store lasts at the current growth (see `projectStorageRunway`). */
  storageRunway: storageRunwaySchema,
});
export type UsageSummary = z.infer<typeof usageSummarySchema>;

// ---------------------------------------------------------------- GET /v1/admin/usage/dentists

export const USAGE_DENTIST_SORTS = ['requests', 'rowsWritten', 'kvWrites', 'bytes', 'storage', 'lastDay'] as const;

export const usageDentistsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  sort: z.enum(USAGE_DENTIST_SORTS).default('requests'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const usageDentistRowSchema = z.object({
  id: z.string(),
  /** Null when the account no longer exists (its past usage stays in the totals). */
  name: z.string().nullable(),
  specialty: z.string().nullable(),
  governorate: z.string().nullable(),
  counters: usageCountersSchema,
  /** The last UTC day with a request in the whole history of the meter (not only this period). */
  lastDay: day.nullable(),
  storage: usageStorageSchema,
});
export type UsageDentistRow = z.infer<typeof usageDentistRowSchema>;

export const usageDentistsSchema = z.object({
  days: z.number().int(),
  period,
  sort: z.enum(USAGE_DENTIST_SORTS),
  /** Dentists with any usage in the period (the list below is cut at `limit`). */
  total: count,
  storageDay: day.nullable(),
  dentists: z.array(usageDentistRowSchema),
});
export type UsageDentists = z.infer<typeof usageDentistsSchema>;

// ---------------------------------------------------------------- GET /v1/admin/usage/dentist/:id

export const usageDentistDetailQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

export const usageDentistDetailSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  specialty: z.string().nullable(),
  governorate: z.string().nullable(),
  days: z.number().int(),
  period,
  /** One row per day and feature that had any request. */
  rows: z.array(z.object({ day, feature: z.string(), counters: usageCountersSchema })),
  /** What the dentist held on each day the daily firing looked (only days with something held). */
  storageHistory: z.array(z.object({ day, storage: usageStorageSchema })),
});
export type UsageDentistDetail = z.infer<typeof usageDentistDetailSchema>;

// ---------------------------------------------------------------- hosting prices (GET / PUT /v1/admin/usage/prices)

const price = z.number().min(0).max(1_000_000);

/**
 * The price list the tab uses to turn the numbers above into money. Cloudflare's rows are its published Workers Paid prices as the meter was built (they are
 * ESTIMATES until the owner checks them: `checkedAt` stays null until he saves the list himself). `server` is a rented server (monthly price, traffic included);
 * `managed` a managed database service. Units: "PerM" = per million, "PerGb" = per gigabyte stored per month; USD and EUR as named.
 */
export const hostingPricesSchema = z.object({
  /** The day (YYYY-MM-DD) the owner last checked these prices; null = never (the built-in defaults). */
  checkedAt: day.nullable(),
  cloudflare: z.object({
    requestsPerM: price,
    kvReadsPerM: price,
    kvWritesPerM: price,
    r2PerGb: price,
    d1RowsReadPerM: price,
    d1RowsWrittenPerM: price,
    baseUsd: price,
  }),
  server: z.object({ monthlyEur: price, includedTb: price }),
  managed: z.object({ monthlyUsd: price }),
});
export type HostingPrices = z.infer<typeof hostingPricesSchema>;

export const hostingPricesPutSchema = z.strictObject({
  checkedAt: day.nullable(),
  cloudflare: z.strictObject(hostingPricesSchema.shape.cloudflare.shape),
  server: z.strictObject(hostingPricesSchema.shape.server.shape),
  managed: z.strictObject(hostingPricesSchema.shape.managed.shape),
});

/**
 * Cloudflare Workers Paid as published when the meter was built: 5 USD a month base; 0.30 USD per million requests; KV 0.50 per million reads and 5.00 per million writes;
 * D1 0.001 per million rows read and 1.00 per million rows written; R2 0.015 per GB-month. The server and managed rows are placeholders for the owner to edit.
 */
export const DEFAULT_HOSTING_PRICES: HostingPrices = {
  checkedAt: null,
  cloudflare: { requestsPerM: 0.3, kvReadsPerM: 0.5, kvWritesPerM: 5, r2PerGb: 0.015, d1RowsReadPerM: 0.001, d1RowsWrittenPerM: 1, baseUsd: 5 },
  server: { monthlyEur: 10, includedTb: 32 },
  managed: { monthlyUsd: 25 },
};

/** A stored price list merged over the defaults group by group; anything malformed falls back to the defaults. */
export function mergeHostingPrices(raw: unknown): HostingPrices {
  const o = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const group = (key: 'cloudflare' | 'server' | 'managed') => ({ ...DEFAULT_HOSTING_PRICES[key], ...(typeof o[key] === 'object' && o[key] !== null ? (o[key] as object) : {}) });
  const parsed = hostingPricesSchema.safeParse({ checkedAt: o.checkedAt ?? null, cloudflare: group('cloudflare'), server: group('server'), managed: group('managed') });
  return parsed.success ? parsed.data : DEFAULT_HOSTING_PRICES;
}

// ---------------------------------------------------------------- the month's server cost (the daily job writes it into Finance)

export interface MonthServerCostInput {
  /** What the meter counted from the first of the month until today (never the meter's own work). */
  counters: UsageCounters;
  /** The first day (YYYY-MM-DD) the meter ever counted; null = it has counted nothing. */
  meterFirstDay: string | null;
  /** The month (YYYY-MM) and today (YYYY-MM-DD, inside that month). */
  month: string;
  today: string;
  /** Bytes the dentists hold in the file store today. */
  storageBytes: number;
  prices: HostingPrices;
  /** How many days the bill is spread over: the real length of the month (the Usage page uses 30). */
  monthDays?: number;
}

/**
 * The Cloudflare bill of one month in US dollars, ESTIMATED the way the Usage page does it: base + counted work x price + files held x price per GB. The work counted so far
 * is scaled from the days the meter really counted to the whole month. The free amounts inside the plan are NOT taken off, so the real invoice is this or lower.
 * Null when the meter counted nothing this month (there is nothing honest to write).
 */
export function monthServerCostUsd(i: MonthServerCostInput): number | null {
  const dayNo = (d: string): number => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
  const monthStart = dayNo(`${i.month}-01`);
  const first = i.meterFirstDay === null ? null : dayNo(i.meterFirstDay);
  if (first === null) return null;
  const observed = dayNo(i.today) - Math.max(monthStart, first) + 1;
  if (observed <= 0) return null;
  const c = i.counters;
  if (c.requests <= 0 && c.rowsRead <= 0 && c.rowsWritten <= 0 && c.kvReads <= 0 && c.kvWrites <= 0) return null;
  const p = i.prices.cloudflare;
  const perM = 1_000_000;
  const work =
    (c.requests / perM) * p.requestsPerM +
    (c.kvReads / perM) * p.kvReadsPerM +
    ((c.kvWrites + c.kvDeletes) / perM) * p.kvWritesPerM +
    (c.rowsRead / perM) * p.d1RowsReadPerM +
    (c.rowsWritten / perM) * p.d1RowsWrittenPerM;
  const factor = (i.monthDays ?? 30) / observed;
  return p.baseUsd + work * factor + (i.storageBytes / USAGE_BYTES_PER_GB) * p.r2PerGb;
}
