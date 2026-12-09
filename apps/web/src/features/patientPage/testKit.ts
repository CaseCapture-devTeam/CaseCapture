import { hashOfContent, type BilingualContent, type PageContent } from './content';

/** Tests only. A single-language content shown as both copies of the page (the words are the same in both, the fixed words of the page differ by language). */
export const both = (c: PageContent): BilingualContent => ({ en: { ...c, lang: 'en' }, ar: { ...c, lang: 'ar' } });

/** Tests only. The fingerprint of a single-language content, as both copies. */
export const hashOne = (c: PageContent): string => hashOfContent({ en: c, ar: c });

/** Tests only. One language's copy of a rendered page: from its wrapper up to the other copy (or the end of the document). */
export function copyOf(html: string, lang: 'en' | 'ar'): string {
  const start = html.indexOf(`<div class="L L-${lang}"`);
  if (start < 0) throw new Error(`no ${lang} copy in the page`);
  const end = lang === 'en' ? html.indexOf('<div class="L L-ar"') : html.indexOf('</body>');
  return html.slice(start, end);
}

/** Tests only. The text a reader meets in a rendered page or copy: no style, no title, no markup. */
export const textOf = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<svg class="defs"[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]*>/g, ' ');
