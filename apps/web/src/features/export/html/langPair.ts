/**
 * A PAGE IN TWO LANGUAGES (the shared case link, `/s/<id>#key`, and the readable Pro / password links that open the same page).
 *
 * The case page is built twice on the dentist's device, once per language, by the very same builder (so each language is a complete, ordinary page: nothing is translated by a script, nothing
 * of the layout is guessed). The two are sent as ONE locked file without sending the pictures twice:
 *
 *   - the FIRST copy (English, the language every link opens in) is the file as it always was, with one inert block before its end holding the second copy;
 *   - in the second copy every long `data:` address (a photo, the clinic's logo, a font) that the first copy has is a placeholder (`@@URI:<n>@@`, n = its place among the first copy's), and every
 *     `<style>` / `<script>` that is the same text as one of the first copy's is a marker (`<!--cc-same:<i>-->`, i = its place among the first copy's blocks). Only the words and the layout that
 *     really differ are in the block.
 *
 * The viewer's browser shows the first copy, or puts the second copy back together (`pageInLanguage`) when the visitor switches. A file made before this existed has no block: it shows in the
 * language it was built in, and the switch is hidden (`pageLanguages` says null).
 *
 * Pure text work: nothing here touches the network, the DOM or the keys.
 */

export type PageLang = 'en' | 'ar';

const TYPE = 'application/x-cc-lang';
const OPEN_TAG = `<script type="${TYPE}"`;
const TAG_RE = new RegExp(`<script type="${TYPE.replace('/', '\/')}"[^>]*>`);
const BLOCK_RE = /<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
/** A long inline file (a photo, a logo, a font). Short ones (an icon) are cheaper to leave where they are. */
const URI_RE = /data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{40,}/g;
const MARK_RE = /<!--cc-same:(\d+)-->/g;
const SLOT_RE = /@@URI:(\d+)@@/g;
/** How `<` is written inside the block, so the block can never end its script or start a comment early. Reversed when the block is opened. */
const LT = ''; // a private-use character no page text holds (a page that does is not paired)

/** The `<style>` and `<script>` blocks of a page, in order (the block that holds the second language is not one of them). */
function blocksOf(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(BLOCK_RE)) if (!m[0].startsWith(OPEN_TAG)) out.push(m[0]);
  return out;
}

/** The distinct long inline files of a page, in the order they first appear. */
function filesOf(html: string): string[] {
  const seen = new Set<string>();
  for (const m of html.matchAll(URI_RE)) seen.add(m[0]);
  return [...seen];
}

/** Where the block starts and ends in a page, or null. */
function blockSpan(html: string): { start: number; open: number; end: number; tag: string } | null {
  const start = html.lastIndexOf(OPEN_TAG);
  if (start < 0) return null;
  const tag = TAG_RE.exec(html.slice(start, start + 200));
  if (!tag) return null;
  const open = start + tag[0].length;
  const end = html.indexOf('</script>', open);
  return end < 0 ? null : { start, open, end, tag: tag[0] };
}

/** Which two languages a page holds (the first is the one it opens in), or null when it holds only one (a file made before pages came in two languages, or one that could not be paired). */
export function pageLanguages(html: string): { primary: PageLang; other: PageLang } | null {
  const span = blockSpan(html);
  if (!span) return null;
  const p = /data-primary="(en|ar)"/.exec(span.tag)?.[1] as PageLang | undefined;
  const o = /data-other="(en|ar)"/.exec(span.tag)?.[1] as PageLang | undefined;
  return p && o && p !== o ? { primary: p, other: o } : null;
}

/** The page without the block that holds its second language (what a frame shows in the first language). */
export function withoutSecondLanguage(html: string): string {
  const span = blockSpan(html);
  return span ? html.slice(0, span.start) + html.slice(span.end + '</script>'.length) : html;
}

/**
 * Make ONE file of the two copies. Returns the first copy alone (still a perfectly good single-language page) when the copies cannot be paired safely: text in the second that would be mistaken
 * for one of the placeholders, or one that already holds a block of this kind.
 */
export function packPair(first: string, second: string, langs: { primary: PageLang; other: PageLang }): string {
  if (second.includes('@@URI:') || second.includes('<!--cc-same:') || second.includes(OPEN_TAG) || first.includes(OPEN_TAG)) return first;
  const same = new Map<string, number>();
  blocksOf(first).forEach((b, i) => {
    if (!same.has(b)) same.set(b, i);
  });
  let text = second.replace(BLOCK_RE, (b) => (same.has(b) ? `<!--cc-same:${same.get(b)}-->` : b));
  const slot = new Map(filesOf(first).map((f, i) => [f, i] as const));
  text = text.replace(URI_RE, (f) => (slot.has(f) ? `@@URI:${slot.get(f)}@@` : f));
  if (text.includes(LT)) return first;
  const packed = text.replace(/<(?=\/script|!--|script)/gi, LT);
  const block = `${OPEN_TAG} data-primary="${langs.primary}" data-other="${langs.other}">${packed}</script>`;
  const at = first.toLowerCase().lastIndexOf('</body');
  return at < 0 ? first + block : first.slice(0, at) + block + first.slice(at);
}

/**
 * The page in the language asked for, a complete ordinary page ready for a frame. The first language is the file itself (without the block); the second is put back together from the block and
 * the first copy's files and blocks. A page that holds only one language is returned as it is, whatever was asked.
 */
export function pageInLanguage(html: string, lang: PageLang): string {
  const langs = pageLanguages(html);
  if (!langs) return html;
  const main = withoutSecondLanguage(html);
  if (lang === langs.primary) return main;
  const span = blockSpan(html)!;
  const alt = html.slice(span.open, span.end).split(LT).join('<');
  const blocks = blocksOf(main);
  const files = filesOf(main);
  return alt.replace(SLOT_RE, (_m, n: string) => files[Number(n)] ?? '').replace(MARK_RE, (_m, i: string) => blocks[Number(i)] ?? '');
}
