import type { CSSProperties } from 'react';
import type { FilmSet } from '../data';

/** What every scene is given. `t` is the time since its beat began (ms); `COMPLETE` (a huge number) draws the finished picture. */
export interface SceneProps {
  set: FilmSet;
  t: number;
  /** No movement between states (Motion set to Off, or a jump while paused): the scene simply is where it should be. */
  still: boolean;
  /** Gentle motion (a phone that asks for less motion, or Motion set to Gentle): the scene still moves, but softer and slower, with crossfades instead of slides and zooms. */
  gentle?: boolean;
  rtl: boolean;
}

/** The style of a piece that moves between two states (position, size, turn, visibility), or nothing when the film is still. Gentle: 1.6 times slower. */
export const mv = (still: boolean, ms = 500, gentle = false): CSSProperties =>
  still ? {} : { transitionProperty: 'transform, opacity, background-color, width', transitionDuration: `${gentle ? Math.round(ms * 1.6) : ms}ms`, transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)' };

/** A small rise: at most `px` (and never more than 12 px in gentle mode). */
export const rise = (gentle: boolean | undefined, px: number): number => (gentle ? Math.min(px, 12) : px);

/** A "pop in" starting size: gentle mode starts at 0.96 instead of a big zoom. */
export const popFrom = (gentle: boolean | undefined, from: number): number => (gentle ? Math.max(from, 0.96) : from);

/** The panel most scenes sit on: a card of the app's own surface on the gradient stage. */
export const PANEL = 'absolute inset-x-[16px] top-[14px] bottom-[30px] overflow-hidden rounded-2xl bg-surface p-3 shadow-xl ring-1 ring-black/5';
