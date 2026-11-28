/**
 * "Invite a colleague": the invite code, the dentist's view of it, and the console's view.
 * Codes are 7 characters from an alphabet without look-alikes (no 0/O, 1/I/L, 5/S, 2/Z, 8/B, U/V).
 */

export const REFERRAL_CODE_ALPHABET = 'ACDEFGHJKMNPQRTWXY34679';
export const REFERRAL_CODE_LENGTH = 7;

/** Upper-case, spaces and dashes removed; `null` when it cannot be a code at all (so callers can ignore it). */
export function normalizeReferralCode(input: string | null | undefined): string | null {
  const code = (input ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== REFERRAL_CODE_LENGTH) return null;
  for (const ch of code) if (!REFERRAL_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** A random code. `random` returns a number in [0, 1) for each call (inject a fake in tests). */
export function makeReferralCode(random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32): string {
  let out = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) out += REFERRAL_CODE_ALPHABET[Math.floor(random() * REFERRAL_CODE_ALPHABET.length)];
  return out;
}

import type { ReferralTrigger } from './settings.js';

/** Response of GET /v1/referral. */
export interface ReferralDto {
  enabled: boolean;
  /** The dentist's code; null when invites are switched off or the account cannot invite. */
  code: string | null;
  /** Sign-up link with the code, e.g. https://app/register?ref=ABC1234 (null together with `code`). */
  link: string | null;
  /** When the reward is paid: the invited dentist registers, exports their first case, or makes their first approved payment. */
  trigger: ReferralTrigger;
  /** Free cases each side gets when `trigger` happens to the invited dentist. */
  inviterCredits: number;
  inviteeCredits: number;
  /** Free cases the dentist gets for each colleague who joins from a case they shared (same trigger and same monthly cap as invites); 0 = off. Missing from older servers. */
  shareCredits?: number;
  /** Most rewarded colleagues (invites and shares together) per dentist per calendar month (UTC); 0 = no limit. */
  monthlyCap: number;
  /** Invites and shares that already paid this dentist a reward in the current calendar month (UTC), so the card can say when the cap is reached. */
  rewardedThisMonth: number;
  /** People who signed up with the code. */
  invited: number;
  /** Of those, how many reached the trigger and were rewarded (counted whether or not the inviter's reward was held back). */
  joined: number;
}

/** Owner-console view of one dentist's invites (inside the user detail). */
export interface AdminReferralInfo {
  invitedBy: { id: string; name: string } | null;
  invited: number;
  joined: number;
  code: string | null;
  /** The owner stopped this dentist from inviting (no new links, no inviter rewards). */
  blocked: boolean;
}

/** `GET /v1/admin/referrals/summary`-style number for the Overview KPI: rewards given in a period. */
export interface AdminReferralKpi {
  /** Rewarded invites this calendar month (UTC). */
  rewardedThisMonth: number;
  /** New sign-ups with a valid invite code this month (UTC). */
  signedUpThisMonth: number;
}

/**
 * Where one invited dentist stands in the owner's invites log.
 *  - waiting:  signed up, the reward has not been triggered yet
 *  - rewarded: both sides got their credits
 *  - capped:   rewarded, but the inviter was over the monthly limit (only the invited dentist got credits)
 *  - stopped:  the inviter is stopped from inviting (the invited dentist still gets theirs once the trigger happens)
 */
export const REFERRAL_STATUSES = ['waiting', 'rewarded', 'capped', 'stopped'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/** One row of GET /v1/admin/referrals: an invited dentist and what came of the invite. Names only, no patient data. */
export interface AdminReferralRow {
  /** The invited dentist. */
  inviteeId: string;
  inviteeName: string;
  inviterId: string;
  inviterName: string;
  /** When the invited dentist registered (ISO). */
  registeredAt: string;
  status: ReferralStatus;
  /** Piasters credited to each side (0 while waiting, and 0 for the inviter when capped or stopped). */
  inviterAmount: number;
  inviteeAmount: number;
  /** When the reward was given (ISO); null while waiting. */
  rewardedAt: string | null;
}

export interface AdminReferralsResponse {
  items: AdminReferralRow[];
  total: number;
  nextCursor: string | null;
  /** The price per case today, to show piasters as credits. */
  pricePerCase: number;
}
