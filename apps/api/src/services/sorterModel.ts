import { SORTER_MIN_EXAMPLES_PER_KIND, SORTER_PROTOS_PER_KIND, SORTER_VEC_RE } from '@casecapture/shared';

/**
 * THE SHARED SORTER'S MODEL, built from everybody's examples. Pure functions (no database, no clock, no random numbers of their own), so a test can pin every rule:
 *  - a fingerprint is 64 whole numbers (-127..127) in base 64 text;
 *  - per KIND, a few PROTOTYPES: the centres of a k-means over the fingerprints (spherical: the centres are the mean direction of their members), the examples where the dentist CORRECTED
 *    the sorter counting double, a fixed seed so the same examples always give the same model;
 *  - a held-out part (every fifth example, picked by the fingerprint itself) is NOT used to build, and measures how well the prototypes do on photos they have not seen.
 */

export const DIM = 64;

export function decodeVec(text: string): Float64Array | null {
  if (!SORTER_VEC_RE.test(text)) return null;
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    return null;
  }
  if (raw.length !== DIM) return null;
  const v = new Float64Array(DIM);
  for (let i = 0; i < DIM; i++) {
    const c = raw.charCodeAt(i);
    v[i] = c > 127 ? c - 256 : c;
  }
  return v;
}

export function encodeVec(v: ArrayLike<number>): string {
  const q = new Float64Array(DIM);
  let n2 = 0;
  for (let i = 0; i < DIM; i++) n2 += v[i]! * v[i]!;
  const k = n2 > 0 ? 127 / Math.sqrt(n2) : 0;
  let s = '';
  for (let i = 0; i < DIM; i++) {
    q[i] = Math.max(-127, Math.min(127, Math.round(v[i]! * k)));
    s += String.fromCharCode(q[i]! & 0xff);
  }
  return btoa(s);
}

const unit = (v: Float64Array): Float64Array => {
  let n2 = 0;
  for (let i = 0; i < v.length; i++) n2 += v[i]! * v[i]!;
  const k = n2 > 0 ? 1 / Math.sqrt(n2) : 0;
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i]! * k;
  return out;
}

const dot = (a: Float64Array, b: Float64Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/** mulberry32: a small seeded generator. */
function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Point {
  v: Float64Array;
  /** 2 for an example where the dentist corrected the sorter, 1 for one it got right. */
  w: number;
}

/**
 * Spherical k-means with k-means++ seeding. Deterministic for a given seed and point order. Returns centres as unit vectors (at most `k`; a centre that ends up with less than
 * `minWeight` of weight is dropped). `points` must be unit vectors.
 */
export function kmeans(points: readonly Point[], k: number, seed: number, minWeight = 2, rounds = 20): Float64Array[] {
  const n = points.length;
  if (n === 0) return [];
  const kk = Math.min(k, n);
  const rnd = rngOf(seed);
  // k-means++: the first centre by weight, the next ones far from the chosen
  const centres: Float64Array[] = [];
  const pick = (weights: number[]): number => {
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return Math.floor(rnd() * n);
    let r = rnd() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return i;
    }
    return weights.length - 1;
  };
  centres.push(points[pick(points.map((p) => p.w))]!.v);
  while (centres.length < kk) {
    const d = points.map((p) => {
      let best = -1;
      for (const c of centres) best = Math.max(best, dot(p.v, c));
      return Math.max(0, 1 - best) * p.w;
    });
    centres.push(points[pick(d)]!.v);
  }
  let assign = new Array<number>(n).fill(-1);
  for (let round = 0; round < rounds; round++) {
    const next = points.map((p) => {
      let bi = 0;
      let bs = -2;
      for (let c = 0; c < centres.length; c++) {
        const s = dot(p.v, centres[c]!);
        if (s > bs) {
          bs = s;
          bi = c;
        }
      }
      return bi;
    });
    const changed = next.some((x, i) => x !== assign[i]);
    assign = next;
    if (!changed) break;
    for (let c = 0; c < centres.length; c++) {
      const sum = new Float64Array(DIM);
      let any = false;
      for (let i = 0; i < n; i++)
        if (assign[i] === c) {
          any = true;
          for (let j = 0; j < DIM; j++) sum[j] += points[i]!.v[j]! * points[i]!.w;
        }
      if (any) centres[c] = unit(sum);
    }
  }
  const weight = new Array<number>(centres.length).fill(0);
  for (let i = 0; i < n; i++) weight[assign[i]!] += points[i]!.w;
  return centres.filter((_, c) => weight[c]! >= minWeight);
}

