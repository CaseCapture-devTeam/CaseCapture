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

/** A finger, or a pen: both scroll a page by dragging on it, so both must hold before they drag an item (a mouse does not scroll by dragging). */
export function isTouchLike(pointerType: string): boolean {
  return pointerType === 'touch' || pointerType === 'pen';
}

/** Whether a mouse press that has moved (dx, dy) px should now turn into a drag. A finger or a pen never drags this way (it holds first). */
export function shouldStartDrag(pointerType: string, dx: number, dy: number): boolean {
  if (isTouchLike(pointerType)) return false;
  return Math.hypot(dx, dy) >= MOUSE_DRAG_THRESHOLD;
}

/** Whether a finger has moved far enough, before the long-press fired, that the gesture is a scroll. */
export function cancelsLongPress(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > LONG_PRESS_TOLERANCE;
}

/** Whether two boxes share some vertical extent (touching edges do not count). */
function overlapsVertically(a: Box, b: { top: number; bottom: number }): boolean {
  return a.top < b.bottom && a.bottom > b.top;
}

/** Distance (px) from `y` to the vertical span [top, bottom]; 0 when `y` is inside it. */
function gapTo(y: number, top: number, bottom: number): number {
  return y < top ? top - y : y > bottom ? y - bottom : 0;
}

/**
 * Where a dragged chip would land if dropped at (x, y). `rects` are the boxes of the OTHER chips in reading (DOM) order
 * and the result is the final index of the dragged chip (0 = first, rects.length = last).
 * Rows are found from the boxes (so wrapped flex rows work); within the nearest row the chip goes before the first
 * sibling whose centre lies ahead of the pointer in reading direction (`rtl` flips that).
 *
 * `self` is the dragged chip's own box (its placeholder in the list), `width` the width of the list and `gap` the space
 * between two chips on a row (the list's column gap; missing or unreadable counts as none). They fix narrow
 * screens, where a long chip fills a whole row, so a straight vertical drag never changes the "slot inside the row" and
 * the last slot cannot be reached. The placeholder moves with the answer and the other chips re-flow around it, so each
 * rule below is chosen from the chip widths and the pointer, never from where the placeholder happens to sit right now;
 * otherwise a pointer that merely rests flips between two slots. Do not simplify the rules one at a time.
 * 1. The placeholder alone on its row, and that row nearer to the pointer than any other row: keep its slot. Pressing a
 *    chip and not moving is therefore never a move, and a pointer above, below or between rows does not flicker.
 * 2. The pointer below the last row while the placeholder sits below every other row: the end.
 * 3. The nearest row holds a single chip, the placeholder is not on that row, and the dragged chip cannot fit beside that
 *    chip (the two widths AND the gap between them against `width`: 140 + 198 is under a 340px list but 140 + 6 + 198 is
 *    not, so those two are stacked): the vertical middle of that row decides (above it: before the chip, below it: after
 *    it), whatever x is. When it could fit beside it, x decides: the placeholder may well end up on that row.
 * Otherwise x decides. A single-chip row the placeholder shares keeps the x rule too: with chips A, B on one row and A
 * dragged, B is the only other chip, and a y rule there would reorder a chip that was only pressed in its lower half.
 * `width` missing or 0: the horizontal extent of the boxes stands in. Without `self` the function behaves exactly as it
 * always did (including for a pointer below the last row).
 */
export function indexFromPoint(rects: readonly Box[], x: number, y: number, rtl: boolean, self?: Box, width?: number, gap?: number): number {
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
    const d = gapTo(y, row.top, row.bottom);
    if (d < bestDist) {
      best = row;
      bestDist = d;
    }
  }
  if (self) {
    if (!rows.some((row) => overlapsVertically(self, row))) {
      // 1. Alone on its row, and that row is the nearest one: stay.
      if (gapTo(y, self.top, self.bottom) <= bestDist) {
        let above = 0;
        for (const row of rows) if (row.top < self.top) above = row.to + 1;
        return above;
      }
      // 2. Alone and below every other row: a pointer below the last row means the end.
      if (self.top >= rows[rows.length - 1]!.bottom && y > rows[rows.length - 1]!.bottom) return rects.length;
    }
    // 3. A lone chip the dragged chip cannot sit beside is a stacked row: its vertical middle decides.
    if (best.from === best.to && !overlapsVertically(self, best)) {
      const only = rects[best.from]!;
      const room = width && width > 0 ? width : Math.max(self.right, ...rects.map((r) => r.right)) - Math.min(self.left, ...rects.map((r) => r.left));
      const between = gap && gap > 0 ? gap : 0; // also false for NaN
      if (only.right - only.left + between + (self.right - self.left) > room) return y < (best.top + best.bottom) / 2 ? best.from : best.from + 1;
    }
  }
  for (let i = best.from; i <= best.to; i++) {
    const r = rects[i]!;
    const centre = (r.left + r.right) / 2;
    if (rtl ? x > centre : x < centre) return i;
  }
  return best.to + 1;
}

/** Pointer travel (px), measured inside the list, that counts as moving on; within it the pointer is resting. */
export const REST_RADIUS = 4;

/** Where the pointer was when the drop slot last changed, and every slot tried while it has stayed there. */
export interface Rest {
  x: number;
  y: number;
  tried: readonly number[];
}

/**
 * Settles the drop slot for a pointer that rests. The rule in `indexFromPoint` can still disagree with itself when
 * moving the placeholder re-flows chips AFTER it so that they land under the pointer (a chip that now fits on the row
 * above, say): slot a says "b", the list re-flows, slot b says "a", and a finger that merely rests or trembles by a
 * pixel makes the chip flip between two places on every move event. So while the pointer stays within REST_RADIUS of
 * where the slot last changed, a slot already tried there is not taken again; a chain a -> b -> c still goes through,
 * every move to a new slot is still allowed, and moving on (or scrolling the list under the pointer) starts afresh.
 * `at` must be measured inside the list (viewport position minus the list's top-left corner), so that scrolling counts as
 * movement. Returns the slot to use and the memory to hand back on the next move.
 */
export function resolveSlot(slot: number, proposed: number, at: { x: number; y: number }, rest: Rest | null): { slot: number; rest: Rest | null } {
  if (rest && Math.hypot(at.x - rest.x, at.y - rest.y) < REST_RADIUS) {
    if (proposed === slot || rest.tried.includes(proposed)) return { slot, rest };
    return { slot: proposed, rest: { x: rest.x, y: rest.y, tried: [...rest.tried, proposed] } };
  }
  if (proposed === slot) return { slot, rest: null };
  return { slot: proposed, rest: { x: at.x, y: at.y, tried: [slot, proposed] } };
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
