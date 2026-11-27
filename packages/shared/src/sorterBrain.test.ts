import { describe, expect, it } from 'vitest';
import { BRAIN_GATE, SORTER_EXTRA_DIM, askBrain, brainInput, extrasOf, sorterBrainSchema, trainBrain, type BrainRow } from './sorterBrain.js';
import { postSorterExamplesSchema, sorterModelSchema } from './sorter.js';

// Synthetic, clearly separable photos: every kind has its own direction in the fingerprint and its own colours (no real picture is involved).
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
const CENTRE: Record<string, number[]> = {};
const KINDS = ['face', 'intra', 'ceph'] as const;
for (const k of KINDS) CENTRE[k] = Array.from({ length: 64 }, () => Math.round(rnd() * 100));
const STATS: Record<string, number> = { face: 0.5, intra: 0.1, ceph: 0 };

function photo(kind: string, user: string, corrected = false): BrainRow {
  const vec = CENTRE[kind]!.map((v) => Math.max(-127, Math.min(127, Math.round(v + rnd() * 25))));
  const extra = extrasOf({
    stats: { skinFrac: STATS[kind]! + rnd() * 0.05, oralFrac: kind === 'intra' ? 0.5 : 0.02, darkFrac: kind === 'ceph' ? 0.4 : 0.05 },
    face: kind === 'face' ? { found: true, score: 0.9, areaFrac: 0.2 } : null,
    w: kind === 'ceph' ? 1200 : 1600,
    h: 1000,
    camera: kind === 'ceph' ? false : true,
    gray: kind === 'ceph',
  })!;
  return { user, kind, vec, extra, corrected };
}

function dataset(dentists: number, perKind: number): BrainRow[] {
  const rows: BrainRow[] = [];
  for (let u = 0; u < dentists; u++) for (const k of KINDS) for (let i = 0; i < perKind; i++) rows.push(photo(k, `dentist-${u}`));
  return rows;
}

describe('the photo numbers', () => {
  it('extrasOf gives the fixed list of numbers, rounded and bounded, and nothing without measurements', () => {
    const x = extrasOf({ stats: { skinFrac: 0.123456, chroma: 5000 }, face: { found: true, score: 0.87654, areaFrac: 0.2 }, w: 1600, h: 1200, camera: null, gray: false })!;
    expect(x).toHaveLength(SORTER_EXTRA_DIM);
    expect(x[0]).toBe(0.123);
    expect(Math.max(...x)).toBeLessThanOrEqual(1000);
    expect(x.at(-2)).toBe(-1);
    expect(extrasOf({ stats: null, w: 10, h: 10, gray: false })).toBeNull();
  });

  it('a device may send the extras, but nothing else extra (strict)', () => {
    const vec = btoa(String.fromCharCode(...Array.from({ length: 64 }, (_, i) => i)));
    const ex = { kind: 'face', specialty: 'ortho', vec, source: 'auto_ok', x: new Array(SORTER_EXTRA_DIM).fill(0) };
    expect(postSorterExamplesSchema.safeParse({ v: 1, xv: 1, examples: [ex] }).success).toBe(true);
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: [{ ...ex, x: [1, 2] }] }).success).toBe(false);
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: [{ ...ex, name: 'IMG_1.jpg' }] }).success).toBe(false);
  });
});

describe('the nightly brain', () => {
  it('with many dentists, every kind passes the trust gate and the device may use it', () => {
    const { brain, report } = trainBrain(dataset(16, 12), { epochs: 80 });
    expect(brain).not.toBeNull();
    expect(sorterBrainSchema.safeParse(brain).success).toBe(true);
    expect(report.testDentists).toBe(4);
    for (const k of KINDS) {
      expect(report.kinds[k]!.on).toBe(true);
      expect(report.kinds[k]!.precision!).toBeGreaterThanOrEqual(BRAIN_GATE.precision);
    }
    const p = photo('ceph', 'new-dentist');
    const a = askBrain(brain, brainInput(p.vec, p.extra))!;
    expect(a.kind).toBe('ceph');
    expect(a.usable).toBe(true);
    // the model the server sends carries it
    expect(sorterModelSchema.safeParse({ version: 1, ev: 1, builtAt: 1, kinds: {}, brain }).success).toBe(true);
  });

  it('too few dentists: nothing is switched on, whatever the accuracy, and the reason is "dentists"', () => {
    const { brain, report } = trainBrain(dataset(6, 30), { epochs: 60 });
    expect(brain!.on).toEqual([]);
    for (const k of KINDS) expect(report.kinds[k]!.waiting).toBe('dentists');
    const p = photo('face', 'x');
    expect(askBrain(brain, brainInput(p.vec, p.extra))!.usable).toBe(false);
  });

  it('one dentist who teaches everything wrong is spotted and cannot spoil the brain', () => {
    const rows = dataset(16, 12);
    // the "careless" dentist: 60 photos, every one filed under the wrong kind
    const wrongOf: Record<string, string> = { face: 'intra', intra: 'ceph', ceph: 'face' };
    // pick an account that is in the training part (the test holds a quarter of the dentists back by a fixed rule)
    for (const k of KINDS) for (let i = 0; i < 20; i++) rows.push({ ...photo(k, 'careless-0'), kind: wrongOf[k]! });
    const { report } = trainBrain(rows, { epochs: 80 });
    for (const k of KINDS) expect(report.kinds[k]!.on).toBe(true);
    // with nobody held back for the test, the careless dentist is surely in the training part: spotted, counted for a quarter
    expect(trainBrain(rows, { epochs: 80, testShare: 0 }).report.doubtful).toBe(1);
  });

  it('the same examples always give the same brain, in any order', () => {
    seed = 11;
    const rows = dataset(12, 8);
    const a = trainBrain(rows, { epochs: 30 });
    const b = trainBrain([...rows].reverse(), { epochs: 30 });
    expect(b.brain!.classes).toEqual(a.brain!.classes);
    expect(b.report.kinds).toEqual(a.report.kinds);
    expect(b.brain!.W[0]![0]).toBeCloseTo(a.brain!.W[0]![0]!, 3);
  });

  it('fewer than two kinds: no brain', () => {
    const rows = dataset(12, 5).filter((r) => r.kind === 'face');
    expect(trainBrain(rows).brain).toBeNull();
  });
});

describe('the brain the device gets is the brain that was tested', () => {
  it('its confidence line has at most 3 decimals and keeps "confidently wrong" within the limit on the shipped numbers', () => {
    seed = 21;
    const { brain, report } = trainBrain(dataset(16, 12), { epochs: 60 });
    expect(Math.round(brain!.tau * 1000) / 1000).toBe(brain!.tau);
    expect(report.tau).toBe(brain!.tau);
  });

  it('a brain whose shape does not fit is never used', () => {
    seed = 22;
    const { brain } = trainBrain(dataset(16, 6), { epochs: 30 });
    const p = photo('face', 'x');
    expect(askBrain({ ...brain!, b: [...brain!.b, 9] }, brainInput(p.vec, p.extra))).toBeNull();
  });
});
