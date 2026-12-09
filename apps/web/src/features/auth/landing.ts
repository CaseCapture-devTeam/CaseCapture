import { isStaff } from '@casecapture/shared';

/** The Owner Console: the only place a staff account lives. */
export const CONSOLE_HOME = '/admin';

/** `from` is only followed when it is a path inside the app (starts with one "/", never "//" or a web address). */
export function safeFrom(from: unknown): string | null {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : null;
}

/** True for the console itself (`/admin`) and every page under it (`/admin/users`, ...). Not for `/administrator`. */
export function isConsolePath(pathname: string): boolean {
  return pathname === CONSOLE_HOME || pathname.startsWith(`${CONSOLE_HOME}/`);
}

/** The path part of an in-app address, without `?query` or `#anchor`. */
const pathOf = (address: string) => address.split(/[?#]/, 1)[0] ?? '';

/**
 * A staff account has no dentist app: anywhere outside the console, it has to leave for the console. The check runs on every
 * page change, not just once, so there is no way to wander into Home, Cases or Settings.
 */
export function staffMustLeave(role: string | null | undefined, pathname: string): boolean {
  return !!role && isStaff(role) && !isConsolePath(pathname);
}

/**
 * Where to open right after signing in. A dentist goes back to where they were heading, else Home. A staff account always lands
 * in the Owner Console: on the console page they were heading to if it is one, otherwise on its front page.
 */
export function landingFor(role: string | null | undefined, from: unknown): string {
  const dest = safeFrom(from);
  if (role && isStaff(role)) return dest !== null && isConsolePath(pathOf(dest)) ? dest : CONSOLE_HOME;
  return dest ?? '/';
}
