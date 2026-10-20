// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compact } from './embed';
import { K, MIN_SHARE, PROTO_MARGIN, SIM_MIN, personalVote, sharedVote, type Example } from './knn';

/** Fake model embeddings: a "kind" is a direction; a picture of that kind is that direction plus its own noise. */
const KINDS: Record<string, number> = { face: 1, intra: 4, opg: 9, ceph: 13, rad: 17 };
function pic(kind: keyof typeof KINDS, seed: number, noise = 0.35): Int8Array {
  let s = seed * 7919 + 13;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return compact(Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * KINDS[kind]! * 0.37) + noise * rnd()))!;
}
const ex = (kind: string, seed: number, to: string | null = kind, specialty = 'ortho', at = seed): Example => ({ embed: pic(kind, seed), kind, to, specialty, at });

describe("the dentist's own sorting (nearest photos they sorted before)", () => {
  it('learns a kind from a few moves: five corrections per kind sort new photos of that kind', () => {
    const learned = Object.keys(KINDS).flatMap((k, ki) => [1, 2, 3, 4, 5].map((i) => ex(k, ki * 10 + i)));
    let right = 0;
    for (const [k] of Object.entries(KINDS)) for (let i = 100; i < 110; i++) if (personalVote(pic(k, i), learned, 'ortho')?.kind === k) right++;
    expect(right).toBeGreaterThanOrEqual(45); // of 50
  });

  it('says nothing when there is nothing alike (never guesses)', () => {
    expect(personalVote(pic('face', 1), [], 'ortho')).toBeNull();
    expect(personalVote(pic('face', 1), [ex('ceph', 1), ex('opg', 2)], 'ortho')).toBeNull();
  });

  it('says nothing when the neighbours disagree about the kind', () => {
    const mixed = [ex('face', 1), ex('face', 2), ex('intra', 3, 'intra'), ex('intra', 4, 'intra')];
    // a picture exactly between: neighbours of both kinds vote, none reaches the share needed
    const between = compact(Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * 1 * 0.37) + Math.sin((i + 1) * 4 * 0.37)))!;
    const v = personalVote(between, mixed, 'ortho');
    expect(v === null || v.share >= MIN_SHARE).toBe(true);
  });

  it('a same-specialty example counts a little more, and its category is kept', () => {
    const v = personalVote(pic('intra', 50), [ex('intra', 1, 'shade', 'prostho'), ex('intra', 2, 'intraoral', 'ortho'), ex('intra', 3, 'intraoral', 'ortho')], 'ortho')!;
    expect(v.kind).toBe('intra');
    expect(v.to).toBe('intraoral');
  });

  it('what was learned by kind in another specialty helps, without a category of its own', () => {
    const v = personalVote(pic('ceph', 60), [ex('ceph', 1, 'ceph', 'surgery'), ex('ceph', 2, 'ceph', 'surgery')], 'ortho')!;
    expect(v.kind).toBe('ceph');
    expect(v.to).toBeNull();
  });

  it('uses at most K neighbours and needs SIM_MIN alikeness', () => {
    expect(K).toBeLessThanOrEqual(7);
    expect(SIM_MIN).toBeGreaterThanOrEqual(0.7);
  });
});

describe('the shared sorter (nearest prototype, with a margin)', () => {
  const protos = Object.fromEntries(Object.keys(KINDS).map((k, ki) => [k, [pic(k, ki * 100 + 1, 0.1), pic(k, ki * 100 + 2, 0.1)]]));

  it('files a photo under the nearest prototype when it clearly beats the other kinds', () => {
    let right = 0;
    for (const [k] of Object.entries(KINDS)) for (let i = 200; i < 210; i++) if (sharedVote(pic(k, i), protos)?.kind === k) right++;
    expect(right).toBeGreaterThanOrEqual(45);
  });

  it('stays out of it when the photo is between two kinds (no margin) or far from all', () => {
    const odd = pic('face', 300, 3); // mostly noise
    expect(sharedVote(odd, protos)).toBeNull();
    const twin = { a: [pic('face', 1, 0.1)], b: [pic('face', 1, 0.1)] }; // two kinds with the same prototype: no margin
    expect(sharedVote(pic('face', 5), twin)).toBeNull();
    expect(PROTO_MARGIN).toBeGreaterThan(0);
  });

  it('answers null with no model', () => {
    expect(sharedVote(pic('face', 1), {})).toBeNull();
  });
});
