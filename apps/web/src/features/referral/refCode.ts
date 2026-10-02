import { normalizeReferralCode } from '@casecapture/shared';

/**
 * The invite code a colleague followed (`/register?ref=CODE`). It is kept in sessionStorage so it survives the move
 * between the sign-up and login pages in the same tab, and is forgotten after the account is created.
 */

const KEY = 'cc.ref';

export function readStoredReferralCode(): string | null {
  try {
    return normalizeReferralCode(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Read `?ref=` from a URL query string; a good one is remembered. Returns the code in use (new or remembered), or null. */
export function captureReferralCode(search: string): string | null {
  const code = normalizeReferralCode(new URLSearchParams(search).get('ref'));
  if (code) {
    try {
      sessionStorage.setItem(KEY, code);
    } catch {
      /* storage blocked: the code still works for this page view */
    }
    return code;
  }
  return readStoredReferralCode();
}

export function clearStoredReferralCode(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
