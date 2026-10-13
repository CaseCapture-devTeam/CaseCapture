import type { LicenceClaims } from '@casecapture/shared';
import { planCodeOf } from '@/features/content/access';
import { publicOrigin } from '@/app/publicAddress';
import { deckLabels } from './labels';

/**
 * The small "Made with CaseCapture · Create your free account" line printed at the end of every exported file
 * (PowerPoint, PDF, web page, story pictures). It carries a sign-up link, so a colleague who receives the file can open an account.
 */
export interface MadeWith {
  /** "Made with CaseCapture", in the case's language. */
  line: string;
  /** "Create your free account", in the case's language. */
  cta: string;
  /** The sign-up address, e.g. https://casecapture.pro/register?src=file */
  url: string;
  /**
   * "Scan to try it": when it is there, the file also carries a QR code of `url` (on the closing slide of the deck, in the closing block of the web page), with these
   * words under it. Only files a dentist exports have it (`src=file`): a shared page is read on the very screen a code would have to be scanned from.
   */
  scan: string | null;
}

/** Where the line came from, so we can tell later where a sign-up started: a file the dentist exported, or a shared link. */
export type MadeWithSource = 'file' | 'share';

/** The sign-up address for the line: the app's own origin + /register + where the visitor came from. */
export function madeWithUrl(origin: string, src: MadeWithSource): string {
  return `${origin.replace(/\/+$/, '')}/register?src=${src}`;
}

/** The address without "https://", short enough to print on a slide (it cannot be clicked on paper, so it has to be readable). */
export function madeWithHost(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
}

/**
 * The line for a file in the given language. The sign-up link always points at the main address (casecapture.pro), whichever address the dentist made the file on, so a file
 * made on a test address does not send the receiver to a test site.
 */
export function madeWith(lang: 'en' | 'ar', origin: string = publicOrigin(), src: MadeWithSource = 'file'): MadeWith {
  const L = deckLabels(lang);
  return { line: L.madeWith, cta: L.madeWithCta, url: madeWithUrl(origin, src), scan: src === 'file' ? L.scanToTry : null };
}

/**
 * Does this export carry the line? Always on the free trial; on a paid plan it follows the dentist's own switch
 * (Settings > Profile & branding). Without a signed-in licence the line is on as well.
 */
export function madeWithEnabled(licence: Pick<LicenceClaims, 'plan'> | null | undefined, showMadeWith: boolean): boolean {
  if (!licence || planCodeOf(licence) === 'trial') return true;
  return showMadeWith;
}
