import type { Scene, StoryItem, StoryPhoto } from '../types';

/**
 * A scene told in BEATS. The looks that show one thing at a time (big moving words, the phone, the documentary) read every scene the same way: a headline, and one or more
 * beats, each with its words and its own pictures. A list scene (findings, plan, steps) has one beat for every row that is on; a scene with a text (the problem) or only
 * pictures (a gallery, the result) has one. Pure, no browser.
 */

export interface Beat {
  /** The beat's words (the row, the problem, the note), or ''. */
  text: string;
  /** A second line (the first step of a plan row), or ''. */
  sub: string;
  /** "29 Aug" or ''. */
  date: string;
  /** The number of the row (1..9), or 0 when the scene is not a list. */
  n: number;
  photos: StoryPhoto[];
}

export interface Beats {
  /** The scene's heading ("What we found"), or ''. */
  headline: string;
  /** The small word on a picture ("Before"), or ''. */
  badge: string;
  /** The page number of a long list ("2/3"), or ''. */
  part: string;
  beats: Beat[];
}

const on = (ps: readonly StoryPhoto[]): StoryPhoto[] => ps.filter((p) => p.on);
const rowBeat = (i: StoryItem, n: number): Beat => ({ text: i.text, sub: i.sub, date: i.date, n: n <= 9 ? n : 0, photos: on(i.photos).slice(0, 2) });

/** The beats of a scene that tells its story in words and pictures (every kind except the opening, the closing card and the wipe, which have no beats). */
export function beatsOf(s: Scene): Beats {
  switch (s.kind) {
    case 'problem':
      return { headline: s.title.on ? s.title.text : '', badge: s.badge, part: '', beats: [{ text: s.body.on ? s.body.text : '', sub: '', date: '', n: 0, photos: on(s.photos) }] };
    case 'gallery':
      return { headline: s.title.on ? s.title.text : '', badge: s.badge, part: '', beats: [{ text: s.note?.on ? s.note.text : '', sub: '', date: '', n: 0, photos: on(s.photos) }] };
    case 'after':
      return { headline: s.title.on ? s.title.text : '', badge: s.badge, part: '', beats: [{ text: '', sub: '', date: '', n: 0, photos: on(s.photos) }] };
    case 'findings':
    case 'plan':
    case 'steps': {
      const rows = s.items.filter((i) => i.on && i.text.trim());
      return { headline: s.title.on ? s.title.text : '', badge: '', part: s.kind === 'steps' ? s.part : '', beats: rows.map((r, i) => rowBeat(r, i + 1)) };
    }
    default:
      return { headline: '', badge: '', part: '', beats: [] };
  }
}

/** Which beat is on screen at local second u of a scene d long: the beats share the scene evenly. local is the second inside that beat. */
export function beatAt(count: number, u: number, d: number): { index: number; local: number; length: number } {
  if (count <= 1) return { index: 0, local: u, length: d };
  const length = d / count;
  const index = Math.min(count - 1, Math.max(0, Math.floor(u / length + 1e-9)));
  return { index, local: u - index * length, length };
}
