import { describe, expect, it } from 'vitest';
import { DIM, MODEL_KINDS, buildModel, decodeVec, encodeVec, kmeans, nearestKind, type ExampleRow, type Point } from './sorterModel.js';

/** A fingerprint of a "kind": a direction plus the example's own noise, as text. */
const KIND_DIR: Record<string, number> = { face: 1, intra: 4, opg: 9, ceph: 13, rad: 17 };
function vec(kind: string, seed: number, noise = 0.3): string {
  let s = seed * 7919 + 13;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return encodeVec(Array.from({ length: DIM }, (_, i) => Math.sin((i + 1) * KIND_DIR[kind]! * 0.37) + noise * rnd()));
}
const rows = (perKind: number, source = 'corrected'): ExampleRow[] => MODEL_KINDS.flatMap((k) => Array.from({ length: perKind }, (_, i) => ({ kind: k, vec: vec(k, i + 1), source })));

describe('the shared model: fingerprints as text', () => {
  it('round-trips 64 numbers and refuses anything else', () => {
    const v = vec('face', 1);
    expect(decodeVec(v)).toHaveLength(DIM);
    expect(encodeVec(decodeVec(v)!)).toBe(v);
    expect(decodeVec('short')).toBeNull();
    expect(decodeVec('A'.repeat(88))).toBeNull();
  });
});

describe('k-means (the prototypes)', () => {
  const pts = (kind: string, n: number): Point[] => Array.from({ length: n }, (_, i) => ({ v: Float64Array.from(decodeVec(vec(kind, i + 1))!), w: 1 })).map((p) => ({ ...p, v: p.v.map((x) => x / Math.hypot(...p.v)) }));

  it('is deterministic: the same points and seed give the same centres, bit for bit', () => {
    const a = kmeans(pts('face', 40), 4, 7);
    const b = kmeans(pts('face', 40), 4, 7);
    expect(a.map((c) => [...c])).toEqual(b.map((c) => [...c]));
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBeLessThanOrEqual(4);
  });

  it('gives unit-length centres and never more than k', () => {
    for (const c of kmeans(pts('intra', 30), 8, 3)) expect(Math.hypot(...c)).toBeCloseTo(1, 6);
    expect(kmeans(pts('intra', 3), 8, 3).length).toBeLessThanOrEqual(3);
    expect(kmeans([], 8, 1)).toEqual([]);
  });

  it('drops a centre that holds too little weight', () => {
    const lone = pts('face', 1);
    expect(kmeans(lone, 4, 1, 2)).toEqual([]);
  });
});

describe('building the model', () => {
  it('builds prototypes for a kind only once it has enough examples, and never for during / final / profile', () => {
    const few = buildModel(rows(5));
    expect(Object.keys(few.kinds)).toEqual([]);
    const enough = buildModel([...rows(40), ...MODEL_KINDS.map((_, i) => ({ kind: 'final', vec: vec('face', 100 + i), source: 'corrected' }))]);
    expect(Object.keys(enough.kinds).sort()).toEqual([...MODEL_KINDS].sort());
    expect(enough.kinds['final']).toBeUndefined();
    for (const k of Object.values(enough.kinds)) {
      expect(k.protos.length).toBeGreaterThan(0);
      expect(k.protos.length).toBeLessThanOrEqual(8);
      expect(k.protos.every((p) => decodeVec(p) !== null)).toBe(true);
    }
  });

  it('is the same model whatever order the database lists the examples in', () => {
    const a = buildModel(rows(30));
    const b = buildModel([...rows(30)].reverse());
    expect(JSON.stringify(a.kinds)).toBe(JSON.stringify(b.kinds));
  });

  it('measures itself on examples it was NOT built from, and does well on clean kinds', () => {
    const m = buildModel(rows(80));
    expect(m.stats.heldOut).toBeGreaterThan(40);
    expect(m.stats.answered).toBeGreaterThan(m.stats.heldOut * 0.8);
    expect(m.stats.correct).toBeGreaterThanOrEqual(m.stats.answered * 0.95);
    expect(Object.values(m.stats.examples).reduce((a, b) => a + b, 0)).toBe(80 * MODEL_KINDS.length);
  });

  it('the nearest prototype answers with the right kind for a new picture, and says nothing for noise', () => {
    const m = buildModel(rows(60));
    const protos = Object.fromEntries(Object.entries(m.kinds).map(([k, v]) => [k, v.protos.map((p) => Float64Array.from(decodeVec(p)!).map((x, _, a) => x / Math.hypot(...a)))]));
    for (const k of MODEL_KINDS) {
      const v = Float64Array.from(decodeVec(vec(k, 999))!);
      expect(nearestKind(v.map((x) => x / Math.hypot(...v)), protos)).toBe(k);
    }
    const noise = Float64Array.from(decodeVec(vec('face', 5, 6))!);
    expect(nearestKind(noise.map((x) => x / Math.hypot(...noise)), protos)).toBeNull();
  });

  it('skips rows that are not 64 numbers instead of failing', () => {
    const m = buildModel([...rows(30), { kind: 'face', vec: 'garbage', source: 'corrected' }]);
    expect(m.kinds['face']).toBeDefined();
  });
});
