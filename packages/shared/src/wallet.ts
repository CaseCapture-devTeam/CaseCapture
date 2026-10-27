import { z } from 'zod';
import type { LicenceClaims } from './licence.js';
import type { CreditsTier, LevelId } from './settings.js';
import type { RewardKind } from './rewards.js';

/**
 * Pay-as-you-go wallet (branch 7). Money is always an integer number of piasters (100 piasters = 1 EGP); the balance can
 * only be negative after an offline overspend. Nothing here carries patient data: a case is referred to by its random id.
 */

export const LEDGER_KINDS = ['topup', 'bonus', 'charge', 'adjustment', 'refund'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const QUOTA_LEDGER_KINDS = ['export', 'patient_page', 'team_case', 'video', 'video_clean', 'share_extra', 'share_download'] as const;
export type QuotaLedgerKind = (typeof QUOTA_LEDGER_KINDS)[number];

/** Largest single top-up or manual adjustment (piasters) - a sanity limit, not a business rule. */
export const WALLET_AMOUNT_MAX = 10_000_000;
/** How many ledger rows GET /v1/wallet returns. */
export const WALLET_LEDGER_LIMIT = 50;
export const ADJUST_REASON_MAX = 300;

// ---------------------------------------------------------------- request validation

/** Body of POST /v1/admin/users/:id/wallet/adjust. `amount` is signed (negative takes credit away). */
export const walletAdjustSchema = z.strictObject({
  amount: z
    .number('amount_invalid')
    .int('amount_invalid')
    .min(-WALLET_AMOUNT_MAX, 'amount_invalid')
    .max(WALLET_AMOUNT_MAX, 'amount_invalid')
    .refine((v) => v !== 0, 'amount_invalid'),
  reason: z.string('reason_invalid').trim().min(1, 'reason_invalid').max(ADJUST_REASON_MAX, 'reason_invalid'),
});
export type WalletAdjustInput = z.infer<typeof walletAdjustSchema>;

// ---------------------------------------------------------------- DTOs

export interface WalletLedgerEntryDto {
  id: string;
  kind: LedgerKind;
  /** Signed piasters: positive adds credit, negative (a charge) takes it. */
  amount: number;
  /** The case that was charged (its random id), for charges. */
  caseRef: string | null;
  /** Charge cycle of that case (1 = first paid export; 0 = the case's patient page, see PATIENT_PAGE_WALLET_CYCLE; -1 = the case shared with colleagues, see TEAM_CASE_WALLET_CYCLE; -2 = the case's video, see CASE_VIDEO_WALLET_CYCLE; -3 = the removal of the CaseCapture line from the case's video, see CASE_VIDEO_CLEAN_WALLET_CYCLE). */
  cycle: number | null;
  /** The top-up request this credit came from. */
  paymentRequestId: string | null;
  /** Set on a loyalty-level gift ('bonus' row): the level that was reached. */
  levelId: LevelId | null;
  createdAt: string;
}

/** The dentist's loyalty level (only present when the owner switched levels on). */
export interface LevelInfo {
  id: LevelId;
  name: { en: string; ar: string };
  /** Charged cases so far (all sources). */
  cases: number;
  /** The next level, or null at the top. */
  next: { id: LevelId; name: { en: string; ar: string }; minCases: number; giftCredits: number } | null;
}

export interface WalletTierDto {
  pay: number;
  bonus: number;
}

/** Response of GET /v1/wallet. */
export interface WalletResponse {
  /** Piasters; negative after an offline overspend (top up to clear it). */
  balance: number;
  negative: boolean;
  pricePerCase: number;
  /** Whole cases the positive balance still pays for (0 when negative). */
  casesLeft: number;
  /**
   * Gift cases earned so far (loyalty levels, invites, campaigns; not the bonus on a recharge): the sum of those gifts in piasters
   * divided by today's price per case, rounded down. Missing from older servers.
   */
  giftsEarned?: number;
  /** false = the owner switched pay-as-you-go off: no new top-ups (an existing balance can still be spent). */
  enabled: boolean;
  minTopup: number;
  /** Suggested recharge amounts (piasters), ascending. */
  topupAmounts: number[];
  tiers: WalletTierDto[];
  /** Loyalty level; null when the owner switched levels off. */
  level: LevelInfo | null;
  currency: 'EGP';
  /** Newest first, at most 50. Admin ids and admin-written reasons are never included. */
  ledger: WalletLedgerEntryDto[];
  /**
   * The patient page and shared team case charges that did NOT touch the wallet (a free first one, or a case of the plan, the trial or an extra pack),
   * newest first, at most 20: the ledger above lists the ones the wallet paid (a 'charge' row with cycle 0 = a page, -1 = a shared case). Each entry says
   * which of the two it is in `kind` (an entry without `kind`, from an older server, is a patient page). Missing from older servers.
   */
  pages?: WalletPageEntryDto[];
}

/**
 * One patient page or shared team case that cost no credits: what it was, when, and what paid for it ('free_page' = a free first page, 'free_team' = a free
 * first shared case, 'free_video' = a free first case video).
 */
export interface WalletPageEntryDto {
  id: string;
  /** Which charge this is. Missing (an older server) = 'patient_page'. */
  kind?: 'patient_page' | 'team_case' | 'video' | 'video_clean' | 'share_extra' | 'share_download';
  source: 'free_page' | 'free_team' | 'free_video' | 'trial' | 'plan' | 'bonus';
  /** ms since 1970, UTC. */
  at: number;
}

/**
 * One gift in the dentist's gift history (GET /v1/wallet/gifts). The raw ledger reason is NEVER sent (an admin adjustment carries staff text): only what
 * the gift was for (`kind`), its size in whole cases (today's price per case), the level for a level gift, and when (ms since 1970, UTC).
 */
export interface WalletGiftDto {
  id: string;
  kind: RewardKind;
  cases: number;
  levelId?: string;
  at: number;
}

/** Response of GET /v1/wallet/gifts: the newest 100 gifts, newest first. */
export interface WalletGiftsResponse {
  gifts: WalletGiftDto[];
}

export interface AdminWalletLedgerEntryDto extends WalletLedgerEntryDto {
  /** The staff member behind an adjustment. */
  actor: { id: string; name: string } | null;
  /** Adjustments only (max 300 characters). */
  reason: string | null;
}

/** A charge that started a new cycle because the dentist replaced most of the photos ("reused case" flag). */
export interface ReuseFlagDto {
  caseRef: string;
  cycle: number;
  at: string;
}

/** Response of GET /v1/admin/users/:id/wallet. */
export interface AdminWalletResponse {
  balance: number;
  negative: boolean;
  pricePerCase: number;
  /** Number of cycles (2 or more) that started with reason 'photos_replaced'. */
  reuseFlags: number;
  /** The newest flags (at most 20). */
  reuseCases: ReuseFlagDto[];
  ledger: AdminWalletLedgerEntryDto[];
  nextCursor: string | null;
}

/** Response of POST /v1/admin/users/:id/wallet/adjust. */
export interface WalletAdjustResponse {
  balance: number;
  entry: AdminWalletLedgerEntryDto;
}

/** The wallet numbers on the dentist's page in the console (the full history is GET .../wallet). */
export interface AdminUserWalletSummary {
  balance: number;
  reuseFlags: number;
}

/** The wallet block of the console overview. */
export interface AdminOverviewWallet {
  /** Piasters paid in approved top-ups this month (UTC), bonus not included. */
  topupRevenueThisMonth: number;
  /** Sum of every positive balance: credit dentists have paid for and not yet used. */
  balanceHeld: number;
  /** Dentists whose balance is below zero. */
  negativeBalances: number;
  /** Dentists with the most reuse flags (photos replaced), highest first, at most 5. */
  topReuse: { userId: string; name: string; flags: number }[];
}

// ---------------------------------------------------------------- money maths

/**
 * The bonus for one top-up: the bonus of the HIGHEST tier whose `pay` is at most `amount` (0 when no tier is reached).
 * Tiers need not be sorted. Example with 100 -> 10, 250 -> 40: paying 249 earns 10, paying 250 earns 40.
 */
export function topupBonus(amount: number, tiers: readonly CreditsTier[]): number {
  let best: CreditsTier | null = null;
  for (const tier of tiers) {
    if (tier.pay <= amount && (best === null || tier.pay > best.pay)) best = tier;
  }
  return best ? best.bonus : 0;
}

/** What one top-up puts into the wallet: what was paid, the bonus and the total credit. */
export function topupCredit(amount: number, tiers: readonly CreditsTier[]): { amount: number; bonus: number; total: number } {
  const bonus = topupBonus(amount, tiers);
  return { amount, bonus, total: amount + bonus };
}

/** Whole cases a balance pays for (a negative balance pays for none). */
export function casesLeft(balance: number, pricePerCase: number): number {
  return pricePerCase > 0 && balance > 0 ? Math.floor(balance / pricePerCase) : 0;
}

/**
 * The dentist-facing "credits" view of a balance (display only; the server keeps piasters). 1 credit = 1 case = `pricePerCase`.
 * A positive balance shows whole credits (floor: 12.9 cases of money is 12 credits). A negative balance (an offline
 * overspend) shows the debt rounded against the dentist, -ceil(|balance| / price), so -1 piaster is "-1 credit", never "0".
 * A price of 0 (or less) has no meaningful credit value, so it gives 0.
 */
export function creditsOf(balance: number, pricePerCase: number): number {
  if (!(pricePerCase > 0) || !Number.isFinite(balance)) return 0;
  if (balance >= 0) return Math.floor(balance / pricePerCase);
  return -Math.ceil(-balance / pricePerCase);
}

/** What a recharge of `amount` (+ `bonus`) piasters shows as credits: the total, and how many of those are free. */
export function creditsBreakdown(amount: number, bonus: number, pricePerCase: number): { credits: number; free: number } {
  const credits = creditsOf(amount + bonus, pricePerCase);
  return { credits, free: Math.max(0, credits - creditsOf(amount, pricePerCase)) };
}

/** Sum of ledger amounts = the balance (the server keeps a cached copy that must always equal it). */
export function ledgerBalance(entries: readonly { amount: number }[]): number {
  return entries.reduce((sum, e) => sum + e.amount, 0);
}

// ---------------------------------------------------------------- charge order (device side)

export type ChargeSource = 'trial' | 'plan' | 'bonus' | 'wallet';

export interface NextCharge {
  /** Where the next case would be paid from, or null when nothing covers it (the app must block or ask for a top-up). */
  source: ChargeSource | null;
  /** Piasters that would leave the wallet (0 unless source is 'wallet'). */
  price: number;
  reason?: 'trial_exhausted' | 'limit_reached';
}

/**
 * Where the next case export is paid from, using the licence card: free trial cases, then the plan's monthly allowance,
 * then extra-case pack credits, then the wallet. `pendingLocal` = legacy charges (queued by an old app version) that the
 * licence does not include yet; they are spent through the same order first. New app versions charge online first, so
 * their licence card is already up to date.
 * (The server is always the judge; this only tells the app whether to allow the export.)
 */
export function nextChargeSource(claims: Pick<LicenceClaims, 'quota' | 'wallet'>, pendingLocal: number, now: number): NextCharge {
  const q = claims.quota;
  const price = claims.wallet?.pricePerCase ?? 0;
  let wallet = claims.wallet?.balance ?? 0;
  let trial = q.isTrial ? Math.max(0, q.trialLimit - q.trialUsed) : 0;
  let plan = q.isTrial ? 0 : q.monthlyLimit === null ? Number.POSITIVE_INFINITY : Math.max(0, q.monthlyLimit - (now > q.periodEnd ? 0 : q.usedThisPeriod));
  let bonus = q.isTrial ? 0 : q.bonusRemaining;

  const step = (): ChargeSource | null => {
    if (trial > 0) {
      trial -= 1;
      return 'trial';
    }
    if (plan > 0) {
      plan -= 1;
      return 'plan';
    }
    if (bonus > 0) {
      bonus -= 1;
      return 'bonus';
    }
    if (price > 0 && wallet >= price) {
      wallet -= price;
      return 'wallet';
    }
    return null;
  };

  // Legacy charges queued by an old app version. A pending case nothing covers is only flagged by the server (the wallet never goes below zero).
  for (let i = 0; i < Math.max(0, pendingLocal); i++) step();
  const source = step();
  if (source) return { source, price: source === 'wallet' ? price : 0 };
  return { source: null, price: 0, reason: q.isTrial ? 'trial_exhausted' : 'limit_reached' };
}
