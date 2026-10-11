/**
 * The one address every link that LEAVES the app carries. The same app answers at the main address (casecapture.pro) and also at the
 * test addresses (`*.pages.dev`, `*.workers.dev`) and at `www.`. A file exported, a share link, a patient page or an invite written
 * while the dentist happened to be on a test address would point the receiver at that test address. So all such links use the main
 * address, whichever address the dentist is on. Exported files, share links, patient pages and invites use this.
 * The Google Drive sign-in is NOT one of them: it must stay on the address the browser is really on (Google checks it), so it never uses this file.
 */

/** The main address, without a trailing slash. A build can set `VITE_MAIN_ADDRESS` to point somewhere else. */
export const MAIN_ADDRESS: string = (() => {
  const raw = import.meta.env.VITE_MAIN_ADDRESS as string | undefined;
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  return cleaned || 'https://casecapture.pro';
})();

const hostOf = (address: string): string => {
  try {
    return new URL(address).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/**
 * The address to write into a link for other people, given where the app is open. A test address (pages.dev, workers.dev) or `www.` of
 * the main address gives the main address; localhost, an IP, the main address itself and any other host stay exactly as they are.
 */
export function publicOriginOf(loc: Pick<Location, 'origin' | 'hostname'>, main: string = MAIN_ADDRESS): string {
  if (!main) return loc.origin;
  const host = loc.hostname.toLowerCase();
  if (host.endsWith('.pages.dev') || host.endsWith('.workers.dev')) return main;
  const mainHost = hostOf(main);
  if (mainHost && host === `www.${mainHost}`) return main;
  return loc.origin;
}

/** The address for a link written for other people, from where the app is open now. Empty when there is no browser (tests of pure code). */
export function publicOrigin(): string {
  return typeof location === 'undefined' ? '' : publicOriginOf(location);
}
