import { STORAGE_RUNWAY_LONG_MONTHS, type HostingPrices, type Permission, type UsageFeature, type UsageSummary } from '@casecapture/shared';
import { BYTES_PER_GB, hostingFigures, recommendedHosting, type HostingFigure, type HostingId, type UsageCosts } from './usageCost';
import { heavyDentists, topCost, type DentistView } from './usageLogic';
import { USAGE_THRESHOLDS as T } from './usageThresholds';

/**
 * "What the numbers say" on the Usage & hosting tab: a few plain sentences the page writes from the meter's numbers, each with a tone and (where there is
 * something to do) an action. Pure rules, no React, no words: the words live in `console.usage.say.<id>` (English and Arabic).
 * Every threshold is in `usageThresholds.ts`.
 *
 *   fix  = something costs more than it should: look at it        keep = fine as it is        grow = a chance, or something to watch
 */

export type SayTone = 'fix' | 'keep' | 'grow';

/** Where a conclusion's button goes. `none` = nothing to click (the sentence is the answer). */
export type SayAction =
  | { kind: 'none' }
  | { kind: 'dentists'; focus: 'top-cost' | 'heavy' }
  | { kind: 'hosting' }
  | { kind: 'link'; to: string; permission: Permission; labelKey: string };

/** Every sentence the engine can write; each has a `title` and a `body` under `console.usage.say.<id>`. */
export const USAGE_SAY_IDS = [
  'heavy-feature-live',
  'heavy-feature',
  'few-dentists',
  'files-full',
  'files-ends',
  'files-share',
  'files-watch',
  'kv-writes-library',
  'kv-writes',
  'pricing-safe',
  'pricing-watch',
  'pricing-high',
  'hosting-stay',
  'hosting-cheaper',
  'heavy-dentists',
] as const;
export type UsageSayId = (typeof USAGE_SAY_IDS)[number];

/** Numbers and words-to-be (a feature group, a kind of hosting) a sentence needs. `count` picks the plural form; the page writes the rest. */
export interface UsageConclusion {
  id: UsageSayId;
  tone: SayTone;
  params: {
    count?: number;
    percent?: number;
    feature?: UsageFeature;
    hosting?: HostingId;
    gb?: number;
    freeGb?: number;
    months?: number;
    usd?: number;
    /** The price of the cheaper kind of hosting, in its own currency (euro for a rented server). */
    price?: number;
    cloudflareUsd?: number;
    times?: number;
  };
  action: SayAction;
}

export interface SayInput {
  summary: UsageSummary;
  costs: UsageCosts;
  prices: HostingPrices;
  /** The dentists table's rows; null while it is loading or failed (the rules that need it are skipped). */
  dentists: readonly DentistView[] | null;
  /** How fast the files held grow, bytes a day, when the history is known; null when it is not (the meter has no total history yet). */
  growthBytesPerDay: number | null;
}

const TONE_RANK: Record<SayTone, number> = { fix: 0, grow: 1, keep: 2 };
const SETTINGS_LINK: SayAction = { kind: 'link', to: '/admin/settings', permission: 'settings.view', labelKey: 'console.usage.say.openSettings' };
const NONE: SayAction = { kind: 'none' };

const sharePercent = (share: number) => Math.round(share * 100);

