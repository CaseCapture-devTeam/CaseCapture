import type { CreditsTier } from '@casecapture/shared';

/** Pure helpers for the owner's bonus-tier editor (Settings, Credits). Money is piasters everywhere. */

export const MAX_TIERS = 10;

/**
 * The tiers as they will be saved: rows with no amount are dropped, a bonus that is not a number becomes 0, two rows with
 * the same "pay" keep the LAST one typed, and the list is sorted from the smallest to the largest amount.
 */
export function normalizeTiers(rows: readonly CreditsTier[]): CreditsTier[] {
  const byPay = new Map<number, CreditsTier>();
  for (const r of rows) {
    if (!Number.isFinite(r.pay) || r.pay <= 0) continue;
    const pay = Math.round(r.pay);
    const bonus = Number.isFinite(r.bonus) && r.bonus > 0 ? Math.round(r.bonus) : 0;
    byPay.set(pay, { pay, bonus });
  }
  return [...byPay.values()].sort((a, b) => a.pay - b.pay);
}

/** What one row means for a customer: pays X, gets Y, which is +Z% extra. */
export function tierSummary(t: CreditsTier): { pay: number; get: number; bonus: number; percent: number } {
  const pay = Number.isFinite(t.pay) ? t.pay : 0;
  const bonus = Number.isFinite(t.bonus) ? Math.max(0, t.bonus) : 0;
  return { pay, get: pay + bonus, bonus, percent: pay > 0 ? Math.round((bonus / pay) * 100) : 0 };
}

export type TierProblem = 'empty_amount' | 'duplicate' | 'unsorted' | null;

/** What will change when the list is saved, so the editor can warn ("rows will be sorted", "two rows have the same amount"). */
export function tierProblem(rows: readonly CreditsTier[]): TierProblem {
  const pays = rows.map((r) => r.pay);
  if (pays.some((p) => !Number.isFinite(p) || p <= 0)) return 'empty_amount';
  if (new Set(pays).size !== pays.length) return 'duplicate';
  if (pays.some((p, i) => i > 0 && p < pays[i - 1]!)) return 'unsorted';
  return null;
}

/** Move a row up or down (no change at the ends). */
export function moveTier<T>(rows: readonly T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (index < 0 || index >= rows.length || j < 0 || j >= rows.length) return [...rows];
  const next = [...rows];
  [next[index], next[j]] = [next[j]!, next[index]!];
  return next;
}
