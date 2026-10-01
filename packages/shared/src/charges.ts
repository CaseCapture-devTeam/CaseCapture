import { z } from 'zod';
import { CHARGE_REASONS, type ChargeReason } from './events.js';

/**
 * POST /v1/charges: a NEW case (a new charge cycle) must be authorised by the server while the device is online.
 * The server takes the allowance (free trial case, plan case, extra pack case or wallet credit) in one guarded step and
 * answers with the fresh licence card. There is no offline spending. Free re-exports (same cycle, inside the free window)
 * and all editing never call this.
 *
 * Privacy: only the anonymous case UUID, a number and a fixed word travel; never any text the dentist typed.
 */

/** Cycle 1 may only say 'first'; a later cycle must say why it started and cannot be 'first'. */
const cycleAndReasonAgree = (d: { cycle: number; reason: ChargeReason }) => (d.cycle === 1 ? d.reason === 'first' : d.reason !== 'first');

export const chargeRequestSchema = z
  .strictObject({
    /** The case's anonymous sync UUID (the same one usage events use). */
    caseRef: z.uuid(),
    cycle: z.number().int().min(1).max(1000),
    reason: z.enum(CHARGE_REASONS),
  })
  .refine(cycleAndReasonAgree, { message: 'cycle_reason_mismatch', path: ['reason'] });
export type ChargeRequest = z.infer<typeof chargeRequestSchema>;

export type ChargeResponseSource = 'trial' | 'plan' | 'bonus' | 'wallet';

/** 200 answer of POST /v1/charges. */
export interface ChargeResponse {
  source: ChargeResponseSource;
  /** Piasters taken from the wallet (0 unless source is 'wallet'). */
  charged: number;
  /** True when this case and cycle had been charged before: nothing was taken now (a safe retry). */
  alreadyCharged: boolean;
  /** The cycle that was charged. Differs from the requested one when the server knew better (see `reason`). */
  cycle: number;
  /** Why this cycle started. 'window_expired' when the server moved a stale cycle on by itself. */
  reason: ChargeReason;
  /** ms epoch of the charge (the device starts the free re-export window from here). */
  chargedAt: number;
  /** A fresh licence card with the updated numbers. */
  licence: string;
}

/** The `fields` of a 402 `no_allowance` answer, as the app reads them: path -> code. */
export const NO_ALLOWANCE_FIELD = { reason: 'reason', canTopUp: 'canTopUp' } as const;
export type NoAllowanceReason = 'trial_exhausted' | 'limit_reached';
