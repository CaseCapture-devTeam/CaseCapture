import type { CSSProperties } from 'react';
import type { FilmSet } from '../data';

/** What every scene is given. `t` is the time since its beat began (ms); `COMPLETE` (a huge number) draws the finished picture. */
export interface SceneProps {
  set: FilmSet;
  t: number;
  /** No movement between states (reduced motion, or a jump while paused): the scene simply is where it should be. */
  still: boolean;
  rtl: boolean;
}

/** The style of a piece that moves between two states (position, size, turn, visibility), or nothing when the film is still. */
export const mv = (still: boolean, ms = 500): CSSProperties =>
  still ? {} : { transitionProperty: 'transform, opacity, background-color, width', transitionDuration: `${ms}ms`, transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)' };

/** The panel most scenes sit on: a card of the app's own surface on the gradient stage. */
export const PANEL = 'absolute inset-x-[16px] top-[14px] bottom-[30px] overflow-hidden rounded-2xl bg-surface p-3 shadow-xl ring-1 ring-black/5';
