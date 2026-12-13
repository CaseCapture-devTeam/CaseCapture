import { z } from 'zod';

/**
 * THE SHARED SORTER'S BRAIN: one small trained model (softmax) that every dentist's sorting teaches. ONE formula, used by both sides:
 *  - the DEVICE turns a photo into numbers (`extrasOf`, plus its 64-number fingerprint) and asks the brain (`askBrain`);
 *  - the SERVER, every night, trains the brain from everybody's numbers (`trainBrain`) and tests it on DENTISTS it never learned from.
 *
 * A kind (face, intraoral photo, panoramic, ceph, other X-ray) is switched ON only when it passes the TRUST GATE on its own: enough dentists taught it, and on the dentists held back the
 * brain is right at least 97% of the times it names that kind. Below the brain's confidence line, or for a kind that is not on, the app keeps its rules and asks with one tap.
 *
 * Guards against wrong teaching: every dentist's weight per kind is capped (one busy account cannot outvote the rest), and a dentist whose choices disagree with what everybody else taught
 * (after a first training) counts for a quarter. Pure functions: no clock, no random numbers of their own, so the same examples always give the same brain.
 */

/** The kinds the brain learns: what a picture SHOWS (not "during" / "final" / the cover photo, which are about the case's story). */
export const BRAIN_KINDS = ['face', 'intra', 'opg', 'ceph', 'rad'] as const;
export type BrainKind = (typeof BRAIN_KINDS)[number];

/** The sorter's colour measurements the brain reads, in this order. */
export const BRAIN_STAT_NAMES = [
  'skinFrac',
  'oralFrac',
  'teethFrac',
  'gumTeethFrac',
  'whiteFrac',
  'colorFrac',
  'edgeFrac',
  'chroma',
  'skinCenterFrac',
  'grayChroma',
  'grayColorFrac',
  'darkFrac',
  'borderUniform',
  'smoothFrac',
] as const;

/** Version of the extra numbers (their list and order). Examples of another version are never mixed. */
export const SORTER_EXTRA_VERSION = 1;
/** 14 colour measurements + 4 face-check numbers + frame shape + camera + gray. */
export const SORTER_EXTRA_DIM = BRAIN_STAT_NAMES.length + 7;
const EXTRA_LIMIT = 1000;

export interface ExtrasInput {
  stats: Partial<Record<(typeof BRAIN_STAT_NAMES)[number], number>> | null | undefined;
  /** The face check: found, how sure (0..1), how much of the frame the face covers (0..1), turned sideways. Never where it is. */
  face?: { found: boolean; score?: number; areaFrac?: number; sideways?: boolean } | null;
  w: number;
  h: number;
  /** The file says which camera made it (true), says it was not a camera (false), or says nothing (null). */
  camera?: boolean | null;
  gray: boolean;
}

const round3 = (v: number): number => {
  const x = Number.isFinite(v) ? Math.max(-EXTRA_LIMIT, Math.min(EXTRA_LIMIT, v)) : 0;
  return Math.round(x * 1000) / 1000;
};

/** The photo's extra numbers, as the device sends them and the brain reads them. Null without measurements. */
export function extrasOf(x: ExtrasInput): number[] | null {
  if (!x.stats || !(x.w > 0) || !(x.h > 0)) return null;
  const f = x.face;
  return [
    ...BRAIN_STAT_NAMES.map((k) => round3(x.stats?.[k] ?? 0)),
    f?.found ? 1 : 0,
    round3(f?.score ?? 0),
    round3(f?.areaFrac ?? 0),
    f?.sideways ? 1 : 0,
    round3(Math.log(Math.max(0.05, x.w / x.h))),
    x.camera === true ? 1 : x.camera === false ? 0 : -1,
    x.gray ? 1 : 0,
  ];
}

/** The extra numbers as they may arrive: bounded, and kept to 3 decimals (nothing else can ride on them). */
export const sorterExtraSchema = z
  .array(z.number().finite().min(-EXTRA_LIMIT).max(EXTRA_LIMIT))
  .length(SORTER_EXTRA_DIM)
  .transform((x) => x.map(round3));

