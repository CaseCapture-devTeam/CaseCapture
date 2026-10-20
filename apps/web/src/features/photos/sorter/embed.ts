/**
 * A photo's FINGERPRINT: a short list of numbers that says what a picture looks like (a face, a mouth, an X-ray), never the picture itself and
 * impossible to turn back into one.
 *
 *   MobileNet-V3-small (on this device, see vision.ts)  ->  1024 numbers  ->  a fixed random projection to 64  ->  length 1  ->  whole numbers -127..127
 *
 * The projection is the same on every device (it is made from a fixed seed), so fingerprints made on a phone, a tablet and a laptop, and the
 * shared sorter's prototypes, can all be compared. If the model or the projection ever changes, `EMBED_VERSION` changes and old fingerprints
 * are not compared with new ones.
 */
export const EMBED_VERSION = 1;
export const EMBED_DIM = 64;
/** Length of MobileNet-V3-small's own embedding. */
const MODEL_DIM = 1024;
const SEED = 0x5eed_c0de;

let matrix: Float32Array | null = null;

/** A small deterministic generator (mulberry32) and a normal-shaped number from two of its draws (Box-Muller). */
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

function projection(): Float32Array {
  if (matrix) return matrix;
  const r = rngOf(SEED);
  const m = new Float32Array(MODEL_DIM * EMBED_DIM);
  for (let i = 0; i < m.length; i += 2) {
    const u = Math.max(r(), 1e-12);
    const v = r();
    const mag = Math.sqrt(-2 * Math.log(u));
    m[i] = mag * Math.cos(2 * Math.PI * v);
    if (i + 1 < m.length) m[i + 1] = mag * Math.sin(2 * Math.PI * v);
  }
  return (matrix = m);
}

/** The model's long embedding -> the 64 whole numbers kept. Null when the input is not a usable embedding. */
export function compact(full: ArrayLike<number>): Int8Array | null {
  const L = full.length;
  if (L < 8 || L > MODEL_DIM) return null;
  let norm = 0;
  for (let i = 0; i < L; i++) {
    const v = full[i]!;
    if (!Number.isFinite(v)) return null;
    norm += v * v;
  }
  if (norm <= 0) return null;
  const inv = 1 / Math.sqrt(norm);
  const m = projection();
  const out = new Float64Array(EMBED_DIM);
  for (let j = 0; j < EMBED_DIM; j++) {
    let s = 0;
    for (let i = 0; i < L; i++) s += full[i]! * inv * m[i * EMBED_DIM + j]!;
    out[j] = s;
  }
  let n2 = 0;
  for (let j = 0; j < EMBED_DIM; j++) n2 += out[j]! * out[j]!;
  if (n2 <= 0) return null;
  const k = 127 / Math.sqrt(n2);
  const q = new Int8Array(EMBED_DIM);
  for (let j = 0; j < EMBED_DIM; j++) q[j] = Math.max(-127, Math.min(127, Math.round(out[j]! * k)));
  return q;
}

/** How alike two fingerprints are: 1 = the same, 0 = unrelated, -1 = opposite. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/* ---------- text form (stored on the photo and in the library file, and sent to the shared sorter) ---------- */

export function toB64(v: Int8Array): string {
  let s = '';
  for (let i = 0; i < v.length; i++) s += String.fromCharCode(v[i]! & 0xff);
  return btoa(s);
}

/** The fingerprint from its text form, or null when the text is not exactly one (64 numbers). */
export function fromB64(text: unknown): Int8Array | null {
  if (typeof text !== 'string' || text.length !== 88) return null;
  try {
    const s = atob(text);
    if (s.length !== EMBED_DIM) return null;
    const v = new Int8Array(EMBED_DIM);
    for (let i = 0; i < EMBED_DIM; i++) {
      const c = s.charCodeAt(i);
      v[i] = c > 127 ? c - 256 : c;
    }
    // -128 is never produced: a value like that is not ours
    return v.includes(-128) ? null : v;
  } catch {
    return null;
  }
}

/** Matches the form `toB64` makes (64 bytes = 88 characters with padding). */
export const EMBED_B64_RE = /^[A-Za-z0-9+/]{86}==$/;
