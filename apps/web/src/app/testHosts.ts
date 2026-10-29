/**
 * The ONE place that knows which addresses are test addresses. The app is made to live at a single address (casecapture.pro). The hosting
 * provider also gives the same site a free working address and one address per publish. Those are test addresses: nobody may ever be sent
 * there (a notification, a link, an e-mail, a file, a QR code), and a device that finds itself on one moves to the main address
 * (see `oneAddress.ts`, `moveToMain.ts`). This file has no imports and no side effects, so anything may import it.
 *
 * `VITE_MOVE_TARGET` overrides the main address at build time. `VITE_E2E_OLD_HOST` was used by the removed one-address browser test and is
 * kept for a possible manual regression run; a real build never sets it, so it is compiled away. The unit test `testHosts.test.ts` proves
 * that nothing is a test address without these flags.
 */

const env = import.meta.env as Record<string, string | undefined>;
const clean = (v: string | undefined): string => (typeof v === 'string' ? v.trim().replace(/\/+$/, '') : '');

/** The only address people are ever sent to. */
export const MAIN_ORIGIN: string = clean(env.VITE_MOVE_TARGET) || 'https://casecapture.pro';

/** The host inside MAIN_ORIGIN ("staging.casecapture.pages.dev"): one address that counts as main, not as a test address. */
const MAIN_HOST: string = (() => {
  try {
    return new URL(MAIN_ORIGIN).hostname.toLowerCase();
  } catch {
    return '';
  }
})();

const SUFFIXES = ['.pages.dev', '.workers.dev'] as const;
const E2E_OLD_HOST = clean(env.VITE_E2E_OLD_HOST).toLowerCase();

/** (Browser tests only.) The test page switches the move off for a while, to put work on the "old address" the way a dentist would. */
function e2eStay(): boolean {
  try {
    return localStorage.getItem('cc.e2eStay') === '1';
  } catch {
    return false;
  }
}

/** Is this host one of the hosting provider's test addresses? (`localhost`, an IP, the main address and its `www.` are not.) */
export function isTestHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === MAIN_HOST && MAIN_HOST !== '') return false;
  if (SUFFIXES.some((s) => host.endsWith(s))) return true;
  return E2E_OLD_HOST !== '' && host === E2E_OLD_HOST && !e2eStay();
}

/** The link pages (shared case, patient page, invitation, e-mail page, public portfolio): their key lives after the `#`, nothing is stored on the device for them. */
export const LINK_PAGE_RE = /^\/(s|p|j|e|dr)(\/|$)/;
