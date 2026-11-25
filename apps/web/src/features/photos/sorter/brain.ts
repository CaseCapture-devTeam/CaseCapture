/**
 * The photo sorter's small BRAIN: a trained softmax model (see scripts/train-sorter.mjs) over the photo's fingerprint, the sorter's measurements, the face check and the frame's
 * shape. It is a few kilobytes of numbers shipped with the app (`brain.json`), written only when it passed the trust gate on cases it never saw. With no brain file the app sorts
 * exactly as before. It answers only above its own confidence line; below it the photo waits for the dentist (one tap).
 */
import type { ImageStats } from '../classifier';
import type { FaceEvidence } from '../classifier';
import { STAT_NAMES } from './trainingData.stats';

interface BrainFile {
  version: number;
  classes: string[];
  tau: number;
  mean: number[];
  std: number[];
  W: number[][];
  b: number[];
}

// the brain file is optional: until the first one passes the trust gate there is none, and nothing changes
const found = import.meta.glob<BrainFile>('./brain.json', { eager: true, import: 'default' });
const BRAIN: BrainFile | null = (Object.values(found)[0] as BrainFile | undefined) ?? null;

export const hasBrain = (): boolean => !!BRAIN;
/** The kinds the shipped brain knows (empty without a brain). */
export const brainKinds = (): readonly string[] => BRAIN?.classes ?? [];

export interface BrainInput {
  embed: Int8Array;
  stats: ImageStats;
  face?: FaceEvidence | null;
  w: number;
  h: number;
  camera?: boolean | null;
  gray: boolean;
}

/** The features in the trainer's order (see train-sorter.mjs `featuresOf`). */
export function brainFeatures(x: BrainInput): number[] {
  const f = x.face;
  return [
    ...Array.from(x.embed, (v) => v / 127),
    ...STAT_NAMES.map((k) => Math.round(((x.stats[k] as number | undefined) ?? 0) * 1000) / 1000),
    f?.found ? 1 : 0,
    f?.score ?? 0,
    f?.areaFrac ?? 0,
    f?.sideways ? 1 : 0,
    Math.log(Math.max(0.05, x.w / (x.h || 1))),
    x.camera === true ? 1 : x.camera === false ? 0 : -1,
    x.gray ? 1 : 0,
  ];
}

/** What the brain says: the kind and how sure; `sure` = above its confidence line. Null when there is no brain or the input does not fit it. */
export function askBrain(x: BrainInput, brain: BrainFile | null = BRAIN): { kind: string; conf: number; sure: boolean } | null {
  if (!brain) return null;
  const v = brainFeatures(x);
  if (v.length !== brain.mean.length) return null;
  const z = brain.W.map((w, k) => w.reduce((s, wd, d) => s + wd * ((v[d]! - brain.mean[d]!) / (brain.std[d] || 1)), brain.b[k]!));
  const m = Math.max(...z);
  const e = z.map((t) => Math.exp(t - m));
  const sum = e.reduce((a, t) => a + t, 0);
  let best = 0;
  for (let k = 1; k < e.length; k++) if (e[k]! > e[best]!) best = k;
  const conf = e[best]! / sum;
  return { kind: brain.classes[best]!, conf, sure: conf >= brain.tau };
}
