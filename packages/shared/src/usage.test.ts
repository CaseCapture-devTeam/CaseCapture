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
