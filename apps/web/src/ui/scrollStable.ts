/**
 * Scroll anchoring for lists that grow or shrink above something the finger is on (iOS Safari has no native scroll
 * anchoring). Measure the anchor's top before a change and after it, then scroll by the difference so it stays put.
 */

/** How far to scroll so an element that moved from `before` to `after` (viewport tops) appears not to have moved. */
export function scrollDelta(before: number | null | undefined, after: number, opts: { min?: number; max?: number } = {}): number {
  const { min = 1, max = 800 } = opts;
  if (before == null || !Number.isFinite(before) || !Number.isFinite(after)) return 0;
  const d = after - before;
  if (Math.abs(d) < min) return 0; // sub-pixel noise
  if (Math.abs(d) > max) return 0; // a page-level jump (step change, route change): not ours to compensate
  return Math.round(d);
}

const SCROLLABLE = /(auto|scroll|overlay)/;

/** The nearest ancestor that scrolls vertically, else the document scroller. */
export function findScrollParent(el: Element | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    if (p === document.body || p === document.documentElement) break;
    const { overflowY } = getComputedStyle(p);
    if (SCROLLABLE.test(overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** Scroll `scroller` by `delta` px without animation. Returns whether anything was scrolled. */
export function applyScrollDelta(scroller: HTMLElement | null, delta: number): boolean {
  if (!scroller || !delta) return false;
  if (typeof scroller.scrollBy === 'function') scroller.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
  else scroller.scrollTop += delta;
  return true;
}

/**
 * Keep a ranked list in the order it first appeared in: entries already placed keep their slot (with their latest data),
 * newly appearing ones go at the end. Entries that disappeared are dropped. Matching is case-insensitive on `value`.
 */
export function stableOrder<T extends { value: string }>(ranked: readonly T[], order: readonly string[] | null): T[] {
  if (!order) return [...ranked];
  const byKey = new Map(ranked.map((s) => [s.value.toLowerCase(), s]));
  const known = new Set(order);
  return [...order.flatMap((k) => byKey.get(k) ?? []), ...ranked.filter((s) => !known.has(s.value.toLowerCase()))];
}
