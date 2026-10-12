/**
 * Type-ahead over the options of one side (roots and kinds). Matches the label, the short name and the whole path in BOTH languages whatever
 * the app speaks, ignores case, and reads Arabic lightly (the forms of alef, ta marbuta, the diacritics). A small table of everyday words
 * ("filling", "cap", "root canal", "bridge") leads to the option a dentist means. Pure; no React.
 */
import { flattenTree, plainOptionLabels, type OptionL10n, type ToothOption, type ToothOptionLabels, type ToothOptionSide } from '@casecapture/shared';

/** Lower case, no Arabic diacritics or tatweel, one form of alef / ta marbuta / alef maksura, punctuation as spaces, single spaces. */
export function normalizeQuery(s: string): string {
  return s
    .toLocaleLowerCase('en')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[·/(),.:;\-–—_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Everyday words per ROOT id (both sides; an id that is not a root of a tree simply never matches). The words also find the kinds under the root.
 * "bridge" finds both parts of a bridge.
 */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  rct: ['rct', 'root canal', 'endo', 'endodontic', 'عصب'],
  retreatment: ['root canal', 'endo', 'redo'],
  restoration: ['filling', 'fill', 'حشو'],
  crown: ['cap', 'caps', 'طربوش'],
  veneer: ['laminate', 'لامينيت'],
  scaling: ['cleaning', 'clean', 'تنظيف'],
  extraction: ['ext', 'pull', 'remove', 'removal'],
  abutment: ['bridge', 'جسر'],
  pontic: ['bridge', 'جسر'],
  bridgeAbutment: ['bridge', 'جسر'],
  bridgePontic: ['bridge', 'جسر'],
  implant: ['fixture', 'زرع'],
  missing: ['absent', 'lost', 'gap'],
  denture: ['partial', 'plate', 'طقم'],
  whitening: ['bleaching', 'bleach'],
  mobile: ['loose', 'mobility'],
  perioSurgery: ['gum surgery', 'flap'],
  sealant: ['fissure sealant'],
};

export interface SearchEntry {
  id: string;
  /** 1 for a root, 2 for a kind, 3 for a kind of a kind. */
  depth: number;
  /** The order the tree walk reaches it. */
  order: number;
  /** The whole path in both languages ("Crown · zirconia" / "تاج · زركون"). */
  path: OptionL10n;
  /** How a dentist says it on its own ("Stains" for "Discoloured · surface stain"); the path where the option has no plainer name or the index was built without plain names. */
  plain: OptionL10n;
  /** The side (findings or plan) the option is on, when the index was built with one: a search can prefer the chart's own kind. */
  side?: ToothOptionSide;
  /** Its own names, normalised (plain, short and full name, both languages): what a query is ranked against first. */
  own: string[];
  /** The names of its main option, normalised: a match there ranks after a match on its own name. */
  rootNames: string[];
  /** What a query is matched against (normalised): labels, short names, paths, everyday words. */
  texts: string[];
}

/**
 * The entries of every option that may be offered. `shown` says whether a node is offered (a retired option is not, unless the tooth holds it);
 * a node that is not offered takes its kinds with it.
 */
export function buildSearchIndex(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, shown: (n: ToothOption) => boolean, opts: { plain?: boolean; side?: ToothOptionSide } = {}): SearchEntry[] {
  const hidden = new Set<string>();
  const paths = new Map<string, OptionL10n>();
  const out: SearchEntry[] = [];
  const byId = new Map<string, ToothOption>();
  flattenTree(nodes).forEach((f) => byId.set(f.id, f.node));
  const names = (n: ToothOption | undefined, plain?: OptionL10n): string[] => {
    const set = new Set<string>();
    for (const l of [plain, n?.plain, n?.short, n?.label]) if (l) for (const t of [l.en, l.ar]) if (t) set.add(normalizeQuery(t));
    return [...set].filter(Boolean);
  };
  flattenTree(nodes).forEach((f, order) => {
    if (hidden.has(f.parentId ?? '') || !shown(f.node)) {
      hidden.add(f.id);
      return;
    }
    // the path from the short names, built from the parent's (a walk of the tree, not one walk per option)
    const own = f.node.short ?? f.node.label;
    const up = f.parentId ? paths.get(f.parentId) : undefined;
    const path: OptionL10n = up ? { en: `${up.en} · ${own.en || own.ar}`, ar: `${up.ar} · ${own.ar || own.en}` } : { en: own.en || own.ar, ar: own.ar || own.en };
    paths.set(f.id, path);
    const plain = opts.plain ? plainOptionLabels(nodes, labels, f.id) : path;
    const texts = new Set<string>();
    for (const l of [f.node.label, f.node.short, f.node.plain, path, plain]) if (l) for (const t of [l.en, l.ar]) if (t) texts.add(normalizeQuery(t));
    for (const w of SYNONYMS[f.rootId] ?? []) texts.add(normalizeQuery(w));
    out.push({
      id: f.id,
      depth: f.depth,
      order,
      path,
      plain,
      ...(opts.side ? { side: opts.side } : {}),
      // its own names: not the path (that carries the main option's word, which is ranked after, as `rootNames`)
      own: names(f.node, opts.plain ? { en: plain.en !== path.en ? plain.en : '', ar: plain.ar !== path.ar ? plain.ar : '' } : undefined),
      rootNames: f.depth > 1 ? names(byId.get(f.rootId)) : [],
      texts: [...texts].filter(Boolean),
    });
  });
  return out;
}

const words = (s: string): string[] => s.split(' ');

/** How well one query word fits one text: 0 = the same, 1 = starts with it, 2 = a word starts with it, 3 = contains it, Infinity = no. */
function fit(text: string, q: string): number {
  if (text === q) return 0;
  if (text.startsWith(q)) return 1;
  if (words(text).some((w) => w.startsWith(q))) return 2;
  return text.includes(q) ? 3 : Infinity;
}

/**
 * Where a one-word query lands, best first. 0: the word IS a word of the option's own name ("stain" in "Stains", "Tetracycline stain"), or the whole of one of its texts (an everyday word such as "cap").
 * 1: a word of its own name starts with it ("stain" in "Stainless steel"). 2: a word of its main option's name does (every kind of "Root canal" for "root"). 3: anything else that matched.
 * The second number is how much longer the matched word is than the query (so "calc" finds Calculus before Calcified canal).
 */
function tierOf(entry: SearchEntry, q: string): [tier: number, extra: number] {
  const stem = (w: string) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
  let tier = 3;
  let extra = Infinity;
  const note = (t: number, w: string) => {
    if (t < tier || (t === tier && w.length - q.length < extra)) {
      tier = t;
      extra = Math.max(0, w.length - q.length);
    }
  };
  if (entry.texts.some((t) => t === q)) note(0, q);
  for (const name of entry.own) {
    for (const w of words(name)) {
      if (w === q || stem(w) === stem(q)) note(0, w);
      else if (w.startsWith(q)) note(1, w);
    }
  }
  if (tier > 2) for (const name of entry.rootNames) for (const w of words(name)) if (w.startsWith(q)) note(2, w);
  return [tier, Number.isFinite(extra) ? extra : 0];
}

function scoreOf(entry: SearchEntry, whole: string, tokens: readonly string[]): number {
  // the whole phrase against one text ("root canal" is the name of an option), else every word somewhere in the entry's texts
  const phrase = Math.min(...entry.texts.map((t) => fit(t, whole)));
  const perWord = tokens.reduce((sum, tok) => sum + Math.min(...entry.texts.map((t) => fit(t, tok))), 0);
  return Math.min(phrase, perWord / tokens.length + (tokens.length > 1 ? 0.5 : 0));
}

/**
 * The best matches, best first. A one-word query is ranked by where it lands (see `tierOf`: a word of the option's own name, then a word that starts with it, then its main option's name,
 * then the rest); a longer one by how closely its words fit. Then, for the same closeness, the options of the chart's own kind (`prefer`), roots before kinds, and the order of the tree.
 * Nothing for an empty query.
 */
export function searchOptions(index: readonly SearchEntry[], query: string, limit = 8, prefer?: ToothOptionSide): SearchEntry[] {
  const whole = normalizeQuery(query);
  if (!whole) return [];
  const tokens = words(whole);
  const single = tokens.length === 1;
  return index
    .map((e) => ({ e, s: scoreOf(e, whole, tokens), t: single ? tierOf(e, whole) : ([0, 0] as [number, number]) }))
    .filter((x) => Number.isFinite(x.s))
    .sort((a, b) => a.t[0] - b.t[0] || a.t[1] - b.t[1] || a.s - b.s || Number(b.e.side === prefer) - Number(a.e.side === prefer) || a.e.depth - b.e.depth || a.e.order - b.e.order)
    .slice(0, limit)
    .map((x) => x.e);
}

