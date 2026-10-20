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

/** What a charge is for: an export of the case (the default, what older apps send), the case's patient page (once per case, see patientPage.ts), the case's team sharing (once per case, see teamCase.ts), the case's video (once per case, see caseVideo.ts), or the removal of the CaseCapture line from the case's video (once per case, no free first one), or one extra live share link for 30 days (`share_extra`: the anonymous caseRef is the extra's own id; no free first one), or the PDF download of one share link (`share_download`: the caseRef is derived from the link's id, once per link; free for Pro). */
export const CHARGE_KINDS = ['export', 'patient_page', 'team_case', 'video', 'video_clean', 'share_extra', 'share_download'] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const chargeRequestSchema = z
  .strictObject({
    /** The case's anonymous sync UUID (the same one usage events use). */
    caseRef: z.uuid(),
    cycle: z.number().int().min(1).max(1000),
    reason: z.enum(CHARGE_REASONS),
    /** Missing = 'export' (an older app). A patient page and a team case are charged once per case: cycle 1, reason 'first'. */
    kind: z.enum(CHARGE_KINDS).optional(),
    /**
     * Patient page only: this case already had a page before patient pages cost a case. The server honours it only while the dentist still holds an
     * unused "legacy" token (one per page that existed when the charge was introduced); with none left the page is charged like any other.
     */
    legacy: z.literal(true).optional(),
  })
  .refine(cycleAndReasonAgree, { message: 'cycle_reason_mismatch', path: ['reason'] })
  .refine((d) => d.kind === 'patient_page' || d.legacy === undefined, { message: 'legacy_needs_page', path: ['legacy'] })
  .refine((d) => d.kind !== 'patient_page' || d.cycle === 1, { message: 'page_cycle_must_be_1', path: ['cycle'] })
  .refine((d) => d.kind !== 'team_case' || (d.cycle === 1 && d.reason === 'first'), { message: 'team_cycle_must_be_1', path: ['cycle'] })
  .refine((d) => d.kind !== 'video' || (d.cycle === 1 && d.reason === 'first'), { message: 'video_cycle_must_be_1', path: ['cycle'] })
  .refine((d) => d.kind !== 'video_clean' || (d.cycle === 1 && d.reason === 'first'), { message: 'video_clean_cycle_must_be_1', path: ['cycle'] })
  .refine((d) => (d.kind !== 'share_extra' && d.kind !== 'share_download') || (d.cycle === 1 && d.reason === 'first'), { message: 'share_cycle_must_be_1', path: ['cycle'] });
export type ChargeRequest = z.infer<typeof chargeRequestSchema>;

/**
 * Where the case came from. 'free_page' = one of the dentist's free first patient pages; 'grandfathered' = a page made before pages cost a case;
 * 'free_team' = one of the dentist's free first team cases; 'free_video' = one of the dentist's free first case videos. A clean video (no CaseCapture line) has no free first one.
 */
export type ChargeResponseSource = 'trial' | 'plan' | 'bonus' | 'wallet' | 'free_page' | 'grandfathered' | 'free_team' | 'free_video';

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
  /** Patient page charges only: how many of the dentist's free first pages are still left after this one. */
  freePagesLeft?: number;
  /** Team case charges only: how many of the dentist's free first team cases are still left after this one. */
  freeTeamCasesLeft?: number;
  /** Case video charges only: how many of the dentist's free first case videos are still left after this one. */
  freeVideosLeft?: number;
}

/** The `fields` of a 402 `no_allowance` answer, as the app reads them: path -> code. */
export const NO_ALLOWANCE_FIELD = { reason: 'reason', canTopUp: 'canTopUp' } as const;
export type NoAllowanceReason = 'trial_exhausted' | 'limit_reached';
