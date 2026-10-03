/**
 * Pure geometry of the crop step: a rectangle in the PICTURE's own pixels (origin top-left, y down) that is moved, resized and
 * nudged inside the picture, plus the mapping between screen pixels and picture pixels. The picture is physical (never mirrored),
 * so nothing here knows about reading direction.
 */
import type { Rect } from '@/features/reader/raster';

export type { Rect };

export interface Size {
  w: number;
  h: number;
}

/** Where the picture is on screen (a DOMRect-like box in client pixels). */
export interface View {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export const isArrowKey = (k: string): k is ArrowKey => k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown';

/** How far a keyboard step moves the frame, in SCREEN pixels. */
export const NUDGE_SCREEN_PX = 8;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The smallest side the frame may have (picture pixels): about 6% of the picture, never less than 16 and never more than the picture. */
export function minSide(size: Size): number {
  const m = Math.round(Math.min(size.w, size.h) * 0.06);
  return Math.max(1, Math.min(clamp(m, 16, 80), size.w, size.h));
}

/** Keep a rectangle inside the picture and at least `min` on both sides. */
export function clampRect(r: Rect, size: Size, min: number = minSide(size)): Rect {
  const w = clamp(r.w, Math.min(min, size.w), size.w);
  const h = clamp(r.h, Math.min(min, size.h), size.h);
  return { x: clamp(r.x, 0, size.w - w), y: clamp(r.y, 0, size.h - h), w, h };
}

/** Slide the frame, keeping its size and staying inside the picture. */
export function moveRect(r: Rect, dx: number, dy: number, size: Size): Rect {
  return { ...r, x: clamp(r.x + dx, 0, size.w - r.w), y: clamp(r.y + dy, 0, size.h - r.h) };
}

/** Drag one handle by (dx, dy): only the edges that handle touches move; the opposite edges stay, the minimum size is kept. */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, size: Size, min: number = minSide(size)): Rect {
  const m = Math.min(min, size.w, size.h);
  let left = r.x;
  let top = r.y;
  let right = r.x + r.w;
  let bottom = r.y + r.h;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - m);
  if (handle.includes('e')) right = clamp(right + dx, left + m, size.w);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - m);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + m, size.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

const ARROW: Record<ArrowKey, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * One key press on the frame or on one of its handles. `step` is in picture pixels (see `nudgeStep`).
 *  - on the frame: an arrow moves it; Shift + arrow resizes it from the bottom-right corner (right/down grows, left/up shrinks);
 *  - on a handle: an arrow moves that handle (so it resizes the frame), Shift makes the step four times bigger.
 * Arrows are physical (ArrowLeft always goes towards the left of the picture, also in right-to-left languages).
 */
export function nudgeRect(r: Rect, key: ArrowKey, opts: { handle?: Handle | null; shift?: boolean; step: number }, size: Size, min: number = minSide(size)): Rect {
  const [ux, uy] = ARROW[key];
  const { handle, shift = false, step } = opts;
  if (handle) {
    const k = shift ? step * 4 : step;
    return resizeRect(r, handle, ux * k, uy * k, size, min);
  }
  if (shift) return resizeRect(r, 'se', ux * step, uy * step, size, min);
  return moveRect(r, ux * step, uy * step, size);
}

/** Picture pixels per screen pixel (how far a drag of one pixel moves the frame). */
export function pictureScale(view: View, size: Size): number {
  return view.width > 0 ? size.w / view.width : 1;
}

/** The size of a keyboard step in picture pixels: `NUDGE_SCREEN_PX` on screen, whatever the zoom. */
export function nudgeStep(view: View, size: Size): number {
  return Math.max(1, Math.round(NUDGE_SCREEN_PX * pictureScale(view, size)));
}

/** A point on screen (client pixels) to the picture's pixels, clamped to the picture. */
export function toPicturePoint(client: { x: number; y: number }, view: View, size: Size): { x: number; y: number } {
  const sx = view.width > 0 ? size.w / view.width : 1;
  const sy = view.height > 0 ? size.h / view.height : 1;
  return { x: clamp((client.x - view.left) * sx, 0, size.w), y: clamp((client.y - view.top) * sy, 0, size.h) };
}

/** A rectangle in the picture's pixels to client pixels. */
export function toScreenRect(r: Rect, view: View, size: Size): Rect {
  const sx = size.w > 0 ? view.width / size.w : 1;
  const sy = size.h > 0 ? view.height / size.h : 1;
  return { x: view.left + r.x * sx, y: view.top + r.y * sy, w: r.w * sx, h: r.h * sy };
}

/** A rectangle as percentages of the picture (for absolute positioning that follows the picture's displayed size). */
export function toPercent(r: Rect, size: Size): { left: number; top: number; width: number; height: number } {
  return { left: (r.x / size.w) * 100, top: (r.y / size.h) * 100, width: (r.w / size.w) * 100, height: (r.h / size.h) * 100 };
}

/** Where a handle sits on a rectangle (picture pixels). */
export function handlePoint(r: Rect, handle: Handle): { x: number; y: number } {
  const x = handle.includes('w') ? r.x : handle.includes('e') ? r.x + r.w : r.x + r.w / 2;
  const y = handle.includes('n') ? r.y : handle.includes('s') ? r.y + r.h : r.y + r.h / 2;
  return { x, y };
}

/** Grow a rectangle by a fraction of its own size on every side (inside the picture). */
export function padRect(r: Rect, size: Size, fraction = 0.04): Rect {
  const px = r.w * fraction;
  const py = r.h * fraction;
  const x = clamp(r.x - px, 0, size.w);
  const y = clamp(r.y - py, 0, size.h);
  return { x, y, w: clamp(r.w + 2 * px, 1, size.w - x), h: clamp(r.h + 2 * py, 1, size.h - y) };
}

/** Whole pixels, for the reader. */
export function roundRect(r: Rect): Rect {
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
}

/** The frame the crop step starts with: the table the survey found (a little padded), else the whole picture. */
export function initialRect(box: Rect | null | undefined, size: Size): Rect {
  const whole = { x: 0, y: 0, w: size.w, h: size.h };
  if (!box || box.w <= 0 || box.h <= 0) return whole;
  return clampRect(padRect(box, size), size);
}
