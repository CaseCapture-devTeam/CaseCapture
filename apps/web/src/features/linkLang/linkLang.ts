import i18n, { applyDir, type Lang } from '@/i18n';

/**
 * THE LANGUAGE OF A LINK PAGE (the shared case `/s/<id>`, its readable Pro address `/dr/<name>/<link>`, and the link for another app `/e/<id>`). These pages are opened by people who are not
 * (or not only) the dentist, often on a phone that has never seen CaseCapture, so they open in ENGLISH, whatever language the app or the browser is in, and the viewer can switch to Arabic.
 * EXCEPT the shared case (`/s/<id>`, `/dr/<name>/<link>`): it is read by dentists, so it is English only, has no switch and ignores `?lang=` and the saved choice (`LinkLangGate forced="en"`).
 *
 * Which language wins, in this order: the address (`?lang=ar`, `?lang=en`: another company's system can set it), then what this browser's visitor chose last time (`cc.linkLang`), then English.
 * The choice is remembered per browser under its own key: it never touches `cc.lang`, the dentist's own app language. While a link page is open the app's words (the top bar, the messages) and the
 * direction of the whole page follow it; when the page is left they go back to the app's own language.
 */

export type LinkLang = 'en' | 'ar';

/** Where this browser remembers the last language chosen on a link page. */
export const LINK_LANG_KEY = 'cc.linkLang';

const isLang = (v: unknown): v is LinkLang => v === 'en' || v === 'ar';

/** The language the address asks for (`?lang=`), if any. */
export function langFromSearch(search: string): LinkLang | null {
  try {
    const v = new URLSearchParams(search).get('lang');
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

/** What this browser's visitor chose last time on a link page, or null. Never throws. */
export function savedLinkLang(): LinkLang | null {
  try {
    const v = localStorage.getItem(LINK_LANG_KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

/** Remember the choice (best effort: a blocked storage only means the page opens in English next time). */
export function rememberLinkLang(lang: LinkLang): void {
  try {
    localStorage.setItem(LINK_LANG_KEY, lang);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

/** The language a link page opens in: the address, else the last choice, else English. */
export function wantedLinkLang(search: string): LinkLang {
  return langFromSearch(search) ?? savedLinkLang() ?? 'en';
}

/** The language the app itself opens in on this device (the dentist's own choice, else the browser's). */
export function appLang(): LinkLang {
  try {
    const saved = localStorage.getItem('cc.lang');
    if (isLang(saved)) return saved;
  } catch {
    /* storage blocked */
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

/** Put the app's words and the page's direction in this language. Only for this page: nothing is saved and nothing goes to an account. */
export async function applyLinkLang(lang: LinkLang): Promise<void> {
  if (i18n.language !== lang) await i18n.changeLanguage(lang);
  applyDir(lang as Lang);
}

/** Back to the app's own language (a link page was left). */
export function restoreAppLang(): void {
  const lang = appLang();
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
  applyDir(lang as Lang);
}
