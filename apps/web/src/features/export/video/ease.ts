/** The easing the film is moved with. Pure numbers, no browser. */
export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const outCubic = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3);
/** A springy ease: it overshoots a little and settles. */
export const outBack = (x: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  const k = clamp01(x);
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
export const inOut = (x: number): number => {
  const k = clamp01(x);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
/** 0..1 between the local seconds `a` and `b`, eased out. */
export const seg = (u: number, a: number, b: number): number => outCubic((u - a) / (b - a));
/** The same with a small overshoot (springy). */
export const segBack = (u: number, a: number, b: number): number => outBack((u - a) / (b - a));
