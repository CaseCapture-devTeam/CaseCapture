import { DIM, encodeVec } from '../services/sorterModel.js';

/** A fingerprint of a "kind": a direction plus the example's own noise, as text (64 numbers in base 64). */
const DIR: Record<string, number> = { face: 1, intra: 4, opg: 9, ceph: 13, rad: 17, during: 21, final: 25, profile: 29 };

export function vec(kind: string, seed: number, noise = 0.3): string {
  let s = seed * 7919 + 13;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return encodeVec(Array.from({ length: DIM }, (_, i) => Math.sin((i + 1) * DIR[kind]! * 0.37) + noise * rnd()));
}