export interface ExampleRow {
  kind: string;
  vec: string;
  source: string;
}

export interface KindModel {
  protos: string[];
  n: number;
}

export interface BuiltModel {
  kinds: Record<string, KindModel>;
  stats: ModelStats;
}

export interface ModelStats {
  /** Examples used by kind (all examples counted, built from or held out). */
  examples: Record<string, number>;
  /** Examples held out (not used to build) and how many of them the prototypes answered, and answered right. */
  heldOut: number;
  answered: number;
  correct: number;
}

/** A held-out example: one in five, picked by the fingerprint's own numbers (so the same example is always held out). */
const isHeldOut = (v: Float64Array): boolean => {
  let h = 0;
  for (let i = 0; i < DIM; i++) h = (Math.imul(h, 31) + (v[i]! | 0)) >>> 0;
  return h % 5 === 0;
};

const PROTO_MIN = 0.72;
const PROTO_MARGIN = 0.05;

/** The nearest prototype's kind, with the same minimum and margin the devices use (see apps/web/src/features/photos/sorter/knn.ts). */
export function nearestKind(v: Float64Array, protos: Record<string, Float64Array[]>): string | null {
  let bestKind = '';
  let best = -2;
  let second = -2;
  for (const [kind, list] of Object.entries(protos)) {
    let kBest = -2;
    for (const p of list) kBest = Math.max(kBest, dot(v, p));
    if (kBest > best) {
      second = best;
      best = kBest;
      bestKind = kind;
    } else if (kBest > second) second = kBest;
  }
  if (!bestKind || best < PROTO_MIN) return null;
  return best - Math.max(second, 0) >= PROTO_MARGIN ? bestKind : null;
}

/** The kinds a model is built for: what a picture SHOWS (the "during" and "final" kinds are about the case's story, not about looks). */
export const MODEL_KINDS = ['face', 'intra', 'opg', 'ceph', 'rad'] as const;

/**
 * The model from examples (any order: they are sorted here so the result does not depend on how the database listed them). A kind with fewer than
 * {@link SORTER_MIN_EXAMPLES_PER_KIND} examples gets no prototypes yet.
 */
export function buildModel(rows: readonly ExampleRow[]): BuiltModel {
  const sorted = [...rows].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.vec < b.vec ? -1 : a.vec > b.vec ? 1 : 0));
  const examples: Record<string, number> = {};
  const train: Record<string, Point[]> = {};
  const held: Array<{ kind: string; v: Float64Array }> = [];
  for (const r of sorted) {
    const raw = decodeVec(r.vec);
    if (!raw) continue;
    const v = unit(raw);
    examples[r.kind] = (examples[r.kind] ?? 0) + 1;
    if (!(MODEL_KINDS as readonly string[]).includes(r.kind)) continue;
    if (isHeldOut(raw)) held.push({ kind: r.kind, v });
    else (train[r.kind] ??= []).push({ v, w: r.source === 'corrected' ? 2 : 1 });
  }
  const protos: Record<string, Float64Array[]> = {};
  const kinds: Record<string, KindModel> = {};
  MODEL_KINDS.forEach((kind, i) => {
    const pts = train[kind] ?? [];
    if (pts.length + held.filter((h) => h.kind === kind).length < SORTER_MIN_EXAMPLES_PER_KIND) return;
    const centres = kmeans(pts, SORTER_PROTOS_PER_KIND, 1000 + i);
    if (!centres.length) return;
    protos[kind] = centres;
  });
  // the held-out part, measured against the prototypes built WITHOUT it
  let answered = 0;
  let correct = 0;
  for (const h of held) {
    const k = nearestKind(h.v, protos);
    if (k) {
      answered++;
      if (k === h.kind) correct++;
    }
  }
  // the model that goes out is built from ALL examples of the kind (the held-out ones included): more data, the same seeds
  const all: Record<string, Point[]> = {};
  for (const r of sorted) {
    const raw = decodeVec(r.vec);
    if (!raw || !(MODEL_KINDS as readonly string[]).includes(r.kind)) continue;
    (all[r.kind] ??= []).push({ v: unit(raw), w: r.source === 'corrected' ? 2 : 1 });
  }
  MODEL_KINDS.forEach((kind, i) => {
    if (!protos[kind]) return;
    const centres = kmeans(all[kind] ?? [], SORTER_PROTOS_PER_KIND, 1000 + i);
    if (centres.length) kinds[kind] = { protos: centres.map((c) => encodeVec(c)), n: all[kind]!.length };
  });
  return { kinds, stats: { examples, heldOut: held.length, answered, correct } };
}
