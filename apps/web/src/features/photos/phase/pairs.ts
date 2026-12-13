import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { PhotoCategory, ShotSpec } from '@/features/specialties/catalog';
import { takesPart } from './phases';
import { cosine, fromB64 } from '../sorter/embed';

/**
 * Before and after, matched by itself: the same view at the start and at the end. A "view" is a place in a category: the n-th start photo of a category pairs with the n-th final photo of it
 * (the shots of the specialty name them: "Frontal smile", "Right buccal"). A confirmed pair is simply a photo in the case's `beforeIds` and its partner in `afterIds`, so the slides, the
 * cover and the patient page follow with no new place to look.
 */

/** Categories that are not views of the patient (a treatment step's photo, a diagnosis photo, "Don't use"): they never make a pair. */
const NOT_A_VIEW: ReadonlySet<string> = new Set(['steps', 'diagnosis', 'unused']);

export interface PhotoPair {
  /** `<category>:<n>`: the view. */
  key: string;
  cat: string;
  /** The name of the view (the specialty's shot, else the category's own name, numbered after the first). */
  label: string;
  start: PhotoRecord;
  final: PhotoRecord;
  /** The other photos of this category that have a place, in time order: what "Change" offers as the final photo (the start photo itself is not offered). */
  candidates: PhotoRecord[];
}

const byOrder = (a: PhotoRecord, b: PhotoRecord): number => a.order - b.order;
const byTime = (a: PhotoRecord, b: PhotoRecord): number => (a.takenAt ?? a.createdAt) - (b.takenAt ?? b.createdAt) || a.order - b.order;

/** The name of the n-th view of a category: the n-th shot of the specialty that names it, else the category's name (numbered from the second). */
export function viewLabel(shots: readonly ShotSpec[], cat: PhotoCategory, n: number): string {
  const named = shots.filter((s) => s.cat === cat.id)[n];
  if (named) return named.label;
  return n === 0 ? cat.label : `${cat.label} ${n + 1}`;
}

/** How alike two photos look: the cosine of their fingerprints (see sorter/embed.ts), or null when one has none. */
function likeness(a: Pick<PhotoRecord, 'embed'>, b: Pick<PhotoRecord, 'embed'>): number | null {
  const x = fromB64(a.embed);
  const y = fromB64(b.embed);
  return x && y ? cosine(x, y) : null;
}

/**
 * Which final photo goes with which start photo of the same category. The same VIEW at the start and at the end looks alike even when the teeth changed (the frame, the angle,
 * the arch's shape): the most alike couples are taken first, each photo once. Photos with no fingerprint (an older photo) keep the old rule: in the order they stand.
 * Returns [start index, final index] couples, in the order of the start photos.
 */
