import { canCountCase, nextChargeSource, type ChargeSource, type LicenceClaims } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';

/**
 * What making the patient page of this case costs, shown above "Create the patient's page" BEFORE the dentist taps it. Pure: everything it needs is passed in.
 * The server is still the judge (the page is charged by `ensurePageCharged`, online); this is a forecast, exactly like `planExport` for an export.
 *
 * A patient page costs one case ONCE per case: after that (the page exists, was stopped, or this device remembers the charge) it is `paid` and nothing is
 * said about cost except "updates are free". The dentist's first free pages (an owner setting carried by the licence card) come before every other source.
 */
export type PageCostPlan =
  /** Already paid for this case (or the page was made before pages cost a case): updates, stopping and a new page for the same case are free. */
  | { kind: 'paid' }
  /** The licence card has no quota numbers (an old card): nothing is forecast, the server decides. */
  | { kind: 'open' }
  /** One of the dentist's free first pages. `total` = how many free pages every dentist gets, `leftAfter` = how many remain after this one. */
  | { kind: 'free'; total: number; leftAfter: number }
  /** It costs one case from `source`. `price` = piasters, only for the wallet. `leftAfter` = cases left after it (null: unlimited or the wallet). */
  | { kind: 'charge'; source: ChargeSource; price: number; unlimited: boolean; leftAfter: number | null }
  /** Nothing covers it: the dentist must recharge. */
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

export function planPageCost(
  claims: LicenceClaims | null | undefined,
  c: Pick<CaseRecord, 'patientPage' | 'patientPageCharge'>,
  pendingLocal: number,
  now: number,
): PageCostPlan {
  if (c.patientPage || c.patientPageCharge) return { kind: 'paid' };
  if (!claims?.quota) return { kind: 'open' };
  const free = claims.patientPages;
  if (free && free.freeLeft > 0) return { kind: 'free', total: free.free, leftAfter: free.freeLeft - 1 };
  const next = nextChargeSource(claims, pendingLocal, now);
  if (!next.source) return { kind: 'blocked', reason: next.reason ?? 'limit_reached' };
  const unlimited = !claims.quota.isTrial && claims.quota.monthlyLimit === null;
  const remaining = canCountCase(claims, pendingLocal, now).remaining;
  return { kind: 'charge', source: next.source, price: next.price, unlimited, leftAfter: next.source === 'wallet' || unlimited || remaining === null ? null : Math.max(0, remaining - 1) };
}
