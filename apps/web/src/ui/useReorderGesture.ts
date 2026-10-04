import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { isCoarsePointer } from '@/lib/hooks';
import { applyScrollDelta, findScrollParent } from './scrollStable';
import { LONG_PRESS_MS, autoScrollDelta, cancelsLongPress, indexFromPoint, keyboardTarget, moveItem, resolveSlot, shouldStartDrag, type Rest } from './chipReorder';

/**
 * The hold-and-drag gesture for putting the items of a list (picked chips, photo tiles) in a new order. It renders nothing:
 * the list gives it its item elements and container, and gets back the handlers to put on each item, the live order to
 * draw (the other items make room where the dragged one would land) and the picked-up item's size, so the list can draw
 * the floating copy and the placeholder itself. The maths (rows, slots, resting pointer, edge scroll) is `chipReorder.ts`.
 *
 *  - Mouse: dragging starts after a few px (a plain click stays a click).
 *  - Touch: hold ~350 ms, then drag; moving earlier means the finger is scrolling the page, so the gesture is dropped.
 *  - Escape cancels; a release over the item's own slot changes nothing.
 *  - Alt+Arrow moves the focused item one place (mirrored for the horizontal arrows in right-to-left), with a spoken line.
 *
 * Speed. A drag must cost one cheap step per screen frame and nothing more, or it is jerky on a phone:
 *  - The floating copy is never moved through React. The list puts `floatRef` on it (styled `position: fixed; left: 0; top: 0;
 *    will-change: transform`) and the hook writes `transform: translate3d(x, y, 0)` to it. The ref callback places it before the
 *    first paint, so it never flashes at 0,0. Any lift scale belongs on an inner wrapper: a scale on the same box is applied
 *    around its centre, which would shift the copy away from the pointer by a few percent of its distance from the corner.
 *  - `pointermove` only records where the pointer is. Once per animation frame the loop moves the copy, applies the edge
 *    auto-scroll and, only if the pointer moved or something scrolled since the last frame, works out the target slot.
 *  - React state (`drag`) changes only on pick-up, when the target slot changes, and on drop or cancel.
 *  - The handlers are stable across renders (they only use refs and state setters), so memoised items are not redrawn for them.
 */

/**
 * What the list needs to draw the picked-up item: its size and where the pointer was grabbing it, in viewport px.
 * `x` and `y` are the pointer at the LAST STATE CHANGE (pick-up or slot change), not the live pointer: the live position of the
 * floating copy is written straight to its element (see `floatRef`), so nothing may depend on these updating while the pointer moves.
 */
export interface ReorderDragView {
  from: number;
  to: number;
  x: number;
  y: number;
  offX: number;
  offY: number;
  w: number;
  h: number;
}

export interface ReorderOptions {
  /** Reordering is on at all (this also registers the touch scroll blocker, once). */
  enabled: boolean;
  /** Reordering is on but nothing can be picked up right now (an item is being edited). */
  paused?: boolean;
  /** How many items the list has. */
  count: number;
  /** The element of item `i`, in the list's CURRENT (stored) order. */
  getItem: (i: number) => HTMLElement | null;
  /** The list element the items sit in (its width, column gap, direction and scroll parent are read from it). */
  getContainer: () => HTMLElement | null;
  /** The element that carries the touch scroll blocker. It must be mounted from the start; defaults to the container. */
  getBox?: () => HTMLElement | null;
  /** The item at `from` was moved to `to` (by a drop or by the keyboard). */
  onMove: (from: number, to: number, via: 'drag' | 'key') => void;
  /** The line a screen reader hears after a move, e.g. "Moved to position 2 of 6". */
  describeMove: (position: number, total: number) => string;
  /** Presses that start on a match of this selector (buttons, text boxes...) never start a drag. */
  skip?: string;
  /** Which Alt+Arrow keys move an item: the left/right pair (default) or the up/down pair too. */
  keys?: 'horizontal' | 'both';
}

interface Session {
  id: number;
  type: string;
  x0: number;
  y0: number;
  px: number;
  py: number;
  i: number;
  to: number;
  /** Where the pointer was when `to` last changed (see resolveSlot). */
  rest: Rest | null;
  active: boolean;
  /** The pointer moved since the floating copy was last placed. */
  moved: boolean;
  /** The pointer moved or a scroller scrolled since the target slot was last worked out. */
  stale: boolean;
  timer: number | undefined;
  raf: number | undefined;
  offX: number;
  offY: number;
  w: number;
  h: number;
  finish: (drop: boolean) => void;
}

export const REORDER_SKIP = '[data-chip-action],input';

export const isRtlAt = (el: Element | null) => {
  if (typeof getComputedStyle === 'function' && el && getComputedStyle(el).direction === 'rtl') return true;
  return (el?.closest('[dir]') ?? document.documentElement).getAttribute('dir') === 'rtl';
};