export function matchByLikeness(starts: readonly Pick<PhotoRecord, 'embed'>[], finals: readonly Pick<PhotoRecord, 'embed'>[]): Array<[number, number]> {
  const scored: Array<{ i: number; j: number; s: number }> = [];
  for (let i = 0; i < starts.length; i++) for (let j = 0; j < finals.length; j++) {
    const s = likeness(starts[i]!, finals[j]!);
    if (s !== null) scored.push({ i, j, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const usedS = new Set<number>();
  const usedF = new Set<number>();
  const out: Array<[number, number]> = [];
  for (const c of scored) {
    if (usedS.has(c.i) || usedF.has(c.j)) continue;
    usedS.add(c.i);
    usedF.add(c.j);
    out.push([c.i, c.j]);
  }
  // what is left (no fingerprint): in the order they stand
  const restS = starts.map((_, i) => i).filter((i) => !usedS.has(i));
  const restF = finals.map((_, j) => j).filter((j) => !usedF.has(j));
  for (let k = 0; k < Math.min(restS.length, restF.length); k++) out.push([restS[k]!, restF[k]!]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Every pair of the case (confirmed or not), in the order of the specialty's categories. `shots` are the specialty's shots (they name the views). */
export function pairsOf(photos: readonly PhotoRecord[], cats: readonly PhotoCategory[], shots: readonly ShotSpec[]): PhotoPair[] {
  const usable = photos.filter(takesPart);
  const out: PhotoPair[] = [];
  for (const cat of cats) {
    if (NOT_A_VIEW.has(cat.id) || NOT_A_VIEW.has(cat.kind)) continue;
    const inCat = usable.filter((p) => p.category === cat.id);
    const starts = inCat.filter((p) => p.phase === 's').sort(byOrder);
    const finals = inCat.filter((p) => p.phase === 'f').sort(byOrder);
    for (const [i, j] of matchByLikeness(starts, finals)) {
      const start = starts[i]!;
      const final = finals[j]!;
      out.push({ key: `${cat.id}:${i}`, cat: cat.id, label: viewLabel(shots, cat, i), start, final, candidates: inCat.filter((p) => p.id !== start.id && p.phase).sort(byTime) });
    }
  }
  return out;
}

/** The pair is in use: its start photo is one of the "before" photos and its final photo one of the "after" photos. */
export const isConfirmed = (c: Pick<CaseRecord, 'beforeIds' | 'afterIds'>, startId: string, finalId: string): boolean => c.beforeIds.includes(startId) && c.afterIds.includes(finalId);

/** The pairs still waiting for a yes: not confirmed yet. */
export function suggestedPairs(c: Pick<CaseRecord, 'beforeIds' | 'afterIds'>, pairs: readonly PhotoPair[]): PhotoPair[] {
  return pairs.filter((p) => !isConfirmed(c, p.start.id, p.final.id));
}

/** Confirm pairs on a draft case: each start photo joins the "before" photos and each final photo the "after" photos (once, at the end). Returns how many pairs were written. */
export function confirmPairs(d: Pick<CaseRecord, 'beforeIds' | 'afterIds'>, pairs: ReadonlyArray<{ start: Pick<PhotoRecord, 'id'>; final: Pick<PhotoRecord, 'id'> }>): number {
  let n = 0;
  for (const p of pairs) {
    if (!d.beforeIds.includes(p.start.id)) d.beforeIds = [...d.beforeIds, p.start.id];
    if (!d.afterIds.includes(p.final.id)) d.afterIds = [...d.afterIds, p.final.id];
    n++;
  }
  return n;
}

/**
 * The before and after photos the files use when the dentist has not picked any: the first start-records photo of the lead view (a face photo, else an intraoral one, else any) and the final
 * photo of the same view when there is one. Null where the case has no placed photo for that side (the callers then use the way they always did).
 */
export function phasePair<P extends Pick<PhotoRecord, 'id' | 'category' | 'phase' | 'order' | 'composite'>>(photos: readonly P[], cats: readonly Pick<PhotoCategory, 'id' | 'kind'>[], beforeCat?: string): { before: P | null; after: P | null } {
  const usable = photos.filter((p) => takesPart(p)).sort((a, b) => a.order - b.order);
  const rank = (kind: string | undefined) => (kind === 'face' ? 0 : kind === 'intra' ? 1 : 2);
  const kindOf = (p: P) => cats.find((x) => x.id === p.category)?.kind;
  const starts = usable.filter((p) => p.phase === 's' && !NOT_A_VIEW.has(kindOf(p) ?? '')).sort((a, b) => rank(kindOf(a)) - rank(kindOf(b)));
  const finals = usable.filter((p) => p.phase === 'f' && !NOT_A_VIEW.has(kindOf(p) ?? ''));
  if (beforeCat) {
    return { before: null, after: finals.find((p) => p.category === beforeCat) ?? finals[0] ?? null };
  }
  const before = starts.find((s) => finals.some((f) => f.category === s.category)) ?? starts[0] ?? null;
  const after = before ? (finals.find((f) => f.category === before.category) ?? null) : null;
  return { before, after };
}
