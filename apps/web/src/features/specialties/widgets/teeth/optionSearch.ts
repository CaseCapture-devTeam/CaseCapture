/**
 * Type-ahead over the options of one side (roots and kinds). Matches the label, the short name and the whole path in BOTH languages whatever
 * the app speaks, ignores case, and reads Arabic lightly (the forms of alef, ta marbuta, the diacritics). A small table of everyday words
 * ("filling", "cap", "root canal", "bridge") leads to the option a dentist means. Pure; no React.
 */
import { flattenTree, type OptionL10n, type ToothOption, type ToothOptionLabels } from '@casecapture/shared';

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
  /** What a query is matched against (normalised): labels, short names, paths, everyday words. */
  texts: string[];
}

/**
 * The entries of every option that may be offered. `shown` says whether a node is offered (a retired option is not, unless the tooth holds it);
 * a node that is not offered takes its kinds with it.
 */
export function buildSearchIndex(nodes: readonly ToothOption[], _labels: ToothOptionLabels | undefined, shown: (n: ToothOption) => boolean): SearchEntry[] {
  const hidden = new Set<string>();
  const paths = new Map<string, OptionL10n>();
  const out: SearchEntry[] = [];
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
    const texts = new Set<string>();
    for (const l of [f.node.label, f.node.short, path]) if (l) for (const t of [l.en, l.ar]) if (t) texts.add(normalizeQuery(t));
    for (const w of SYNONYMS[f.rootId] ?? []) texts.add(normalizeQuery(w));
    out.push({ id: f.id, depth: f.depth, order, path, texts: [...texts].filter(Boolean) });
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

function scoreOf(entry: SearchEntry, whole: string, tokens: readonly string[]): number {
  // the whole phrase against one text ("root canal" is the name of an option), else every word somewhere in the entry's texts
  const phrase = Math.min(...entry.texts.map((t) => fit(t, whole)));
  const perWord = tokens.reduce((sum, tok) => sum + Math.min(...entry.texts.map((t) => fit(t, tok))), 0);
  return Math.min(phrase, perWord / tokens.length + (tokens.length > 1 ? 0.5 : 0));
}

/** The best matches, best first: closer matches, then roots before kinds, then the order of the tree. Nothing for an empty query. */
export function searchOptions(index: readonly SearchEntry[], query: string, limit = 8): SearchEntry[] {
  const whole = normalizeQuery(query);
  if (!whole) return [];
  const tokens = words(whole);
  return index
    .map((e) => ({ e, s: scoreOf(e, whole, tokens) }))
    .filter((x) => Number.isFinite(x.s))
    .sort((a, b) => a.s - b.s || a.e.depth - b.e.depth || a.e.order - b.e.order)
    .slice(0, limit)
    .map((x) => x.e);
}

