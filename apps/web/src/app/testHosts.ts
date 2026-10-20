/**
 * The ONE place that knows which addresses are test addresses. The app is made to live at a single address (casecapture.pro). The hosting
 * provider also gives the same site a free working address and one address per publish. Those are test addresses: nobody may ever be sent
 * there (a notification, a link, an e-mail, a file, a QR code), and a device that finds itself on one moves to the main address
 * (see `oneAddress.ts`, `moveToMain.ts`). This file has no imports and no side effects, so anything may import it.
 */

/** The only address people are ever sent to. */
export const MAIN_ORIGIN = 'https://casecapture.pro';

const SUFFIXES = ['.pages.dev', '.workers.dev'] as const;

/** Is this host one of the hosting provider's test addresses? (`localhost`, an IP, the main address and its `www.` are not.) */
export function isTestHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return SUFFIXES.some((s) => host.endsWith(s));
}

/** The link pages (shared case, patient page, invitation, e-mail page, public portfolio): their key lives after the `#`, nothing is stored on the device for them. */
export const LINK_PAGE_RE = /^\/(s|p|j|e|dr)(\/|$)/;
