/**
 * Pure helpers for moving a picked chip among its siblings (drag with a mouse, long-press and drag on touch).
 * Everything here is index based, so it behaves the same in left-to-right and right-to-left layouts.
 */

/** How long a finger must rest on a chip before it is picked up. */
export const LONG_PRESS_MS = 350;
/** A finger that moves further than this (px) before the long-press fires is scrolling, not dragging. */
export const LONG_PRESS_TOLERANCE = 8;
/** A mouse must travel this far (px) with the button down before a drag begins (so a plain click stays a click). */
export const MOUSE_DRAG_THRESHOLD = 4;
/** Distance (px) from the scroller's top/bottom edge where auto-scroll kicks in, and its top speed (px per frame). */
export const EDGE_ZONE = 56;
export const EDGE_MAX_SPEED = 16;

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A copy of `list` with the item at `from` moved so it ends up at index `to` (both clamped). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const dest = Math.max(0, Math.min(next.length - 1, to));
  if (dest === from) return next;
  const [item] = next.splice(from, 1);
  next.splice(dest, 0, item!);
  return next;
}

/** Whether a mouse (or pen) press that has moved (dx, dy) px should now turn into a drag. Touch never drags this way. */
export function shouldStartDrag(pointerType: string, dx: number, dy: number): boolean {
  if (pointerType === 'touch') return false;
  return Math.hypot(dx, dy) >= MOUSE_DRAG_THRESHOLD;
}

/** Whether a finger has moved far enough, before the long-press fired, that the gesture is a scroll. */
export function cancelsLongPress(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > LONG_PRESS_TOLERANCE;
}

/**
 * Where a dragged chip would land if dropped at (x, y). `rects` are the boxes of the OTHER chips in reading (DOM) order
 * and the result is the final index of the dragged chip (0 = first, rects.length = last).
 * Rows are found from the boxes (so wrapped flex rows work); within the nearest row the chip goes before the first
 * sibling whose centre lies ahead of the pointer in reading direction (`rtl` flips that).
 */
export function indexFromPoint(rects: readonly Box[], x: number, y: number, rtl: boolean): number {
  if (rects.length === 0) return 0;
  const rows: { top: number; bottom: number; from: number; to: number }[] = [];
  rects.forEach((r, i) => {
    const row = rows[rows.length - 1];
    if (row && r.top < row.top + (row.bottom - row.top) / 2 + 0.5 && r.top < row.bottom) {
      row.to = i;
      row.top = Math.min(row.top, r.top);
      row.bottom = Math.max(row.bottom, r.bottom);
    } else rows.push({ top: r.top, bottom: r.bottom, from: i, to: i });
  });
  let best = rows[0]!;
  let bestDist = Infinity;
  for (const row of rows) {
    const d = y < row.top ? row.top - y : y > row.bottom ? y - row.bottom : 0;
    if (d < bestDist) {
      best = row;
      bestDist = d;
    }
  }
  for (let i = best.from; i <= best.to; i++) {
    const r = rects[i]!;
    const centre = (r.left + r.right) / 2;
    if (rtl ? x > centre : x < centre) return i;
  }
  return best.to + 1;
}

/** Per-frame scroll step (px, negative = up) while the pointer at `y` is near the top or bottom of the scroller. */
export function autoScrollDelta(y: number, top: number, bottom: number, edge = EDGE_ZONE, max = EDGE_MAX_SPEED): number {
  if (y < top + edge) return -Math.round(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.round(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}

/** Index a keyboard move (Alt+Arrow) would send a chip to, or null if it is already at that end. `dir`: +1 = later. */
export function keyboardTarget(from: number, dir: 1 | -1, length: number): number | null {
  const to = from + dir;
  return to < 0 || to >= length ? null : to;
}
