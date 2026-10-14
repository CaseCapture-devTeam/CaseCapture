import { BEATS } from './beats';

/** Where the film is: which beat, and how long into it (ms). */
export interface FilmPos {
  index: number;
  t: number;
}

export const START: FilmPos = { index: 0, t: 0 };

export const lastIndex = BEATS.length - 1;
export const isLast = (p: FilmPos): boolean => p.index >= lastIndex;

/**
 * Move the clock forward by `dt` ms. At the end of a beat the next one begins (the leftover time carries over); the last beat stays where it is.
 * `hold` stops the film at the end of the first beat (the pictures of the story are not ready yet): it waits there instead of starting a beat with nothing to show.
 */
export function advance(p: FilmPos, dt: number, hold = false): FilmPos {
  let { index, t } = p;
  t += dt;
  for (;;) {
    const ms = BEATS[index]!.ms;
    if (ms === 0 || t < ms) break;
    if (index === 0 && hold) return { index, t: ms };
    if (index >= lastIndex) break;
    t -= ms;
    index += 1;
  }
  // the last beat has no length: its clock stays at its start
  return { index, t: BEATS[index]!.ms === 0 ? 0 : t };
}

/** A beat number from outside (a tap on a segment, a saved value): a whole number inside the film, else the first beat. */
export function clampIndex(i: number): number {
  return Number.isFinite(i) ? Math.min(lastIndex, Math.max(0, Math.trunc(i))) : 0;
}

/** 0..1 of the beat that has run (the last beat counts as full). */
export function fillOf(p: FilmPos, i: number): number {
  if (i < p.index) return 1;
  if (i > p.index) return 0;
  const ms = BEATS[i]!.ms;
  return ms === 0 ? 1 : Math.min(1, Math.max(0, p.t / ms));
}

/** The time a scene is drawn at when it should show its finished picture (a paused jump, reduced motion). */
export const COMPLETE = Number.MAX_SAFE_INTEGER;