/** The conclusions in the order the page shows them: things to fix first, then things to watch, then what is fine. At most `maxConclusions`; none when nothing was counted yet. */
export function conclude(input: SayInput): UsageConclusion[] {
  const { summary, costs, dentists } = input;
  if (costs.observedDays <= 0 || summary.totals.requests <= 0) return [];
  const out: UsageConclusion[] = [];

  // 1. One feature group makes most of the requests.
  const topFeature = [...costs.byFeature].sort((a, b) => b.requests - a.requests)[0];
  if (topFeature && summary.totals.requests >= T.minRequests && topFeature.requestShare >= T.heavyFeatureShare) {
    out.push({ id: topFeature.feature === 'live' ? 'heavy-feature-live' : 'heavy-feature', tone: 'fix', params: { feature: topFeature.feature, percent: sharePercent(topFeature.requestShare) }, action: NONE });
  }

  // 2. A few dentists make a large share of the cost.
  if (dentists && dentists.filter((d) => d.requests > 0).length >= T.minActiveForTop) {
    const total = costs.variableMonthly + costs.storageMonthly;
    const top = topCost(dentists, T.topDentists);
    const share = total > 0 ? top.reduce((sum, d) => sum + d.cost, 0) / total : 0;
    if (share >= T.topDentistsShare) out.push({ id: 'few-dentists', tone: 'fix', params: { count: top.length, percent: sharePercent(Math.min(1, share)) }, action: { kind: 'dentists', focus: 'top-cost' } });
  }

  // 3. The files held, against the free file store.
  if (summary.storage.day !== null && costs.storageBytes > 0) {
    const gb = costs.storageBytes / BYTES_PER_GB;
    const free = T.freeFileStoreGb;
    const growth = input.growthBytesPerDay;
    if (gb >= free) out.push({ id: 'files-full', tone: 'fix', params: { gb, freeGb: free }, action: SETTINGS_LINK });
    else if (growth !== null && growth > 0 && Math.max(1, Math.round((free - gb) / ((growth * 30) / BYTES_PER_GB))) <= STORAGE_RUNWAY_LONG_MONTHS) {
      // (more than 10 years is not worth a sentence about an end date: it falls through to the share lines)
      const months = Math.max(1, Math.round((free - gb) / ((growth * 30) / BYTES_PER_GB)));
      out.push({ id: 'files-ends', tone: months <= 12 ? 'fix' : 'grow', params: { gb, freeGb: free, months, count: months }, action: SETTINGS_LINK });
    } else {
      const share = gb / free;
      const watch = share >= T.filesWatchShare;
      out.push({ id: watch ? 'files-watch' : 'files-share', tone: watch ? 'fix' : 'keep', params: { gb, freeGb: free, percent: sharePercent(share) }, action: watch ? SETTINGS_LINK : NONE });
    }
  }

  // 4. File-store writes dominate the file store's bill.
  const kvReadCost = costs.parts.kvReads;
  const kvWriteCost = costs.parts.kvWrites;
  const kv = kvReadCost + kvWriteCost;
  if (kv >= T.kvMinMonthly && kvWriteCost / kv >= T.kvWritesShare) {
    const writer = [...summary.features].sort((a, b) => b.current.kvWrites + b.current.kvDeletes - (a.current.kvWrites + a.current.kvDeletes))[0];
    out.push({ id: writer?.feature === 'library' ? 'kv-writes-library' : 'kv-writes', tone: 'fix', params: { percent: sharePercent(kvWriteCost / kv), feature: writer?.feature }, action: NONE });
  }

  // 5. What one active dentist costs, against what is safe.
  if (costs.perActiveDentist !== null) {
    const usd = costs.perActiveDentist;
    const enough = costs.activeDentists >= T.minActiveForPricing;
    const id: UsageSayId = usd <= T.perDentistSafe ? 'pricing-safe' : usd >= T.perDentistHigh && enough ? 'pricing-high' : 'pricing-watch';
    out.push({ id, tone: id === 'pricing-safe' ? 'keep' : id === 'pricing-high' ? 'fix' : 'grow', params: { usd, count: costs.activeDentists }, action: NONE });
  }

  // 6. Which kind of hosting to be on.
  const figures = hostingFigures(costs, input.prices);
  const best = recommendedHosting(figures);
  if (best) {
    const cloudflare = figures.find((f): f is HostingFigure => f.id === 'cloudflare')!;
    const chosen = figures.find((f) => f.id === best)!;
    if (best === 'cloudflare') out.push({ id: 'hosting-stay', tone: 'keep', params: {}, action: { kind: 'hosting' } });
    else out.push({ id: 'hosting-cheaper', tone: 'grow', params: { hosting: best, price: chosen.now ?? 0, cloudflareUsd: cloudflare.now ?? 0 }, action: { kind: 'hosting' } });
  }

  // 7. Dentists far above the typical one: usually a device repeating one request.
  if (dentists) {
    const { heavy } = heavyDentists(dentists);
    if (heavy.length > 0) out.push({ id: 'heavy-dentists', tone: 'fix', params: { count: heavy.length, times: T.heavyDentistTimes }, action: { kind: 'dentists', focus: 'heavy' } });
  }

  return out.map((c, index) => ({ c, index })).sort((a, b) => TONE_RANK[a.c.tone] - TONE_RANK[b.c.tone] || a.index - b.index).map((x) => x.c).slice(0, T.maxConclusions);
}
