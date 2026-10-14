/** The easing the film is moved with. Pure numbers, no browser. */
export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const outCubic = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3);
export const outQuad = (x: number): number => 1 - (1 - clamp01(x)) * (1 - clamp01(x));
export const outQuint = (x: number): number => 1 - Math.pow(1 - clamp01(x), 5);
/** A springy ease: it overshoots a little and settles. */
export const outBack = (x: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  const k = clamp01(x);
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
/** A softer spring (a style that wants calm motion still lands with a tiny settle). */
export const outSoftBack = (x: number): number => {
  const c1 = 0.6;
  const c3 = c1 + 1;
  const k = clamp01(x);
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
export const inOut = (x: number): number => {
  const k = clamp01(x);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
/** Slow in, slow out, gentler than `inOut` (a camera move that starts and stops without anyone noticing). */
export const smoother = (x: number): number => {
  const k = clamp01(x);
  return k * k * k * (k * (k * 6 - 15) + 10);
};

/** The three feels a style can ask for. */
export type EasingKind = 'smooth' | 'snappy' | 'gentle';

export interface EaseSet {
  /** 0..1 between the local seconds `a` and `b`, eased out. */
  seg: (u: number, a: number, b: number) => number;
  /** The same with a small overshoot (springy). */
  segBack: (u: number, a: number, b: number) => number;
  /** A transition's progress (0..1 in, eased). */
  move: (k: number) => number;
}

const SETS: Record<EasingKind, { out: (x: number) => number; back: (x: number) => number; move: (x: number) => number }> = {
  smooth: { out: outCubic, back: outBack, move: inOut },
  snappy: { out: outQuint, back: outBack, move: outQuint },
  gentle: { out: outQuad, back: outSoftBack, move: smoother },
};

export function easeSet(kind: EasingKind): EaseSet {
  const s = SETS[kind];
  return {
    seg: (u, a, b) => s.out((u - a) / (b - a)),
    segBack: (u, a, b) => s.back((u - a) / (b - a)),
    move: s.move,
  };
}

/** 0..1 between the local seconds `a` and `b`, eased out. */
export const seg = (u: number, a: number, b: number): number => outCubic((u - a) / (b - a));
/** The same with a small overshoot (springy). */
export const segBack = (u: number, a: number, b: number): number => outBack((u - a) / (b - a));