/** The brain's input: the fingerprint (64 numbers -127..127, scaled) then the extras. */
export function brainInput(vec: ArrayLike<number>, extra: readonly number[]): number[] {
  return [...Array.from(vec, (v) => v / 127), ...extra];
}

export const BRAIN_DIM = 64 + SORTER_EXTRA_DIM;

const E = { invalid: 'sorter_invalid' } as const;

export const sorterBrainSchema = z
  .strictObject(
    {
      xv: z.literal(SORTER_EXTRA_VERSION, E.invalid),
      classes: z.array(z.enum(BRAIN_KINDS, E.invalid)).min(2).max(BRAIN_KINDS.length),
      /** The kinds that passed the trust gate: the only ones the device may take from the brain. */
      on: z.array(z.enum(BRAIN_KINDS, E.invalid)).max(BRAIN_KINDS.length),
      /** The confidence line. */
      tau: z.number().min(0).max(1),
      mean: z.array(z.number().finite()).length(BRAIN_DIM),
      std: z.array(z.number().finite().positive()).length(BRAIN_DIM),
      W: z.array(z.array(z.number().finite()).length(BRAIN_DIM)).min(2).max(BRAIN_KINDS.length),
      b: z.array(z.number().finite()).min(2).max(BRAIN_KINDS.length),
    },
    E.invalid,
  )
  .refine(
    (brain) =>
      brain.on.every((k) => brain.classes.includes(k)) &&
      brain.W.length === brain.classes.length &&
      brain.b.length === brain.classes.length &&
      brain.W.every((w) => w.length === brain.mean.length) &&
      brain.std.length === brain.mean.length,
    E.invalid,
  );
export type SorterBrain = z.infer<typeof sorterBrainSchema>;

/** What the brain says about one photo: the kind, how sure, and whether the app may take it (above the line AND a kind that passed the gate). */
export function askBrain(brain: SorterBrain | null | undefined, input: readonly number[]): { kind: BrainKind; conf: number; usable: boolean } | null {
  if (!brain || input.length !== brain.mean.length || brain.W.length !== brain.classes.length || brain.b.length !== brain.classes.length) return null;
  const p = probs(brain.W, brain.b, scaleWith(input, brain.mean, brain.std));
  let best = 0;
  for (let k = 1; k < p.length; k++) if (p[k]! > p[best]!) best = k;
  const kind = brain.classes[best]!;
  const conf = p[best]!;
  return { kind, conf, usable: conf >= brain.tau && brain.on.includes(kind) && brain.classes.includes(kind) };
}

/* ------------------------------------------------------------ training ------------------------------------------------------------ */

export interface BrainRow {
  /** The dentist's account (the test holds whole dentists back). Never leaves the server. */
  user: string;
  kind: string;
  vec: ArrayLike<number>;
  extra: readonly number[];
  /** The dentist corrected the sorter here (counts a little more than a silent "right"). */
  corrected: boolean;
}

export const BRAIN_GATE = {
  /** Right this often when the brain names the kind (on dentists held back). */
  precision: 0.97,
  /** The brain names it by itself for at least this share of that kind's photos. */
  answered: 0.5,
  /** "Confidently wrong" at most this share of all test photos (sets the confidence line). */
  wrongMax: 0.01,
  /** A kind is learned only from this many dentists, and this many photos. */
  minDentists: 10,
  minExamples: 100,
  /** The test must have at least this many photos of the kind. */
  minTest: 20,
} as const;

/** One dentist counts at most this many photos per kind (more are scaled down). */
export const BRAIN_USER_CAP_PER_KIND = 150;
/** A dentist whose photos the first brain confidently disagrees with this often (with at least 20 photos) counts for a quarter. */
const DISAGREE_SHARE = 0.3;
const DISAGREE_MIN_ROWS = 20;
const DISAGREE_CONF = 0.9;
/** In the test, one dentist counts at most this many photos per kind. */
const TEST_CAP_PER_DENTIST_KIND = 40;

