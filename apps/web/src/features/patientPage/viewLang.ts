/**
 * Which language a patient's page opens in, and how the address says it. Pure functions: no network, no Web Crypto.
 *
 * The link is `/p/<id>#<key>` and, since the dentist's app language travels with it, `/p/<id>#<key>&l=en` (or `&l=ar`). Everything after the `#`
 * stays on the patient's phone: a browser never sends it to a server, so the language (like the key) is invisible to ours.
 */

export type PageLang = 'en' | 'ar';

export const isPageLang = (v: unknown): v is PageLang => v === 'en' || v === 'ar';

/** The part after the `#`, split into the key and the language the dentist sent it in (null when the link says none, or says something we do not know). */
export function parseViewHash(hash: string): { key: string; lang: PageLang | null } {
  const [key = '', ...rest] = hash.replace(/^#/, '').split('&');
  let lang: PageLang | null = null;
  for (const part of rest) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at) === 'l') {
      const v = part.slice(at + 1).toLowerCase();
      if (isPageLang(v)) lang = v;
    }
  }
  return { key, lang };
}

/** The language of the patient's phone as the page knows it: Arabic when the phone is set to Arabic (any country), else English. */
export function phoneLanguage(languages: readonly string[] | string | null | undefined = typeof navigator !== 'undefined' ? navigator.language : undefined): PageLang {
  const first = (typeof languages === 'string' ? languages : languages?.[0]) ?? '';
  return first.toLowerCase().split(/[-_]/)[0] === 'ar' ? 'ar' : 'en';
}

/** The language the page opens in: the one it was sent in; a link that says none (an older link, or one passed on) opens as the phone speaks. */
export function pickLanguage(sent: PageLang | null, phone: PageLang): PageLang {
  return sent ?? phone;
}

const RADIO = /<input\b[^>]*\bid="lg-(en|ar)"[^>]*>/g;

/**
 * The page holds both languages and a pair of hidden radio buttons decides which one shows (English is checked when the dentist's device builds it). To open
 * it in another language, the `checked` mark is moved to that language's radio. Nothing else changes; a page without the radios is returned as it is.
 */
export function withLanguage(html: string, lang: PageLang): string {
  return html.replace(RADIO, (tag, id: string) => {
    const bare = tag.replace(/\s+checked(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?(?=[\s>/])/g, '');
    return id === lang ? bare.replace(/\s*\/?>$/, (end) => ` checked${end.trimStart()}`) : bare;
  });
}