/** The space (px) between two items on one row of the list: its column gap, or 0 when the browser reports none. */
const columnGapOf = (el: Element | null) => (typeof getComputedStyle === 'function' && el ? Number.parseFloat(getComputedStyle(el).columnGap) || 0 : 0);

/** Put the floating copy under the pointer: a transform only, so the browser composites it without touching layout. */
const placeFloat = (el: HTMLElement | null, s: Pick<Session, 'px' | 'py' | 'offX' | 'offY'>) => {
  if (el) el.style.transform = `translate3d(${s.px - s.offX}px, ${s.py - s.offY}px, 0)`;
};

export function useReorderGesture(options: ReorderOptions) {
  const [drag, setDrag] = useState<ReorderDragView | null>(null);
  const [announce, setAnnounce] = useState('');
  const session = useRef<Session | null>(null);
  const floatEl = useRef<HTMLElement | null>(null);
  const suppressClick = useRef(false);
  const opts = useRef(options);
  opts.current = options;
  const { enabled } = options;

  useEffect(() => () => session.current?.finish(false), []);

  // While an item is being dragged by touch, the page must not scroll under the finger. The blocker is registered ONCE,
  // up front, on a box that is always mounted, and not when the long press fires: iOS Safari decides at touchstart whether a
  // touch can still be cancelled, so a touchmove listener added later (a window listener inside activate(), as this used to
  // be) is ignored, the page scrolls, pointercancel ends the drag, and dragging straight down does nothing. It must be a
  // native listener with { passive: false } (React's onTouchMove is passive), and it only cancels once the drag is active,
  // so a quick swipe that starts on an item (touch-pan-y) still scrolls the page. Do not "simplify" this back to a late listener.
  useEffect(() => {
    const box = (opts.current.getBox ?? opts.current.getContainer)();
    if (!enabled || !box) return;
    const blockScroll = (e: TouchEvent) => {
      if (session.current?.active && e.cancelable) e.preventDefault();
    };
    box.addEventListener('touchmove', blockScroll, { passive: false });
    return () => box.removeEventListener('touchmove', blockScroll);
  }, [enabled]);

  /** Put on the floating copy (`position: fixed; left: 0; top: 0; will-change: transform`): the hook moves it, React never does. */
  const floatRef = useCallback((el: HTMLElement | null) => {
    floatEl.current = el;
    // Runs while React commits the copy, before the browser paints it: the first position is right, never 0,0.
    if (el && session.current?.active) placeFloat(el, session.current);
  }, []);

  /** Mouse: drag after a few px. Touch: hold ~350 ms (a swipe before that still scrolls), then drag. */
  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>, i: number) => {
    const o = opts.current;
    if (!o.enabled || o.paused || session.current || o.count < 2) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest(o.skip ?? REORDER_SKIP)) return;
    const box = o.getItem(i)?.getBoundingClientRect();
    if (!box) return;
    const rtl = isRtlAt(o.getContainer());
    const count = o.count;
    const range = Array.from({ length: count }, (_, k) => k);
    const s: Session = {
      id: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, px: e.clientX, py: e.clientY,
      i, to: i, rest: null, active: false, moved: false, stale: false, timer: undefined, raf: undefined,
      offX: e.clientX - box.left, offY: e.clientY - box.top, w: box.width, h: box.height, finish: () => undefined,
    };
    session.current = s;
    let scroller: HTMLElement | null = null;

    /** Work out where the item would land now. Returns whether the target slot changed (the list must then be redrawn). */
    const settle = () => {
      s.stale = false;
      const others = moveItem(range, s.i, s.to).filter((k) => k !== s.i);
      const rects = others.flatMap((k) => opts.current.getItem(k)?.getBoundingClientRect() ?? []);
      // The dragged item's own placeholder, the list's width and the gap between items tell indexFromPoint which rows the
      // item could share (two items fit one row only with the gap between them counted).
      const container = opts.current.getContainer();
      const list = container?.getBoundingClientRect();
      const proposed = indexFromPoint(rects, s.px, s.py, rtl, opts.current.getItem(s.i)?.getBoundingClientRect(), list?.width, columnGapOf(container));
      // A pointer that rests must not make the item flip between two places as the list re-flows (see resolveSlot).
      const settled = resolveSlot(s.to, proposed, { x: s.px - (list?.left ?? 0), y: s.py - (list?.top ?? 0) }, s.rest);
      s.rest = settled.rest;
      const changed = settled.slot !== s.to;
      s.to = settled.slot;
      return changed;
    };
    const publish = () => setDrag({ from: s.i, to: s.to, x: s.px, y: s.py, offX: s.offX, offY: s.offY, w: s.w, h: s.h });
    /** One step per animation frame: the copy follows the pointer, the edge scrolls the list, the slot is only re-read when needed. */
    const tick = () => {
      if (session.current !== s || !s.active) return;
      if (s.moved) {
        s.moved = false;
        placeFloat(floatEl.current, s);
      }
      const doc = !scroller || scroller === document.scrollingElement || scroller === document.documentElement;
      const r = doc ? null : scroller!.getBoundingClientRect();
      const d = autoScrollDelta(s.py, r ? r.top : 0, r ? r.bottom : window.innerHeight);
      if (d && scroller) {
        // Only a list that really moved needs its slot read again: a pointer held in the edge zone of a list that is already at its end scrolls nothing.
        const was = scroller.scrollTop;
        applyScrollDelta(scroller, d);
        if (scroller.scrollTop !== was) s.stale = true;
      }
      if (s.stale && settle()) publish();
      s.raf = requestAnimationFrame(tick);
    };
    /** Something scrolled (the wheel, a trackpad, the edge scroll): the items moved under a resting pointer. */
    const onScroll = () => {
      s.stale = true;
    };
    const activate = () => {
      s.active = true;
      window.clearTimeout(s.timer);
      if (s.type === 'touch') navigator.vibrate?.(10);
      document.body.style.userSelect = 'none';
      window.getSelection()?.removeAllRanges();
      scroller = findScrollParent(opts.current.getContainer());
      settle();
      publish();
      window.addEventListener('scroll', onScroll, { capture: true, passive: true });
      s.raf = requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== s.id) return;
      s.px = ev.clientX;
      s.py = ev.clientY;
      if (s.active) {
        // Only note where the pointer is: the frame loop does the work, once per frame.
        ev.preventDefault();
        s.moved = true;
        s.stale = true;
      } else if (s.type === 'touch') {
        if (cancelsLongPress(s.px - s.x0, s.py - s.y0)) s.finish(false); // it is a scroll
      } else if (shouldStartDrag(s.type, s.px - s.x0, s.py - s.y0)) activate();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === s.id) s.finish(true);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === s.id) s.finish(false);
    };
    const onEsc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') s.finish(false);
    };
    s.finish = (drop) => {
      window.clearTimeout(s.timer);
      if (s.raf !== undefined) cancelAnimationFrame(s.raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onEsc);
      window.removeEventListener('scroll', onScroll, { capture: true });
      document.body.style.userSelect = '';
      if (session.current === s) session.current = null;
      if (!s.active) return;
      if (drop && s.stale) settle(); // the release can come before the frame that would have read the last pointer position
      s.active = false;
      suppressClick.current = true; // the click that follows the release must not count as a tap on the item
      window.setTimeout(() => (suppressClick.current = false), 60);
      setDrag(null);
      if (drop && s.to !== s.i) {
        opts.current.onMove(s.i, s.to, 'drag');
        setAnnounce(opts.current.describeMove(s.to + 1, count));
      }
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onEsc);
    if (s.type === 'touch') s.timer = window.setTimeout(activate, LONG_PRESS_MS);
  }, []);

  /** Alt+Arrow moves the focused item one place in reading order (the left/right pair is mirrored in right-to-left). */
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>, i: number) => {
    const o = opts.current;
    const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    const vertical = o.keys === 'both' && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
    if (!o.enabled || !e.altKey || !(horizontal || vertical) || (e.target as HTMLElement).tagName === 'INPUT') return;
    e.preventDefault();
    const dir = horizontal ? ((e.key === 'ArrowRight') !== isRtlAt(o.getContainer()) ? 1 : -1) : e.key === 'ArrowDown' ? 1 : -1;
    const to = keyboardTarget(i, dir, o.count);
    if (to === null) return;
    o.onMove(i, to, 'key');
    setAnnounce(o.describeMove(to + 1, o.count));
  }, []);

  /** Put on each item: swallows the click that follows a drop, so a drop never counts as a tap. */
  const onClickCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    if (suppressClick.current) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, []);
  /** Put on each item: a long press on a touch screen must not open the browser's context menu. */
  const onContextMenu = useCallback((e: MouseEvent<HTMLElement>) => {
    if (isCoarsePointer()) e.preventDefault();
  }, []);

  /** Indexes of the items in display order: while one is dragged, the others make room where it would land. */
  const { count } = options;
  const from = drag?.from;
  const to = drag?.to;
  const order = useMemo(() => {
    const list = Array.from({ length: count }, (_, i) => i);
    return from === undefined || to === undefined ? list : moveItem(list, from, to);
  }, [count, from, to]);

  return { drag, order, announce, floatRef, onPointerDown, onKeyDown, onClickCapture, onContextMenu };
}
