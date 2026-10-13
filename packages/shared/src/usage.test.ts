import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HOSTING_PRICES,
  USAGE_COUNTER_FIELDS,
  USAGE_FEATURES,
  emptyUsageCounters,
  emptyUsageStorage,
  hostingPricesPutSchema,
  hostingPricesSchema,
  mergeHostingPrices,
  projectStorageRunway,
  STORAGE_RUNWAY_LONG_MONTHS,
  usageCountersSchema,
  usageDentistsQuerySchema,
  usageStorageTotal,
  usageSummaryQuerySchema,
} from './usage.js';

describe('the usage meter shapes', () => {
  it('keeps twelve counters, all starting at zero, and no field that could carry a path or content', () => {
    expect(USAGE_COUNTER_FIELDS).toEqual(['requests', 'd1Reads', 'd1Writes', 'rowsRead', 'rowsWritten', 'kvReads', 'kvWrites', 'kvDeletes', 'kvBytes', 'bytesIn', 'bytesOut', 'cpuMs']);
    expect(usageCountersSchema.safeParse(emptyUsageCounters()).success).toBe(true);
    expect(Object.values(emptyUsageCounters()).every((n) => n === 0)).toBe(true);
    expect(usageCountersSchema.safeParse({ ...emptyUsageCounters(), requests: -1 }).success).toBe(false);
  });

  it('lists twelve feature groups', () => {
    expect(USAGE_FEATURES).toHaveLength(12);
    expect(new Set(USAGE_FEATURES).size).toBe(12);
  });

  it('sums what a dentist holds', () => {
    expect(usageStorageTotal({ ...emptyUsageStorage(), teamBytes: 5, logoBytes: 2, libraryBytes: 1 })).toBe(8);
  });

  it('reads the period and sort queries with safe defaults and limits', () => {
    expect(usageSummaryQuerySchema.parse({})).toEqual({ days: 30 });
    expect(usageSummaryQuerySchema.parse({ days: '7' })).toEqual({ days: 7 });
    expect(usageSummaryQuerySchema.safeParse({ days: '0' }).success).toBe(false);
    expect(usageSummaryQuerySchema.safeParse({ days: '400' }).success).toBe(false);
    expect(usageDentistsQuerySchema.parse({})).toEqual({ days: 30, sort: 'requests', limit: 50 });
    expect(usageDentistsQuerySchema.safeParse({ sort: 'name' }).success).toBe(false);
    expect(usageDentistsQuerySchema.safeParse({ limit: '1000' }).success).toBe(false);
  });
});

describe('the hosting price list', () => {
  it('has Cloudflare Workers Paid as the defaults and says it was never checked', () => {
    expect(hostingPricesSchema.safeParse(DEFAULT_HOSTING_PRICES).success).toBe(true);
    expect(DEFAULT_HOSTING_PRICES.checkedAt).toBeNull();
    expect(DEFAULT_HOSTING_PRICES.cloudflare).toEqual({ requestsPerM: 0.3, kvReadsPerM: 0.5, kvWritesPerM: 5, r2PerGb: 0.015, d1RowsReadPerM: 0.001, d1RowsWrittenPerM: 1, baseUsd: 5 });
  });

  it('merges a stored list over the defaults group by group and ignores junk', () => {
    expect(mergeHostingPrices(undefined)).toEqual(DEFAULT_HOSTING_PRICES);
    expect(mergeHostingPrices('nonsense')).toEqual(DEFAULT_HOSTING_PRICES);
    const merged = mergeHostingPrices({ checkedAt: '2026-10-12', server: { monthlyEur: 7 } });
    expect(merged.checkedAt).toBe('2026-10-12');
    expect(merged.server).toEqual({ monthlyEur: 7, includedTb: 32 });
    expect(merged.cloudflare).toEqual(DEFAULT_HOSTING_PRICES.cloudflare);
    expect(mergeHostingPrices({ cloudflare: { baseUsd: -3 } })).toEqual(DEFAULT_HOSTING_PRICES);
  });

  it('refuses unknown keys and negative prices when saving', () => {
    expect(hostingPricesPutSchema.safeParse(DEFAULT_HOSTING_PRICES).success).toBe(true);
    expect(hostingPricesPutSchema.safeParse({ ...DEFAULT_HOSTING_PRICES, extra: 1 }).success).toBe(false);
    expect(hostingPricesPutSchema.safeParse({ ...DEFAULT_HOSTING_PRICES, managed: { monthlyUsd: -1 } }).success).toBe(false);
    expect(hostingPricesPutSchema.safeParse({ ...DEFAULT_HOSTING_PRICES, checkedAt: 'yesterday' }).success).toBe(false);
  });
});

describe('projectStorageRunway (how long the included file store lasts)', () => {
  const GB = 1_000_000_000;
  const free = 10 * GB;
  const dayOf = (i: number) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
  const line = (n: number, start: number, perDay: number) => Array.from({ length: n }, (_, i) => ({ day: dayOf(i), bytes: start + perDay * i }));

  it('says "few days" with fewer than 7 days of history (and with none)', () => {
    expect(projectStorageRunway([], free)).toEqual({ months: null, reason: 'few_days' });
    expect(projectStorageRunway(line(6, GB, GB / 100), free)).toEqual({ months: null, reason: 'few_days' });
    expect(projectStorageRunway(line(7, GB, GB / 100), free).months).not.toBeNull();
  });

  it('projects a straight line: 2 GB held, growing 0.1 GB a day, 8 GB to go = about 3 months', () => {
    const r = projectStorageRunway(line(10, 2 * GB - 0.9 * GB, 0.1 * GB), free);
    expect(r.months).toBe(3);
    expect(r.bytesPerDay).toBeCloseTo(0.1 * GB, -3);
    expect(r.reason).toBeUndefined();
  });

  it('says "not growing" when the line is flat or falling', () => {
    expect(projectStorageRunway(line(12, 3 * GB, 0), free)).toEqual({ months: null, reason: 'not_growing' });
    expect(projectStorageRunway(line(12, 3 * GB, -1000), free)).toEqual({ months: null, reason: 'not_growing' });
  });

  it('looks at the last 30 days only: old growth does not count once the files stopped growing', () => {
    const growing = line(40, 0, GB / 10); // 40 days of growth ...
    const flatTail = [...growing.slice(0, 10), ...Array.from({ length: 30 }, (_, i) => ({ day: dayOf(10 + i), bytes: growing[9]!.bytes }))];
    expect(projectStorageRunway(flatTail, free)).toEqual({ months: null, reason: 'not_growing' });
  });

  it('gives a long number for slow growth (the screen turns anything over 10 years into "more than 10 years")', () => {
    const r = projectStorageRunway(line(14, GB, 100_000), free);
    expect(r.months).toBeGreaterThan(STORAGE_RUNWAY_LONG_MONTHS);
    expect(r.months).toBeLessThanOrEqual(1200);
  });

  it('is 0 months when the included storage is already used up, and ignores a duplicate day', () => {
    expect(projectStorageRunway(line(8, 11 * GB, GB / 50), free).months).toBe(0);
    const dup = [...line(8, GB, GB / 50), { day: dayOf(3), bytes: GB + 3 * (GB / 50) }];
    expect(projectStorageRunway(dup, free).months).toBe(projectStorageRunway(line(8, GB, GB / 50), free).months);
  });
});
