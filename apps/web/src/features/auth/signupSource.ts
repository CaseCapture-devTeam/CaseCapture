/**
 * Where a new dentist first met CaseCapture: `/register?src=share` (the line at the end of a shared case page) or `/register?src=file`
 * (the line at the end of an exported file). It is kept in sessionStorage, like the invite code, so it survives the move between the sign-up and login
 * pages in the same tab, and is forgotten after the account is created. (or `src=invite_step`, the WhatsApp line a dentist sends to a colleague named as a stage specialist, or `src=team`, a colleague invited to a shared team case). Anything other than these words is ignored.
 */

export type SignupSource = 'share' | 'file' | 'invite_step' | 'team' | 'portfolio';

const KEY = 'cc.src';

const asSource = (v: string | null | undefined): SignupSource | null => (v === 'share' || v === 'file' || v === 'invite_step' || v === 'team' || v === 'portfolio' ? v : null);

export function readStoredSignupSource(): SignupSource | null {
  try {
    return asSource(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Read `?src=` from a URL query string; a good one is remembered. Returns the source in use (new or remembered), or null. */
export function captureSignupSource(search: string): SignupSource | null {
  const src = asSource(new URLSearchParams(search).get('src'));
  if (src) {
    try {
      sessionStorage.setItem(KEY, src);
    } catch {
      /* storage blocked: the source still counts for this page view */
    }
    return src;
  }
  return readStoredSignupSource();
}

export function clearStoredSignupSource(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