export interface KindReport {
  examples: number;
  dentists: number;
  test: number;
  /** Right when the brain named this kind above the line (null: it never did). */
  precision: number | null;
  /** Share of this kind's test photos it named by itself, correctly. */
  answered: number;
  on: boolean;
  /** Why it is not on yet (plain words for the Console). */
  waiting?: 'dentists' | 'examples' | 'test' | 'accuracy';
}

export interface BrainReport {
  rows: number;
  dentists: number;
  testDentists: number;
  testRows: number;
  /** Right overall on the dentists held back. */
  accuracy: number;
  tau: number;
  /** Dentists counted for a quarter because their choices disagree with everybody else's. */
  doubtful: number;
  kinds: Partial<Record<BrainKind, KindReport>>;
}

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

const scaleWith = (x: readonly number[], mean: readonly number[], std: readonly number[]): Float64Array => {
  const out = new Float64Array(x.length);
  for (let d = 0; d < x.length; d++) out[d] = (x[d]! - mean[d]!) / (std[d] || 1);
  return out;
};

function probs(W: ArrayLike<ArrayLike<number>>, b: ArrayLike<number>, x: ArrayLike<number>): number[] {
  const K = b.length;
  const z = new Array<number>(K);
  let m = -Infinity;
  for (let k = 0; k < K; k++) {
    const w = W[k]!;
    let s = b[k]!;
    for (let d = 0; d < x.length; d++) s += w[d]! * x[d]!;
    z[k] = s;
    if (s > m) m = s;
  }
  let sum = 0;
  for (let k = 0; k < K; k++) {
    z[k] = Math.exp(z[k]! - m);
    sum += z[k]!;
  }
  for (let k = 0; k < K; k++) z[k] = z[k]! / sum;
  return z;
}

interface Fit {
  W: Float64Array[];
  b: Float64Array;
}

/** Softmax regression, L2, full-batch gradient descent from zero (so it is the same every time). */
function fit(X: Float64Array[], Y: number[], weight: number[], K: number, epochs: number): Fit {
  const D = X[0]?.length ?? 0;
  const W = Array.from({ length: K }, () => new Float64Array(D));
  const b = new Float64Array(K);
  const LR = 0.5;
  const L2 = 0.003;
  let wsum = 0;
  for (const w of weight) wsum += w;
  if (!wsum) return { W, b };
  const gW = Array.from({ length: K }, () => new Float64Array(D));
  const gb = new Float64Array(K);
  for (let ep = 0; ep < epochs; ep++) {
    for (const g of gW) g.fill(0);
    gb.fill(0);
    for (let i = 0; i < X.length; i++) {
      const x = X[i]!;
      const p = probs(W, b, x);
      const w = weight[i]!;
      if (!w) continue;
      for (let k = 0; k < K; k++) {
        const g = (p[k]! - (k === Y[i] ? 1 : 0)) * w;
        if (!g) continue;
        gb[k]! += g;
        const row = gW[k]!;
        for (let d = 0; d < D; d++) row[d]! += g * x[d]!;
      }
    }
    for (let k = 0; k < K; k++) {
      b[k]! -= (LR * gb[k]!) / wsum;
      const w = W[k]!;
      const g = gW[k]!;
      for (let d = 0; d < D; d++) w[d]! -= LR * (g[d]! / wsum + L2 * w[d]!);
    }
  }
  return { W, b };
}

export interface TrainOptions {
  /** Training passes (fewer = faster, a little less exact). */
  epochs?: number;
  /** Share of dentists held back for the test. */
  testShare?: number;
}

/**
 * Trains and tests the brain from everybody's examples. Returns the brain (null when fewer than two kinds have examples) and the report. The brain always carries `on`: the kinds that
 * passed the gate (often none at first); the device uses nothing else.
 */
