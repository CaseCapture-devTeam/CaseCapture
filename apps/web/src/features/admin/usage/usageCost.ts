import { USAGE_THRESHOLDS } from './usageThresholds';
import { usageStorageTotal, type HostingPrices, type UsageCounters, type UsageFeature, type UsageStorage, type UsageSummary } from '@casecapture/shared';

/**
 * Turns the meter's counters into money, with the owner's price list. Pure functions, no React.
 *
 * HOW THE NUMBER IS MADE (this is also what the "i" on the first tile shows):
 *   monthly cost = base + counted work x price + files held x price per GB
 * The counted work is scaled from the days the meter really counted (it starts on the day it was published) to a 30-day month.
 * The free amounts that come inside the Cloudflare plan are NOT subtracted, so the real invoice is this number or lower.
 */

export const BYTES_PER_GB = 1_000_000_000;
export const MONTH_DAYS = 30;

type CloudflarePrices = HostingPrices['cloudflare'];

/** The five kinds of billed work, in the order the formula lists them. */
export const COST_PART_IDS = ['requests', 'kvReads', 'kvWrites', 'd1Reads', 'd1Writes'] as const;
export type CostPartId = (typeof COST_PART_IDS)[number];
export type CostParts = Record<CostPartId, number>;

const PER_M = 1_000_000;

/** How many billed units each kind of work counted (KV deletes are billed like writes). */
export function partUnits(c: UsageCounters): CostParts {
  return { requests: c.requests, kvReads: c.kvReads, kvWrites: c.kvWrites + c.kvDeletes, d1Reads: c.rowsRead, d1Writes: c.rowsWritten };
}

/** The price per million of each kind of work. */
export function partPrices(p: CloudflarePrices): CostParts {
  return { requests: p.requestsPerM, kvReads: p.kvReadsPerM, kvWrites: p.kvWritesPerM, d1Reads: p.d1RowsReadPerM, d1Writes: p.d1RowsWrittenPerM };
}

/** USD of the work in `c` (not scaled to a month, no base, no files). */
export function costParts(c: UsageCounters, p: CloudflarePrices): CostParts {
  const units = partUnits(c);
  const price = partPrices(p);
  return Object.fromEntries(COST_PART_IDS.map((id) => [id, (units[id] / PER_M) * price[id]])) as CostParts;
}

export const sumParts = (parts: CostParts): number => COST_PART_IDS.reduce((sum, id) => sum + parts[id], 0);
export const variableCost = (c: UsageCounters, p: CloudflarePrices): number => sumParts(costParts(c, p));

/** The kinds of files a dentist holds, as the meter names them. */
export const STORAGE_KINDS = ['teamBytes', 'pagesBytes', 'shareBytes', 'logoBytes', 'libraryBytes'] as const;

export const storageGb = (bytes: number): number => bytes / BYTES_PER_GB;
/** USD a month for holding `bytes` in the file store. */
export const storageCost = (bytes: number, p: CloudflarePrices): number => storageGb(bytes) * p.r2PerGb;

const DAY_MS = 86_400_000;
const dayNumber = (day: string): number => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/** Days of `period` that the meter was already counting (it starts on `firstDay`; nothing earlier exists). */
export function observedDays(period: { from: string; to: string }, firstDay: string | null): number {
  const from = dayNumber(period.from);
  const to = dayNumber(period.to);
  const start = firstDay ? Math.max(from, dayNumber(firstDay)) : from;
  return Math.max(0, to - start + 1);
}

/** What to multiply the counted work by to get a 30-day month. */
export const monthFactor = (observed: number): number => (observed > 0 ? MONTH_DAYS / observed : 0);

export interface FeatureCost {
  feature: UsageFeature;
  /** USD a month (work only). */
  monthly: number;
  /** Share of the work's cost, 0..1. */
  share: number;
  requests: number;
  /** Share of all requests, 0..1. */
  requestShare: number;
}

export interface UsageCosts {
  observedDays: number;
  previousObservedDays: number;
  factor: number;
  /** The five kinds of work, USD a month. */
  parts: CostParts;
  /** The billed units behind `parts`, scaled to a 30-day month (what the formula shows next to each price). */
  units: CostParts;
  variableMonthly: number;
  previousVariableMonthly: number;
  storageBytes: number;
  storageGb: number;
  storageMonthly: number;
  baseMonthly: number;
  totalMonthly: number;
  activeDentists: number;
  previousActiveDentists: number;
  /** Everything (base and files too) divided by the active dentists; null with nobody active. */
  perActiveDentist: number | null;
  /** Work only, per active dentist: what the change badge compares. */
  variablePerDentist: number | null;
  previousVariablePerDentist: number | null;
  byFeature: FeatureCost[];
}

