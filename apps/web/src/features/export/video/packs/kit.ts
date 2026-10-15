import type { EaseSet } from '../ease';
import type { Rect } from '../fit';
import type { Metrics } from '../layout';
import type { StyleColors, ResolvedStyle } from '../style';
import type { TextLayout } from '../text';
import type { Frame } from '../timeline';
import type { Scene, Storyboard, StoryPhoto } from '../types';
import type { Assets, Bitmap } from '../draw';

/**
 * THE DRAWING KIT a look can borrow from. The standard renderer (`draw.ts`) hands the same small tools it draws its own scenes with to a "pack": a look that tells the
 * story another way (big moving words, a journey map, a phone, a documentary) draws its scenes with them, so a picture is still fitted whole in its frame, the words
 * still come in either language right to left, and every frame is still a pure function of the second. Type-only: no code here.
 */

export type SceneKind = Scene['kind'];
export type Draw<K extends SceneKind> = (s: Extract<Scene, { kind: K }>, u: number, d: number) => void;
export type Reveal = 'words' | 'pop' | 'fade' | 'plain';

export interface WordsOptions {
  x: number;
  y: number;
  w: number;
  size: number;
  weight?: number;
  family?: string;
  font?: string;
  color: string;
  lh?: number;
  align?: 'start' | 'center';
  u: number;
  start: number;
  per?: number;
  alpha?: number;
  mode?: Reveal;
}

export interface FrameOpts {
  a?: number;
  s?: number;
  r?: number;
  dx?: number;
  dy?: number;
  ken?: number;
  glint?: number;
  caption?: string;
}

export interface FitResult {
  size: number;
  lh: number;
  font: string;
  lay: TextLayout;
}

export interface DrawKit {
  sb: Storyboard;
  W: number;
  H: number;
  rtl: boolean;
  tall: boolean;
  wide: boolean;
  M: Metrics;
  S: ResolvedStyle;
  col: StyleColors;
  E: EaseSet;
  assets: Assets;
  /** The 2D context everything is drawn on right now (the film's canvas, or a layer while two scenes meet). */
  readonly cx: CanvasRenderingContext2D;
  /** The standard drawing of each kind of scene. */
  base: { [K in SceneKind]: Draw<K> };
  titleFont: (size: number) => string;
  bodyFont: (size: number, weight?: number) => string;
  measure: (font: string, s: string) => number;
  layout: (text: string, font: string, size: number, maxW: number, lh: number, align: 'start' | 'center') => TextLayout;
  fit: (text: string, font: (size: number) => string, sizes: readonly number[], maxW: number, maxLines: number, lhK?: number, align?: 'start' | 'center') => FitResult;
  words: (text: string, o: WordsOptions) => number;
  pill: (label: string, x: number, y: number, o: { bg: string; fg: string; size: number; a?: number; s?: number; border?: string; abs?: boolean; box?: number }) => number;
  card: (x: number, y: number, w: number, h: number, o?: { a?: number; s?: number; r?: number; dx?: number; dy?: number; strength?: number }) => () => void;
  rr: (x: number, y: number, w: number, h: number, r: number) => void;
  flip: (r: Rect) => Rect;
  bx: (x: number, w: number) => number;
  photoFrame: (p: StoryPhoto, f: Rect, o?: FrameOpts) => void;
  photoContent: (bm: Bitmap | undefined, aspect: number, w: number, h: number, r: number, ken: number) => void;
  aspectOfPhoto: (p: StoryPhoto) => number;
  badge: (label: string, f: Rect, size: number, o: { bg: string; fg: string; a?: number; s?: number }) => void;
  logo: (cx: number, cy: number, size: number, a: number, s: number, rot?: number) => void;
  sprite: (key: string, w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) => CanvasImageSource;
  mixHex: (a: string, b: string, t: number) => string;
  toothPath: Path2D | null;
  /** Fill the frame with the look's plain background colour. */
  fillBg: () => void;
}

/** What a look can change: the drawing of some kinds of scene, a layer over the finished frame, and whether the thin progress line at the bottom is its own business. */
export interface Pack {
  scenes?: { [K in SceneKind]?: Draw<K> };
  overlay?: (f: Frame) => void;
  /** The pack draws its own progress; the standard line at the bottom is left out. */
  ownProgress?: boolean;
}
export type PackFactory = (k: DrawKit) => Pack;
