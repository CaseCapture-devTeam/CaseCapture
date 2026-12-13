import { canCountCase, nextChargeSource, type ChargeSource, type LicenceClaims } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { isSample } from '@/features/sample/flag';

/**
 * What making the video of this case costs, shown on the video card BEFORE the dentist taps "Make the video". Pure: everything it needs is passed in.
 * The server is still the judge (the video is charged by `ensureVideoCharged`, online); this is a forecast, exactly like `planTeamCost` for a shared case.
 *
 * A case video costs one case ONCE per case: after that (this device remembers the charge) making it again is free, also with no connection. The dentist's first
 * video (an owner setting carried by the licence card) comes before every other source. The made-up SAMPLE case makes it free and marked SAMPLE.
 */
export type VideoCostPlan =
  /** The made-up sample case: free, marked SAMPLE, works offline and charges nothing. */
  | { kind: 'sample' }
  /** Already paid for this case: making it again is free, and needs no connection. */
  | { kind: 'paid' }
  /** The licence card has no quota numbers (an old card): nothing is forecast, the server decides. */
  | { kind: 'open' }
  /** One of the dentist's free first videos. `total` = how many free ones every dentist gets, `leftAfter` = how many remain after this one. */
  | { kind: 'free'; total: number; leftAfter: number }
  /** It costs one case from `source`. `price` = piasters, only for the wallet. `leftAfter` = cases left after it (null: unlimited or the wallet). */
  | { kind: 'charge'; source: ChargeSource; price: number; unlimited: boolean; leftAfter: number | null }
  /** Nothing covers it: the dentist must recharge. */
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

export function planVideoCost(
  claims: LicenceClaims | null | undefined,
  c: Pick<CaseRecord, 'videoCharge' | 'sample'>,
  now: number,
  /** Cases an old app queued that the licence card does not include yet (0 when unknown). */
  pendingLocal = 0,
): VideoCostPlan {
  if (isSample(c)) return { kind: 'sample' };
  if (c.videoCharge?.chargedAt) return { kind: 'paid' };
  if (!claims?.quota) return { kind: 'open' };
  const free = claims.videos;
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

/**
 * What REMOVING the "Made with CaseCapture" line costs, shown on the studio BEFORE "Make the video" while the line is switched off: one case, once per case, with NO free
 * first one (the free first video belongs to the video, not to this). It comes from the same sources, in the same order, as a video after the free one. Pure; the server
 * is still the judge (see `ensureVideoCleanCharged`).
 *
 * `alsoPaysVideo`: the video itself is not paid for yet and will take a case first (it is not the free one), so the clean charge comes after it and sees one case less.
 */
export type CleanCostPlan =
  /** The made-up sample case: free (and the film keeps its SAMPLE mark). */
  | { kind: 'sample' }
  /** The line was already removed and paid for on this case: making a clean video again is free, also with no connection. */
  | { kind: 'paid' }
  /** The licence card has no quota numbers (an old card): nothing is forecast, the server decides. */
  | { kind: 'open' }
  /** One more case from `source`. `price` = piasters, only for the wallet. `leftAfter` = cases left after it (null: unlimited or the wallet). */
  | { kind: 'charge'; source: ChargeSource; price: number; unlimited: boolean; leftAfter: number | null }
  /** Nothing covers it: the dentist can keep the line, or recharge. */
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached' };

export function planCleanCost(
  claims: LicenceClaims | null | undefined,
  c: Pick<CaseRecord, 'videoCleanCharge' | 'sample'>,
  now: number,
  /** True when the video itself is going to take a case first (a first make that is not the free one). */
  alsoPaysVideo = false,
  pendingLocal = 0,
): CleanCostPlan {
  if (isSample(c)) return { kind: 'sample' };
  if (c.videoCleanCharge?.chargedAt) return { kind: 'paid' };
  if (!claims?.quota) return { kind: 'open' };
  const before = pendingLocal + (alsoPaysVideo ? 1 : 0);
  const next = nextChargeSource(claims, before, now);
  if (!next.source) return { kind: 'blocked', reason: next.reason ?? 'limit_reached' };
  const unlimited = !claims.quota.isTrial && claims.quota.monthlyLimit === null;
  const remaining = canCountCase(claims, before, now).remaining;
  return {
    kind: 'charge',
    source: next.source,
    price: next.price,
    unlimited,
    leftAfter: next.source === 'wallet' || unlimited || remaining === null ? null : Math.max(0, remaining - 1),
  };
}

/** Whether the video itself will take a case (so the clean charge, if any, comes after it). */
export const videoTakesCase = (plan: VideoCostPlan): boolean => plan.kind === 'charge';