export function computeCosts(summary: UsageSummary, prices: HostingPrices): UsageCosts {
  const cf = prices.cloudflare;
  const observed = observedDays(summary.period, summary.meterCost.firstDay);
  const previousObserved = observedDays(summary.previousPeriod, summary.meterCost.firstDay);
  const factor = monthFactor(observed);
  const previousFactor = monthFactor(previousObserved);

  const parts = Object.fromEntries(COST_PART_IDS.map((id) => [id, costParts(summary.totals, cf)[id] * factor])) as CostParts;
  const units = Object.fromEntries(COST_PART_IDS.map((id) => [id, partUnits(summary.totals)[id] * factor])) as CostParts;
  const variableMonthly = sumParts(parts);
  const previousVariableMonthly = variableCost(summary.previousTotals, cf) * previousFactor;

  const storageBytes = usageStorageTotal(summary.storage.totals);
  const storageMonthly = storageCost(storageBytes, cf);
  const totalMonthly = cf.baseUsd + variableMonthly + storageMonthly;

  const active = summary.activeDentists;
  const previousActive = summary.previousActiveDentists;

  const byFeature = summary.features
    .map((f) => ({ feature: f.feature, monthly: variableCost(f.current, cf) * factor, requests: f.current.requests }))
    .filter((f) => f.requests > 0 || f.monthly > 0)
    .map((f) => ({
      ...f,
      share: variableMonthly > 0 ? f.monthly / variableMonthly : 0,
      requestShare: summary.totals.requests > 0 ? f.requests / summary.totals.requests : 0,
    }))
    .sort((a, b) => b.monthly - a.monthly || b.requests - a.requests);

  return {
    observedDays: observed,
    previousObservedDays: previousObserved,
    factor,
    parts,
    units,
    variableMonthly,
    previousVariableMonthly,
    storageBytes,
    storageGb: storageGb(storageBytes),
    storageMonthly,
    baseMonthly: cf.baseUsd,
    totalMonthly,
    activeDentists: active,
    previousActiveDentists: previousActive,
    perActiveDentist: active > 0 ? totalMonthly / active : null,
    variablePerDentist: active > 0 ? variableMonthly / active : null,
    previousVariablePerDentist: previousActive > 0 ? previousVariableMonthly / previousActive : null,
    byFeature,
  };
}

/** What one dentist's usage costs in a 30-day month: their counted work plus the files they hold (no share of the base). */
export function dentistMonthlyCost(counters: UsageCounters, storage: UsageStorage, factor: number, prices: HostingPrices): number {
  return variableCost(counters, prices.cloudflare) * factor + storageCost(usageStorageTotal(storage), prices.cloudflare);
}

/** The bill at `target` active dentists: the base stays, work and files grow with the number of dentists. Null when nobody is active (nothing to scale from). */
export function costAt(costs: UsageCosts, target: number): number | null {
  if (costs.activeDentists <= 0 || costs.observedDays <= 0) return null;
  return costs.baseMonthly + ((costs.variableMonthly + costs.storageMonthly) / costs.activeDentists) * target;
}

/* ---------------------------------------------------------------- the three kinds of hosting */

export const HOSTING_IDS = ['cloudflare', 'server', 'managed'] as const;
export type HostingId = (typeof HOSTING_IDS)[number];
export const SCALE_POINTS = [1000, 5000] as const;

export interface HostingFigure {
  id: HostingId;
  currency: 'USD' | 'EUR';
  /** The monthly figure at today's usage (null when there is nothing to scale from). */
  now: number | null;
  at1000: number | null;
  at5000: number | null;
  /** A fixed monthly price (a rented machine, a managed service) instead of one that follows use. */
  fixed: boolean;
}

export function hostingFigures(costs: UsageCosts, prices: HostingPrices): HostingFigure[] {
  const hasUsage = costs.activeDentists > 0 && costs.observedDays > 0;
  return [
    { id: 'cloudflare', currency: 'USD', now: hasUsage ? costs.totalMonthly : null, at1000: costAt(costs, 1000), at5000: costAt(costs, 5000), fixed: false },
    { id: 'server', currency: 'EUR', now: prices.server.monthlyEur, at1000: prices.server.monthlyEur, at5000: prices.server.monthlyEur, fixed: true },
    { id: 'managed', currency: 'USD', now: prices.managed.monthlyUsd, at1000: prices.managed.monthlyUsd, at5000: prices.managed.monthlyUsd, fixed: true },
  ];
}

/**
 * The kind of hosting to be on at today's usage: Cloudflare, unless another costs at least `margin` less (moving takes weeks, so a small saving is not worth it).
 * Euro and dollar prices are compared as written (there is no exchange rate in the price list). Null when there is no usage to price yet.
 */
export function recommendedHosting(figures: HostingFigure[], margin: number = USAGE_THRESHOLDS.moveMargin): HostingId | null {
  const cloudflare = figures.find((f) => f.id === 'cloudflare');
  if (!cloudflare || cloudflare.now === null) return null;
  let best: HostingFigure = cloudflare;
  for (const f of figures) if (f.id !== 'cloudflare' && f.now !== null && f.now <= cloudflare.now * (1 - margin) && f.now < (best.now ?? Infinity)) best = f;
  return best.id;
}
