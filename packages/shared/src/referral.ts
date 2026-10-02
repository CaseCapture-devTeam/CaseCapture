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

/** Response of GET /v1/referral. */
export interface ReferralDto {
  enabled: boolean;
  /** The dentist's code; null when invites are switched off or the account cannot invite. */
  code: string | null;
  /** Sign-up link with the code, e.g. https://app/register?ref=ABC1234 (null together with `code`). */
  link: string | null;
  /** Free cases each side gets when the invited dentist exports their first case. */
  inviterCredits: number;
  inviteeCredits: number;
  /** Most rewarded invites per inviter per calendar month (UTC); 0 = no limit. */
  monthlyCap: number;
  /** Invites that already paid this dentist a reward in the current calendar month (UTC), so the card can say when the cap is reached. */
  rewardedThisMonth: number;
  /** People who signed up with the code. */
  invited: number;
  /** Of those, how many exported their first case (counted whether or not the inviter's reward was held back by the cap). */
  joined: number;
}

/** Owner-console view of one dentist's invites (inside the user detail). */
export interface AdminReferralInfo {
  invitedBy: { id: string; name: string } | null;
  invited: number;
  joined: number;
  code: string | null;
}

/** `GET /v1/admin/referrals/summary`-style number for the Overview KPI: rewards given in a period. */
export interface AdminReferralKpi {
  /** Rewarded invites this calendar month (UTC). */
  rewardedThisMonth: number;
  /** New sign-ups with a valid invite code this month (UTC). */
  signedUpThisMonth: number;
}
