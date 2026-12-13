import { USAGE_FREE_FILE_STORE_GB } from '@casecapture/shared';

/**
 * Every number that decides what "What the numbers say" writes, in ONE table. Change a threshold here and nowhere else.
 * Shares are 0..1; money is US dollars a month; "times" is a multiple of the typical (median) dentist.
 */
export const USAGE_THRESHOLDS = {
  /** Fewer requests than this in the period: not enough to say anything about where they come from. */
  minRequests: 1000,
  /** One feature group above this share of all requests is called out. */
  heavyFeatureShare: 0.5,
  /** The "few dentists make most of the cost" line: how many dentists, what share, and how many active dentists it takes to mean anything. */
  topDentists: 3,
  topDentistsShare: 0.4,
  minActiveForTop: 6,
  /** The free file store (GB) that comes with the plan, and the share of it from which the owner is told to watch it. */
  freeFileStoreGb: USAGE_FREE_FILE_STORE_GB,
  filesWatchShare: 0.5,
  /** The file-store writes line: their share of the file store's cost, and the least a month (USD) the file store must cost to be worth a line. */
  kvWritesShare: 0.7,
  kvMinMonthly: 0.1,
  /** Cost of one active dentist a month (USD): at or below `safe` pricing is safe, from `high` it is a problem. Below this many active dentists the base dominates, so "high" is only "watch". */
  perDentistSafe: 0.5,
  perDentistHigh: 2,
  minActiveForPricing: 10,
  /** Another kind of hosting must be cheaper than Cloudflare by this much (0.5 = half) before it is suggested: moving costs weeks of work, and a rented server also needs a person to look after it. */
  moveMargin: 0.5,
  /** A dentist at or above this many times the median requests (and at least `heavyDentistMinRequests`) is "heavy"; needs this many active dentists to know what typical is. */
  heavyDentistTimes: 20,
  heavyDentistMinRequests: 500,
  minActiveForTypical: 5,
  /** The most lines the section ever shows. */
  maxConclusions: 7,
} as const;
