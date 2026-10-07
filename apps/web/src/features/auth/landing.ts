import { isStaff } from '@casecapture/shared';

/** The Owner Console: where the owner's team starts their day. */
export const CONSOLE_HOME = '/admin';

/** `from` is only followed when it is a path inside the app (starts with one "/", never "//" or a web address). */
export function safeFrom(from: unknown): string | null {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : null;
}

/**
 * Where to open right after signing in. A dentist goes back to where they were heading, else Home. A staff account with nowhere
 * in particular to go (no `from`, or just Home) opens the Owner Console instead; if they were heading somewhere, they still get there.
 */
export function landingFor(role: string | null | undefined, from: unknown): string {
  const dest = safeFrom(from);
  if (role && isStaff(role) && (dest === null || dest === '/')) return CONSOLE_HOME;
  return dest ?? '/';
}

/**
 * "Opening the installed app or the site while already signed in" lands staff in the console too, but only ONCE per page load:
 * after that, Home ("Back to app", the rail's Home) must keep working. This flag remembers that the first landing is done.
 * It lives in memory only (a page reload starts again, as intended) and is cleared when the person signs out or another account signs in.
 */
let landed = false;

/** True when this signed-in account, arriving at exactly "/" for the first time in this page load, should be sent to the console. */
export function shouldLandInConsole(role: string | null | undefined, pathname: string): boolean {
  return !landed && pathname === '/' && !!role && isStaff(role);
}

/** The first landing is done (whatever page it was); "/" is Home from now on. */
export function markLanded(): void {
  landed = true;
}

/** Forget it, so the next sign-in lands fresh. Called from the sign-out reset. */
export function resetLanding(): void {
  landed = false;
}