export function trainBrain(rowsIn: readonly BrainRow[], opts: TrainOptions = {}): { brain: SorterBrain | null; report: BrainReport } {
  const epochs = opts.epochs ?? 200;
  const testShare = opts.testShare ?? 0.25;
  const rows = rowsIn.filter((r) => (BRAIN_KINDS as readonly string[]).includes(r.kind) && r.vec.length === 64 && r.extra.length === SORTER_EXTRA_DIM);
  const dentists = [...new Set(rows.map((r) => r.user))].sort((a, b) => hash(a) - hash(b) || (a < b ? -1 : 1));
  const testUsers = new Set(dentists.slice(0, Math.round(dentists.length * testShare)));
  const train = rows.filter((r) => !testUsers.has(r.user));
  const test = rows.filter((r) => testUsers.has(r.user));
  const classes = BRAIN_KINDS.filter((k) => train.some((r) => r.kind === k));
  const empty: BrainReport = { rows: rows.length, dentists: dentists.length, testDentists: testUsers.size, testRows: test.length, accuracy: 0, tau: 1, doubtful: 0, kinds: {} };
  for (const k of BRAIN_KINDS) {
    const of = rows.filter((r) => r.kind === k);
    if (of.length) empty.kinds[k] = { examples: of.length, dentists: new Set(of.map((r) => r.user)).size, test: 0, precision: null, answered: 0, on: false, waiting: 'dentists' };
  }
  if (classes.length < 2 || !train.length) return { brain: null, report: empty };

  // scale
  const X0 = train.map((r) => brainInput(r.vec, r.extra));
  const D = BRAIN_DIM;
  const mean = new Array<number>(D).fill(0);
  const std = new Array<number>(D).fill(0);
  for (const x of X0) for (let d = 0; d < D; d++) mean[d]! += x[d]! / X0.length;
  for (const x of X0) for (let d = 0; d < D; d++) std[d]! += (x[d]! - mean[d]!) ** 2 / X0.length;
  for (let d = 0; d < D; d++) std[d] = Math.sqrt(std[d]!) || 1;
  const X = X0.map((x) => scaleWith(x, mean, std));
  const Y = train.map((r) => classes.indexOf(r.kind as BrainKind));

  // weights: every kind counts the same in all, one dentist at most BRAIN_USER_CAP_PER_KIND photos per kind, a correction a little more
  const perUserKind = new Map<string, number>();
  for (const r of train) perUserKind.set(`${r.user}\u0000${r.kind}`, (perUserKind.get(`${r.user}\u0000${r.kind}`) ?? 0) + 1);
  const base = train.map((r) => Math.min(1, BRAIN_USER_CAP_PER_KIND / perUserKind.get(`${r.user}\u0000${r.kind}`)!) * (r.corrected ? 1.5 : 1));
  const balance = (w: number[]): number[] => {
    const per = new Array<number>(classes.length).fill(0);
    w.forEach((v, i) => (per[Y[i]!]! += v));
    const total = per.reduce((a, v) => a + v, 0);
    return w.map((v, i) => (v * total) / (classes.length * (per[Y[i]!] || 1)));
  };

  // first brain, then the doubtful dentists count for a quarter, then the final brain
  const first = fit(X, Y, balance(base), classes.length, Math.max(20, Math.round(epochs / 2)));
  const off = new Map<string, { n: number; bad: number }>();
  train.forEach((r, i) => {
    const p = probs(first.W, first.b, X[i]!);
    let k = 0;
    for (let j = 1; j < p.length; j++) if (p[j]! > p[k]!) k = j;
    const s = off.get(r.user) ?? { n: 0, bad: 0 };
    s.n++;
    if (k !== Y[i] && p[k]! >= DISAGREE_CONF) s.bad++;
    off.set(r.user, s);
  });
  const doubtful = new Set([...off].filter(([, s]) => s.n >= DISAGREE_MIN_ROWS && s.bad / s.n > DISAGREE_SHARE).map(([u]) => u));
  const final = doubtful.size ? fit(X, Y, balance(base.map((w, i) => (doubtful.has(train[i]!.user) ? w * 0.25 : w))), classes.length, epochs) : fit(X, Y, balance(base), classes.length, epochs);

  // the brain AS IT SHIPS (rounded numbers): the test below measures exactly this one
  const shipMean = mean.map((v) => r5(v));
  const shipStd = std.map((v) => Math.max(1e-5, r5(v)));
  const shipW = final.W.map((w) => Array.from(w, (v) => r4(v)));
  const shipB = Array.from(final.b, (v) => r4(v));

  // test on the dentists held back; one busy dentist counts at most TEST_CAP photos per kind, so no single account makes the test
  const seenTest = new Map<string, number>();
  const results = test
    .filter((r) => (classes as readonly string[]).includes(r.kind))
    .filter((r) => {
      const key = `${r.user}\u0000${r.kind}`;
      const c = (seenTest.get(key) ?? 0) + 1;
      seenTest.set(key, c);
      return c <= TEST_CAP_PER_DENTIST_KIND;
    })
    .map((r) => {
      const p = probs(shipW, shipB, scaleWith(brainInput(r.vec, r.extra), shipMean, shipStd));
      let k = 0;
      for (let j = 1; j < p.length; j++) if (p[j]! > p[k]!) k = j;
      return { truth: r.kind, guess: classes[k]!, conf: p[k]! };
    });
  const n = results.length;
  const accuracy = n ? results.filter((x) => x.truth === x.guess).length / n : 0;
  // the confidence line: the lowest (in steps of 0.001, the precision it ships with) at which "confidently wrong" stays within the limit
  const wrongAt = (t: number) => results.filter((x) => x.conf >= t && x.truth !== x.guess).length / Math.max(1, n);
  let tau = 1;
  if (n) {
    let lo = 1;
    for (const x of results) lo = Math.min(lo, x.conf);
    tau = Math.floor(lo * 1000) / 1000;
    while (tau < 1 && wrongAt(tau) > BRAIN_GATE.wrongMax) tau = Math.round((tau + 0.001) * 1000) / 1000;
  }

  const kinds: BrainReport['kinds'] = {};
  const on: BrainKind[] = [];
  for (const k of BRAIN_KINDS) {
    const of = rows.filter((r) => r.kind === k);
    if (!of.length) continue;
    const ds = new Set(of.map((r) => r.user)).size;
    const truthK = results.filter((x) => x.truth === k);
    const named = results.filter((x) => x.guess === k && x.conf >= tau);
    const precision = named.length ? named.filter((x) => x.truth === k).length / named.length : null;
    const answered = truthK.length ? truthK.filter((x) => x.guess === k && x.conf >= tau).length / truthK.length : 0;
    let waiting: KindReport['waiting'];
    if (ds < BRAIN_GATE.minDentists) waiting = 'dentists';
    else if (of.length < BRAIN_GATE.minExamples) waiting = 'examples';
    else if (truthK.length < BRAIN_GATE.minTest || !(classes as readonly string[]).includes(k)) waiting = 'test';
    else if (precision === null || precision < BRAIN_GATE.precision || answered < BRAIN_GATE.answered) waiting = 'accuracy';
    const isOn = !waiting;
    if (isOn) on.push(k);
    kinds[k] = { examples: of.length, dentists: ds, test: truthK.length, precision: precision === null ? null : r4(precision), answered: r4(answered), on: isOn, ...(waiting ? { waiting } : {}) };
  }

  const brain: SorterBrain = {
    xv: SORTER_EXTRA_VERSION,
    classes: [...classes],
    on,
    tau,
    mean: shipMean,
    std: shipStd,
    W: shipW,
    b: shipB,
  };
  return { brain, report: { rows: rows.length, dentists: dentists.length, testDentists: testUsers.size, testRows: n, accuracy: r4(accuracy), tau, doubtful: doubtful.size, kinds } };
}

const r4 = (v: number): number => Math.round(v * 10000) / 10000;
const r5 = (v: number): number => Math.round(v * 100000) / 100000;
