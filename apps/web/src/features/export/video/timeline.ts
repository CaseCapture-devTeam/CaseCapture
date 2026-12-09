import type { Scene, Storyboard } from './types';

/**
 * THE TIMELINE: the film as a pure function of a frame number. The film is drawn on a fixed clock, 30 frames for every second: frame `i` is the picture at exactly
 * `i / 30` seconds, however long the computer took to make the one before it. Nothing here reads a clock or a canvas, so the same storyboard always gives the same frame
 * times and the same `frameAt` for each of them, and the recorders (WebCodecs or the browser's MediaRecorder) can be tested against it.
 */

export const FPS = 30;

/** Frames in a film of this length. */
export const frameCount = (duration: number, fps = FPS): number => Math.max(1, Math.round(duration * fps));

/**
 * The closing card is held for this long AFTER the last second of the film, so the file never ends on a black frame: a player that stops the picture a moment before the sound
 * (or a gallery that shows the frame after the last one) still shows the closing card. The film's length (what the dentist is told) does not include it.
 */
export const TAIL_HOLD_S = 0.3;

/** Frames in the FILE: the film plus the held closing card. */
export const filmFrameCount = (duration: number, fps = FPS): number => frameCount(duration, fps) + Math.round(TAIL_HOLD_S * fps);

/** The time of frame `i` in seconds. */
export const frameTime = (i: number, fps = FPS): number => i / fps;

/**
 * The time of frame `i` in whole microseconds (what a video encoder wants). Each frame is rounded from its exact place, so no error piles up over a long film, and the
 * gap from a frame to the next is 33333 or 33334 microseconds.
 */
export const frameTimestampUs = (i: number, fps = FPS): number => Math.round((i * 1_000_000) / fps);

/** How long frame `i` lasts, in microseconds (up to the next frame's time). */
export const frameDurationUs = (i: number, fps = FPS): number => frameTimestampUs(i + 1, fps) - frameTimestampUs(i, fps);

/** All the frame times of a film, in seconds. */
export function frameTimes(duration: number, fps = FPS): number[] {
  return Array.from({ length: frameCount(duration, fps) }, (_, i) => frameTime(i, fps));
}

/** Snap a time to the frame grid (a scene starts on a frame, never between two). */
export const snapToFrame = (t: number, fps = FPS): number => Math.round(t * fps) / fps;


/** A scene is in the film when it is switched on AND has something left to show (a list whose rows are all off, a gallery whose pictures are all off, is skipped). */
export function hasContent(s: Scene): boolean {
  if (!s.on) return false;
  const rows = (items: readonly { on: boolean; text: string }[]) => items.some((i) => i.on && i.text.trim());
  switch (s.kind) {
    case 'intro':
    case 'card':
      return true;
    case 'hello':
      return s.seconds > 0;
    case 'cast':
      return s.patient.on || s.dentist.on;
    case 'problem':
      return (s.body.on && !!s.body.text.trim()) || s.photos.some((p) => p.on);
    case 'findings':
    case 'plan':
    case 'steps':
      return rows(s.items);
    case 'gallery':
    case 'after':
    case 'toothPhotos':
      return s.photos.some((p) => p.on);
    case 'tooth':
      return [s.title, s.tag, s.problem, s.treatment, s.why].some((t) => t.on && !!t.text.trim());
    case 'wipe':
      return s.before.on && s.after.on;
  }
}

/** The scenes that are in the film, in order. */
export const playable = (sb: Pick<Storyboard, 'scenes'>): Scene[] => sb.scenes.filter(hasContent);

/** What is on screen at one moment. */
export interface Frame {
  /** The moment, clamped to the film. */
  t: number;
  /** The scene on screen (its index in `Storyboard.scenes`), the later one while two meet. */
  index: number;
  /** Seconds since that scene began. */
  u: number;
  /** The length of that scene. */
  d: number;
  /** While the scene before it is still giving way: that scene (frozen at its last picture) and how far along the hand-over is, 0..1. */
  from: { index: number; k: number } | null;
}

/**
 * What is on screen at second `t`. `transition` is how long a scene takes to take over from the one before it (the look decides; 0 = a hard cut). The scene before is
 * shown as it was at its very end, so its motion has already settled and only the new scene moves.
 */
export function frameAt(sb: Pick<Storyboard, 'scenes' | 'duration'>, t: number, transition = 0): Frame {
  const time = Math.min(Math.max(0, t), sb.duration);
  const on = sb.scenes.map((s, index) => ({ s, index })).filter((x) => hasContent(x.s));
  if (on.length === 0) return { t: time, index: 0, u: 0, d: 0, from: null };
  let at = 0;
  // a hair of room, so a time that is a frame boundary in exact arithmetic lands on the new scene whatever the rounding
  for (let i = 0; i < on.length; i++) if (time >= on[i]!.s.start - 1e-9) at = i;
  const cur = on[at]!;
  const u = Math.max(0, time - cur.s.start);
  const d = cur.s.end - cur.s.start;
  const from = at > 0 && transition > 0 && u < transition ? { index: on[at - 1]!.index, k: Math.min(1, u / transition) } : null;
  return { t: time, index: cur.index, u, d, from };
}
