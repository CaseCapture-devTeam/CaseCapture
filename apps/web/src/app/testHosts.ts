/**
 * The ONE place that knows which addresses are test addresses. The app is made to live at a single address (casecapture.pro). The hosting
 * provider also gives the same site a free working address and one address per publish. Those are test addresses: nobody may ever be sent
 * there (a notification, a link, an e-mail, a file, a QR code), and a device that finds itself on one moves to the main address
 * (see `oneAddress.ts`, `moveToMain.ts`). This file has no imports and no side effects, so anything may import it.
 *
 * FOR THE BROWSER TESTS ONLY (e2e/one-address.spec.ts): a build made with `VITE_E2E_OLD_HOST` / `VITE_MOVE_TARGET` set stands a second local
 * address in for the old one (127.0.0.1) and a local address for the main one. A real build never sets them, so both are compiled away; the
 * unit test `testHosts.test.ts` proves that nothing is a test address without them.
 */

const env = import.meta.env as Record<string, string | undefined>;
const clean = (v: string | undefined): string => (typeof v === 'string' ? v.trim().replace(/\/+$/, '') : '');

/** The only address people are ever sent to. */
export const MAIN_ORIGIN: string = clean(env.VITE_MOVE_TARGET) || 'https://casecapture.pro';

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
  if (SUFFIXES.some((s) => host.endsWith(s))) return true;
  return E2E_OLD_HOST !== '' && host === E2E_OLD_HOST && !e2eStay();
}

/** The link pages (shared case, patient page, invitation, e-mail page, public portfolio): their key lives after the `#`, nothing is stored on the device for them. */
export const LINK_PAGE_RE = /^\/(s|p|j|e|dr)(\/|$)/;
