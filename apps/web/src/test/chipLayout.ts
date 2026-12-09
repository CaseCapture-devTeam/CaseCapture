/**
 * Test-only model of the picked-chip list while one chip is held: a flex-wrap list (gap 6, chips 30 tall), the held chip's
 * placeholder sitting at some slot, the others re-laid out around it. It lets the tests ask the questions jsdom cannot
 * (jsdom has no layout): "is the slot the pointer maps to stable once the list has re-flowed under it?", "does a press
 * that never moves change anything?", "can every slot be reached?".
 *
 * One `update()` of ChipInput is `slotAt`: the boxes come from the layout with the placeholder at `to`, and the answer is
 * the next `to`. Following it at a fixed pointer (`settle`) is what a finger that rests, or jitters by a pixel, does.
 */
import { indexFromPoint, moveItem, resolveSlot, type Box, type Rest } from '@/ui/chipReorder';

export const CHIP_H = 30;
export const GAP = 6;

/** Boxes of chips with these widths, in this order, in a wrapping list `listWidth` wide (mirrored for right-to-left). */
export function wrapLayout(widths: readonly number[], listWidth: number, rtl: boolean): Box[] {
  const out: Box[] = [];
  let x = 0;
  let row = 0;
  for (const raw of widths) {
    const w = Math.min(raw, listWidth);
    if (x > 0 && x + w > listWidth) {
      x = 0;
      row += 1;
    }
    const top = row * (CHIP_H + GAP);
    out.push(rtl ? { left: listWidth - x - w, right: listWidth - x, top, bottom: top + CHIP_H } : { left: x, right: x + w, top, bottom: top + CHIP_H });
    x += w + GAP;
  }
  return out;
}

export interface Sim {
  widths: readonly number[];
  listWidth: number;
  rtl: boolean;
  /** Index (in the original order) of the chip being held. */
  held: number;
}

/** What indexFromPoint is given when the held chip's placeholder is at one slot. */
export interface Scene {
  others: Box[];
  self: Box;
}

/** One scene per slot the placeholder can be in. */
export function scenes(sim: Sim): Scene[] {
  const range = sim.widths.map((_, i) => i);
  return range.map((_, to) => {
    const order = moveItem(range, sim.held, to);
    const boxes = wrapLayout(order.map((k) => sim.widths[k]!), sim.listWidth, sim.rtl);
    const at = order.indexOf(sim.held);
    return { others: boxes.filter((_, n) => n !== at), self: boxes[at]! };
  });
}

/** The slot ChipInput's update() picks for a pointer at (x, y) while the placeholder sits in `scene`. */
export function slotAt(sim: Sim, scene: Scene, x: number, y: number): number {
  return indexFromPoint(scene.others, x, y, sim.rtl, scene.self, sim.listWidth, GAP);
}

/** Keep calling update() at a pointer that does not move. The slot it comes to rest on, or null when it never does. */
export function settle(sim: Sim, all: readonly Scene[], from: number, x: number, y: number): number | null {
  const seen = new Set<number>();
  let at = from;
  while (!seen.has(at)) {
    seen.add(at);
    const next = slotAt(sim, all[at]!, x, y);
    if (next === at) return at;
    at = next;
  }
  return null;
}

/**
 * Feed ChipInput's update() a series of pointer events, the placeholder starting at slot `from`: the rule (`slotAt`), then
 * the rest guard (`resolveSlot`), then the list re-flows around the new slot. Returns the final slot, how often it changed and
 * the slot after each event (so the answer for the first n events of a series is `slots[n - 1]`, without feeding it again).
 */
export function feed(
  sim: Sim,
  all: readonly Scene[],
  from: number,
  events: readonly { x: number; y: number }[],
): { slot: number; changes: number; slots: number[] } {
  let slot = from;
  let rest: Rest | null = null;
  let changes = 0;
  const slots: number[] = [];
  for (const e of events) {
    const next = resolveSlot(slot, slotAt(sim, all[slot]!, e.x, e.y), e, rest);
    if (next.slot !== slot) changes += 1;
    slot = next.slot;
    rest = next.rest;
    slots.push(slot);
  }
  return { slot, changes, slots };
}

/** True when, at this pointer, some placeholder position makes update() flip between slots for ever. */
export function oscillates(sim: Sim, all: readonly Scene[], x: number, y: number): boolean {
  return all.some((_, from) => settle(sim, all, from, x, y) === null);
}

/** Pointer positions covering the list and a margin around it. */
export function pointerGrid(sim: Sim, stepX = 10, stepY = 3, margin = 24): { x: number; y: number }[] {
  const rows = Math.max(...scenes(sim).map((s) => Math.max(s.self.bottom, ...s.others.map((b) => b.bottom))));
  const pts: { x: number; y: number }[] = [];
  for (let x = -margin; x <= sim.listWidth + margin; x += stepX) for (let y = -margin; y <= rows + margin; y += stepY) pts.push({ x, y });
  return pts;
}

/** Slots the placeholder can be carried to from where it starts, by moving the pointer anywhere. */
export function reachableSlots(sim: Sim, all: readonly Scene[], pts: readonly { x: number; y: number }[]): Set<number> {
  const seen = new Set<number>([sim.held]);
  const queue = [sim.held];
  while (queue.length) {
    const at = queue.pop()!;
    for (const p of pts) {
      const next = slotAt(sim, all[at]!, p.x, p.y);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/** Small deterministic random numbers (mulberry32), so a "random" survey is the same on every run and every machine. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
