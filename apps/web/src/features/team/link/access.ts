import { isApiError } from '@/features/auth/api';

/**
 * GETTING THE SIGN-IN INTO A FRAME. The link for another app opens only on a device signed in to the dentist's own account. Inside a frame of another site, a browser may keep our sign-in
 * cookie from the frame (some do, by default) or refuse it (most others), so the page walks a short ladder and always ends in a clear state, never a blank one:
 *
 *   1. try the silent sign-in (the cookie's `/auth/refresh`);
 *   2. it worked                                                  -> `ok`;
 *   3. nothing answered (offline)                                 -> `offline`;
 *   4. no sign-in found, and the page is not in a frame           -> `signin` ("sign in to CaseCapture on this device first");
 *   5. no sign-in found, in a frame, the browser has no storage-access question      -> `cannot` ("this app cannot show your CaseCapture inside it");
 *   6. in a frame, the browser already lets the frame use its cookies                 -> `signin` (the cookie jar is real and has no sign-in in it);
 *   7. in a frame, the browser can ask the person                  -> `storage`: one button, "Continue with my CaseCapture account", whose tap asks (the browser only allows the question after a tap);
 *      the answer is tried again: `ok`, `signin`, `offline`, or `cannot` when the person or the browser refused.
 *
 * Pure: everything the browser provides comes in through {@link AccessDeps}, so the ladder is tested with fakes.
 */
export interface AccessDeps {
  /** The silent sign-in; throws when there is none. */
  refresh: () => Promise<unknown>;
  /** The page is shown inside a frame. */
  framed: boolean;
  /** `document.hasStorageAccess` where the browser has it. */
  hasStorageAccess?: () => Promise<boolean>;
  /** `document.requestStorageAccess` where the browser has it. */
  requestStorageAccess?: () => Promise<unknown>;
}

export type AccessResult = 'ok' | 'signin' | 'storage' | 'cannot' | 'offline';

/** Did the call fail for want of a network (not because there is no sign-in)? */
const isOffline = (e: unknown): boolean => isApiError(e) && (e.status === 0 || e.code === 'offline' || e.status >= 500);

/** Steps 1 to 7. Never throws. */
export async function tryAccess(d: AccessDeps): Promise<AccessResult> {
  try {
    await d.refresh();
    return 'ok';
  } catch (e) {
    if (isOffline(e)) return 'offline';
  }
  if (!d.framed) return 'signin';
  if (!d.requestStorageAccess) return 'cannot';
  try {
    if (d.hasStorageAccess && (await d.hasStorageAccess())) return 'signin';
  } catch {
    /* the question itself failed: the person is asked below */
  }
  return 'storage';
}

/** What happens when the person taps the button of the `storage` state. Never throws. */
export async function askForStorage(d: AccessDeps): Promise<AccessResult> {
  if (!d.requestStorageAccess) return 'cannot';
  try {
    await d.requestStorageAccess();
  } catch {
    // refused (or the browser can never allow it here, as in many phone apps' own browsers)
    return 'cannot';
  }
  try {
    await d.refresh();
    return 'ok';
  } catch (e) {
    return isOffline(e) ? 'offline' : 'signin';
  }
}

/** The real browser's side of {@link AccessDeps}. */
export function browserAccessDeps(refresh: () => Promise<unknown>, framed: boolean): AccessDeps {
  const doc = typeof document === 'undefined' ? undefined : (document as Document & { hasStorageAccess?: () => Promise<boolean>; requestStorageAccess?: () => Promise<undefined> });
  return {
    refresh,
    framed,
    ...(doc && typeof doc.hasStorageAccess === 'function' ? { hasStorageAccess: () => doc.hasStorageAccess!() } : {}),
    ...(doc && typeof doc.requestStorageAccess === 'function' ? { requestStorageAccess: () => doc.requestStorageAccess!() } : {}),
  };
}
