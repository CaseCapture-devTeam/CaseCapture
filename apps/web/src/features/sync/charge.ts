import { DEFAULT_TIME_ZONE, addCalendarDays } from '@casecapture/shared';
import { nextChargeSource, type ChargeReason, type ChargeSource, type LicenceClaims } from '@casecapture/shared';
import { effectiveCharge } from '@/domain/charge';
import type { CaseCharge, CaseRecord } from '@/domain/types';
import { photosReplaced } from '@/features/photos/dhash';
import type { CountRule } from './quota';

/**
 * What happens when this case is exported: free re-export, one case from the plan/wallet, or blocked. Pure: everything it
 * needs is passed in, so the export page (which shows it before the click) and the export itself (which acts on it) always
 * agree. The server is still the judge: a `charge` plan is only a forecast, the export itself asks the server first
 * (see `authoriseCharge`) and nothing is spent offline.
 */

export const DEFAULT_CREDITS = { freeWindowDays: 30, photoChangeThresholdPct: 50 } as const;

export type ExportPlan =
  /** Nothing to charge or check (an old licence card without quota numbers). */
  | { kind: 'open' }
  /** A re-export inside the free window: no charge. `until` = ms epoch the free window ends. */
  | { kind: 'free'; until: number }
  /** This export starts a new cycle and costs one case (from `source`). `price` is piasters, only for the wallet. */
  | { kind: 'charge'; cycle: number; reason: ChargeReason; source: ChargeSource; price: number; unlimited: boolean }
  /** Nothing covers the charge: the dentist must upgrade or top up. */
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached'; cycle: number; chargeReason: ChargeReason; canTopUp: boolean };

export interface ExportPlanInput {
  claims: LicenceClaims | null | undefined;
  countRule: CountRule;
  /** The case's charge memory (see `effectiveCharge`). */
  charge: CaseCharge | null;
  /** Charges this device made that the licence card does not include yet. */
  pendingLocal: number;
  now: number;
  /** Hashes of the case's photos right now, or null when they could not be read. */
  currentHashes: string[] | null;
}

export function planExport(i: ExportPlanInput): ExportPlan {
  const { claims } = i;
  const q = claims?.quota;
  if (!claims || !q) return { kind: 'open' };
  const credits = { ...DEFAULT_CREDITS, ...(claims.credits ?? {}) };

  let cycle = 1;
  let reason: ChargeReason = 'first';
  // A case without a charge memory is charged on its first export, whatever the counting rule: under "count on create" the
  // charge is normally taken online at creation, and a case created offline is charged here, online, on its first export.
  if (i.charge) {
    // N CALENDAR days after the charge, on the same calendar our server counts them on (Egypt's, summer time included), so the app and the server always agree on the last free moment.
    const until = addCalendarDays(i.charge.chargedAt, credits.freeWindowDays, DEFAULT_TIME_ZONE);
    if (i.now > until) {
      cycle = i.charge.cycle + 1;
      reason = 'window_expired';
    } else if (i.currentHashes && photosReplaced(i.currentHashes, i.charge.photoHashes, credits.photoChangeThresholdPct)) {
      cycle = i.charge.cycle + 1;
      reason = 'photos_replaced';
    } else {
      return { kind: 'free', until };
    }
  }

  const next = nextChargeSource(claims, i.pendingLocal, i.now);
  if (!next.source) {
    return { kind: 'blocked', reason: next.reason ?? 'limit_reached', cycle, chargeReason: reason, canTopUp: claims.wallet?.enabled !== false && !!claims.wallet };
  }
  return { kind: 'charge', cycle, reason, source: next.source, price: next.price, unlimited: !q.isTrial && q.monthlyLimit === null };
}

/**
 * A plan that used its last case is "blocked" on the licence card, but the card can be behind the server: a renewal the dentist
 * already paid for, waiting in the queue, starts the moment the plan's cases run out, inside the charge call itself. So a
 * plan-allowance stop is still sent to the server (the judge): a 402 gives the "out of cases" answer, a success carries on.
 * A used-up free trial has no queue behind it and stays a local stop.
 */
export const asksServerWhenBlocked = (plan: { kind: string; reason?: string }): boolean => plan.kind === 'blocked' && plan.reason === 'limit_reached';

/** Plan for a case record (uses its charge memory). */
export const planForCase = (c: Pick<CaseRecord, 'charge' | 'countedAt'>, rest: Omit<ExportPlanInput, 'charge'>): ExportPlan => planExport({ ...rest, charge: effectiveCharge(c) });

/** The charge memory to store after a paid export. */
export const chargeAfterExport = (cycle: number, now: number, photoHashes: string[]): CaseCharge => ({ cycle, chargedAt: now, photoHashes });
