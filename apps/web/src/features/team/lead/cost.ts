import { canCountCase, nextChargeSource, type ChargeSource, type LicenceClaims } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';

/**
 * What sharing this case with colleagues costs, shown above "Share with colleagues" BEFORE the dentist taps it. Pure: everything it needs is passed in.
 * The server is still the judge (the sharing is charged by `ensureTeamCharged`, online); this is a forecast, exactly like `planPageCost` for a patient page.
 *
 * A shared case costs one case ONCE per case: after that (the case is shared now, or this device remembers the charge: it was shared and stopped) it is `paid`
 * and adding colleagues, comments, updates, stopping and sharing again are free. The dentist's first free shared cases (an owner setting carried by the
 * licence card) come before every other source.
 */
export type TeamCostPlan =
  /** Already paid for this case: everything after the first sharing is free. */
  | { kind: 'paid' }
  /** The licence card has no quota numbers (an old card): nothing is forecast, the server decides. */
  | { kind: 'open' }
  /** One of the dentist's free first shared cases. `total` = how many free ones every dentist gets, `leftAfter` = how many remain after this one. */
  | { kind: 'free'; total: number; leftAfter: number }
  /** It costs one case from `source`. `price` = piasters, only for the wallet. `leftAfter` = cases left after it (null: unlimited or the wallet). */
  | { kind: 'charge'; source: ChargeSource; price: number; unlimited: boolean; leftAfter: number | null }
  /** Nothing covers it: the dentist must recharge. */
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

export function planTeamCost(
  claims: LicenceClaims | null | undefined,
  c: Pick<CaseRecord, 'team' | 'teamCharge'>,
  now: number,
  /** Cases an old app queued that the licence card does not include yet (0 when unknown). */
  pendingLocal = 0,
): TeamCostPlan {
  if (c.team || c.teamCharge?.chargedAt) return { kind: 'paid' };
  if (!claims?.quota) return { kind: 'open' };
  const free = claims.teamCases;
  if (free && free.freeLeft > 0) return { kind: 'free', total: free.free, leftAfter: free.freeLeft - 1 };
  const next = nextChargeSource(claims, pendingLocal, now);
  if (!next.source) return { kind: 'blocked', reason: next.reason ?? 'limit_reached' };
  const unlimited = !claims.quota.isTrial && claims.quota.monthlyLimit === null;
  const remaining = canCountCase(claims, pendingLocal, now).remaining;
  return {
    kind: 'charge',
    source: next.source,
    price: next.price,
    unlimited,
    leftAfter: next.source === 'wallet' || unlimited || remaining === null ? null : Math.max(0, remaining - 1),
  };
}
