import type { DeckContext } from '../context';

/** Where one picture stands in the full-screen viewer: its number (0, 1, 2 ... over the whole page) and the name of its photo category in the page language. */
export interface ViewerPlace {
  n: number;
  label: string;
}

/**
 * The ONE order the page's photo viewer walks through (swipe, arrows, the thumbnail strip): category by category, in the order of the specialty's photo
 * categories (the initial records first, then the others; the treatment-step photos and the final result in their place of the story), each category's
 * photos together. A picture that is the hero or in the cover strip takes its place INSIDE its category, not at the front. A picture the page shows only under
 * a finding or a treatment step (it has no gallery card) is placed with its category too.
 *
 * `lists` are the pictures the page prints (their data: URL / address), most telling first: inside a category, the pictures of an earlier list come before the
 * pictures of a later one, and a picture is placed once, where it first appears. Pictures that belong to no known category (an old category id) come last.
 * Pure: it reads the case's photos and categories and nothing else.
 */
export function viewerOrder(ctx: Pick<DeckContext, 'cats' | 'photos'>, lists: string[][]): Map<string, ViewerPlace> {
  const byUrl = new Map<string, { category: string }>();
  for (const p of ctx.photos) if (p.dataUrl && !byUrl.has(p.dataUrl)) byUrl.set(p.dataUrl, p);
  const known = new Map(ctx.cats.map((c) => [c.id, c.label]));
  const buckets = new Map<string, string[]>(ctx.cats.map((c) => [c.id, []]));
  const loose: string[] = [];
  const seen = new Set<string>();
  for (const list of lists)
    for (const src of list) {
      if (!src || seen.has(src)) continue;
      seen.add(src);
      const bucket = buckets.get(byUrl.get(src)?.category ?? '');
      (bucket ?? loose).push(src);
    }
  const out = new Map<string, ViewerPlace>();
  let n = 0;
  for (const c of ctx.cats) for (const src of buckets.get(c.id)!) out.set(src, { n: n++, label: known.get(c.id) ?? '' });
  for (const src of loose) out.set(src, { n: n++, label: '' });
  return out;
}
