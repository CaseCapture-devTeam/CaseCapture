/**
 * What the dentist's own sorting (and the shared model) say about a fingerprint. Pure functions: nothing here reads the device or the network.
 *
 * The personal part is a nearest-neighbour vote: the few most alike photos the dentist has sorted before, each counting by how alike it is; the kind with
 * most of the weight wins, but only when enough weight agrees. The shared part is the nearest prototype of the shared model, accepted only when it clearly
 * beats the best prototype of any OTHER kind (a margin), so a photo that is between two kinds stays "not sure".
 *
 * The numbers below are conservative starting points (a wrong confident answer is worse than "not sorted yet"); the console's "Photo sorter" card shows how
 * well the shared model does on examples it has not seen, so they can be tuned with real data.
 */
import { cosine } from './embed';

/** A photo the dentist (or the shared sorter) has already sorted. */
export interface Example {
  embed: Int8Array;
  kind: string;
  /** The category id the dentist chose, when the example is the dentist's own (the shared model has none). */
  to: string | null;
  specialty: string;
  at: number;
}

/** How many of the most alike photos vote, and how alike a photo must be to vote at all / to be trusted alone. */
export const K = 5;
export const SIM_MIN = 0.8;
export const SIM_SURE = 0.9;
/** The winning kind needs this share of the vote. */
export const MIN_SHARE = 0.6;
/** A photo from the same specialty counts a little more than one from another. */
const SAME_SPECIALTY = 1.25;

export interface Vote {
  kind: string;
  /** The category the same-specialty neighbours agree on, if they agree on one (else null: the caller maps the kind to a category). */
  to: string | null;
  share: number;
  top: number;
  neighbours: number;
}

export function personalVote(e: Int8Array, examples: readonly Example[], specialty: string): Vote | null {
  const near: Array<{ ex: Example; sim: number }> = [];
  for (const ex of examples) {
    const sim = cosine(e, ex.embed);
    if (sim >= SIM_MIN) near.push({ ex, sim });
  }
  if (!near.length) return null;
  near.sort((a, b) => b.sim - a.sim || b.ex.at - a.ex.at);
  const top = near.slice(0, K);
  const weight = new Map<string, number>();
  let total = 0;
  for (const n of top) {
    const w = (n.sim - SIM_MIN + 0.05) * (n.ex.specialty === specialty ? SAME_SPECIALTY : 1);
    weight.set(n.ex.kind, (weight.get(n.ex.kind) ?? 0) + w);
    total += w;
  }
  let kind = '';
  let best = -1;
  for (const [k, w] of weight) {
    if (w > best) {
      best = w;
      kind = k;
    }
  }
  const share = best / total;
  const agree = top.filter((n) => n.ex.kind === kind);
  // enough weight must agree, and either one very alike photo or two that agree
  if (share < MIN_SHARE || (agree[0]!.sim < SIM_SURE && agree.length < 2)) return null;
  const tos = new Set(agree.filter((n) => n.ex.specialty === specialty).map((n) => n.ex.to));
  const to = tos.size === 1 ? ([...tos][0] ?? null) : null;
  return { kind, to, share, top: agree[0]!.sim, neighbours: agree.length };
}

/** The shared model as the device holds it: prototypes per kind. */
export interface Prototypes {
  [kind: string]: Int8Array[];
}

/** A prototype must be at least this alike, and beat the best of any other kind by this much. */
export const PROTO_MIN = 0.72;
export const PROTO_MARGIN = 0.05;

export function sharedVote(e: Int8Array, protos: Prototypes): { kind: string; sim: number; margin: number } | null {
  let bestKind = '';
  let best = -1;
  let second = -1;
  for (const [kind, list] of Object.entries(protos)) {
    let kBest = -1;
    for (const p of list) kBest = Math.max(kBest, cosine(e, p));
    if (kBest > best) {
      second = best;
      best = kBest;
      bestKind = kind;
    } else if (kBest > second) second = kBest;
  }
  if (!bestKind || best < PROTO_MIN) return null;
  const margin = best - Math.max(second, 0);
  return margin >= PROTO_MARGIN ? { kind: bestKind, sim: best, margin } : null;
}
