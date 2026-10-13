import {
  DEFAULT_HOSTING_PRICES,
  USAGE_FEATURES,
  emptyUsageCounters,
  emptyUsageStorage,
  type HostingPrices,
  type UsageCounters,
  type UsageDentistDetail,
  type UsageDentistRow,
  type UsageDentists,
  type UsageFeature,
  type UsageSummary,
} from '@casecapture/shared';

/**
 * A made-up answer of the usage routes, small enough to check by hand (the tests do, and the pictures use it).
 * With the built-in prices: requests 10 M x 0.30 = 3.00, file-store reads 2 M x 0.50 = 1.00, writes 1 M x 5.00 = 5.00,
 * rows read 100 M x 0.001 = 0.10, rows written 5 M x 1.00 = 5.00 -> work 14.10; files 2 GB x 0.015 = 0.03; base 5.00 -> 19.13 a month.
 * The meter started on 2026-09-01, so the current period (30 days) is fully counted and the one before it only 12 days.
 */

const c = (over: Partial<UsageCounters>): UsageCounters => ({ ...emptyUsageCounters(), ...over });

const CURRENT: Partial<Record<UsageFeature, Partial<UsageCounters>>> = {
  live: { requests: 6_200_000, kvReads: 200_000, rowsRead: 40_000_000, rowsWritten: 500_000, bytesOut: 900_000_000 },
  library: { requests: 500_000, kvReads: 800_000, kvWrites: 700_000, kvBytes: 1_200_000_000 },
  shared_cases: { requests: 1_500_000, kvReads: 600_000, kvWrites: 200_000, rowsRead: 30_000_000, rowsWritten: 2_000_000 },
  patient_pages: { requests: 800_000, kvReads: 300_000, kvWrites: 50_000, rowsRead: 10_000_000, rowsWritten: 500_000 },
  account: { requests: 600_000, kvReads: 100_000, kvWrites: 50_000, rowsRead: 15_000_000, rowsWritten: 1_500_000 },
  console: { requests: 400_000, rowsRead: 5_000_000, rowsWritten: 500_000 },
};

const sum = (list: Partial<UsageCounters>[]): UsageCounters => {
  const out = emptyUsageCounters();
  for (const x of list) for (const [k, v] of Object.entries(x)) out[k as keyof UsageCounters] += v ?? 0;
  return out;
};

export function makeSummary(over: Partial<UsageSummary> = {}): UsageSummary {
  const totals = sum(Object.values(CURRENT) as Partial<UsageCounters>[]);
  const previousTotals = c({ requests: 2_000_000, kvReads: 400_000, kvWrites: 200_000, rowsRead: 20_000_000, rowsWritten: 1_000_000 });
  return {
    days: 30,
    period: { from: '2026-09-13', to: '2026-10-12' },
    previousPeriod: { from: '2026-08-14', to: '2026-09-12' },
    totals,
    previousTotals,
    features: USAGE_FEATURES.map((feature) => ({ feature, current: c(CURRENT[feature] ?? {}), previous: feature === 'live' ? previousTotals : emptyUsageCounters() })),
    perDay: [],
    activeDentists: 240,
    previousActiveDentists: 150,
    storage: { day: '2026-10-12', totals: { teamBytes: 1_800_000_000, pagesBytes: 100_000_000, shareBytes: 50_000_000, logoBytes: 10_000_000, libraryBytes: 40_000_000 }, dentistsHolding: 190 },
    meterCost: { flushes: 40_000, d1Writes: 40_000, rowsWritten: 160_000, rowsStored: 9_000, firstDay: '2026-09-01' },
    aiReader: { reads: 0, costMicroUsd: 0 },
    storageRunway: { months: null, reason: 'few_days' },
    ...over,
  };
}

const NAMES: [string, string, string][] = [
  ['Dr Ahmed Samir', 'ortho', 'cairo'],
  ['Dr Mona Fathy', 'endo', 'giza'],
  ['Dr Karim Zaher', 'prostho', 'alexandria'],
  ['Dr Nada Hassan', 'general', 'cairo'],
  ['Dr Omar Adel', 'perio', 'dakahlia'],
  ['Dr Salma Nabil', 'general', 'giza'],
  ['Dr Youssef Tarek', 'pedo', 'cairo'],
  ['Dr Dina Mostafa', 'ortho', 'dakahlia'],
  ['Dr Hany Lotfy', 'general', 'cairo'],
  ['Dr Laila Said', 'endo', 'alexandria'],
  ['Dr Tamer Gaber', 'general', 'giza'],
  ['Dr Rania Kamel', 'prostho', 'cairo'],
];
const REQUESTS = [2_000_000, 1_500_000, 1_200_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000];

export function makeDentistRow(i: number, over: Partial<UsageDentistRow> = {}): UsageDentistRow {
  const requests = REQUESTS[i] ?? 60_000;
  const [name, specialty, governorate] = NAMES[i] ?? [`Dr Extra ${i}`, 'general', 'cairo'];
  return {
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name,
    specialty,
    governorate,
    counters: c({ requests, rowsRead: requests * 10, rowsWritten: requests / 2, kvReads: requests / 5, kvWrites: requests / 10, bytesOut: requests * 900 }),
    lastDay: i === 4 ? '2026-10-05' : '2026-10-12',
    storage: { ...emptyUsageStorage(), teamBytes: i === 0 ? 310_000_000 : i === 1 ? 96_000_000 : 12_000_000 },
    ...over,
  };
}

export function makeDentists(count = 12, total = 240): UsageDentists {
  return { days: 30, period: { from: '2026-09-13', to: '2026-10-12' }, sort: 'requests', total, storageDay: '2026-10-12', dentists: Array.from({ length: count }, (_, i) => makeDentistRow(i)) };
}

export function makeDentistDetail(over: Partial<UsageDentistDetail> = {}): UsageDentistDetail {
  const row = makeDentistRow(0);
  const days = Array.from({ length: 10 }, (_, i) => `2026-10-${String(i + 3).padStart(2, '0')}`);
  return {
    id: row.id,
    name: row.name,
    specialty: row.specialty,
    governorate: row.governorate,
    days: 30,
    period: { from: '2026-09-13', to: '2026-10-12' },
    rows: days.flatMap((day, i) => [
      { day, feature: 'live', counters: c({ requests: 40_000 + i * 3_000 }) },
      { day, feature: 'shared_cases', counters: c({ requests: 9_000 + i * 500 }) },
      { day, feature: 'library', counters: c({ requests: 4_000 }) },
      { day, feature: 'account', counters: c({ requests: 1_200 }) },
      { day, feature: 'console', counters: c({ requests: 300 }) },
    ]),
    storageHistory: days.map((day, i) => ({ day, storage: { ...emptyUsageStorage(), teamBytes: 200_000_000 + i * 12_000_000 } })),
    ...over,
  };
}

export const makePrices = (over: Partial<HostingPrices> = {}): HostingPrices => ({ ...DEFAULT_HOSTING_PRICES, checkedAt: '2026-10-10', ...over });
