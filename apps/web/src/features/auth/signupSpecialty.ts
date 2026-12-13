/**
 * The specialty a visitor picked under the home page film (`/register?src=home&sp=ortho`). It is kept in sessionStorage for this tab, like the sign-up source, and
 * only used to start the account's first sample case in that specialty (see `startingSpecialty`). Anything that is not the id of a built-in specialty is ignored.
 */
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';

const KEY = 'cc.sp';

const asSpecialty = (v: string | null | undefined): string | null => (typeof v === 'string' && Object.hasOwn(BUILT_IN_SPECIALTIES, v) ? v : null);

export function readStoredSignupSpecialty(): string | null {
  try {
    return asSpecialty(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** Read `?sp=` from a URL query string; a good one is remembered. Returns the specialty in use (new or remembered), or null. */
export function captureSignupSpecialty(search: string): string | null {
  const sp = asSpecialty(new URLSearchParams(search).get('sp'));
  if (sp) {
    try {
      sessionStorage.setItem(KEY, sp);
    } catch {
      /* storage blocked: the choice still counts for this page view */
    }
    return sp;
  }
  return readStoredSignupSpecialty();
}
