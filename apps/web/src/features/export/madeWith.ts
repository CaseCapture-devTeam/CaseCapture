import type { LicenceClaims } from '@casecapture/shared';
import { planCodeOf } from '@/features/content/access';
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
  /** The sign-up address, e.g. https://casecapture.pages.dev/register?src=file */
  url: string;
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
 * The line for a file in the given language. The sign-up link points at the web app the file was made in (its own origin), so a test
 * site links to the test site and the real app links to the real one.
 */
export function madeWith(lang: 'en' | 'ar', origin: string = window.location.origin, src: MadeWithSource = 'file'): MadeWith {
  const L = deckLabels(lang);
  return { line: L.madeWith, cta: L.madeWithCta, url: madeWithUrl(origin, src) };
}

/**
 * Does this export carry the line? Always on the free trial; on a paid plan it follows the dentist's own switch
 * (Settings > Profile & branding). Without a signed-in licence the line is on as well.
 */
export function madeWithEnabled(licence: Pick<LicenceClaims, 'plan'> | null | undefined, showMadeWith: boolean): boolean {
  if (!licence || planCodeOf(licence) === 'trial') return true;
  return showMadeWith;
}
