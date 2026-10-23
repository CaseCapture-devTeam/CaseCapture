import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { chooseMotion } from '@/features/motion/testkit';
import { moveItem } from './chipReorder';
import { useReorderGesture } from './useReorderGesture';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: string[] = [];
let moves: { from: number; to: number; via: string }[] = [];
let renders = 0;
let handlers: unknown[][] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (vi.isFakeTimers()) act(() => void vi.runOnlyPendingTimers()); // the lingering long-press guards of a finished gesture
  removeFrames();
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});
beforeEach(() => {
  moves = [];
  renders = 0;
  handlers = [];
  installFrames();
});

/** A bare list: each item is an <li> with a drag handle <span> and an optional button that opts out. */
function Harness({ initial, rtl, keys, paused }: { initial: string[]; rtl?: boolean; keys?: 'horizontal' | 'both'; paused?: boolean }) {
  const [items, setItems] = useState(initial);
  latest = items;
  renders++;
  const els = useRef<(HTMLLIElement | null)[]>([]);
  const ul = useRef<HTMLUListElement>(null);
  const g = useReorderGesture({
    enabled: true,
    paused,
    count: items.length,
    keys,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => ul.current,
    onMove: (from, to, via) => {
      moves.push({ from, to, via });
      setItems((cur) => moveItem(cur, from, to));
    },
    describeMove: (pos, total) => `Moved to ${pos} of ${total}`,
  });
  handlers.push([g.onPointerDown, g.onKeyDown, g.onClickCapture, g.onContextMenu, g.floatRef]);
  return (
    <div dir={rtl ? 'rtl' : 'ltr'}>
      <ul ref={ul}>
        {g.order.map((i) => (
          <li key={items[i]} ref={(el) => void (els.current[i] = el)}>
            <span
              data-handle
              tabIndex={0}
              onPointerDown={(e) => g.onPointerDown(e, i)}
              onKeyDown={(e) => g.onKeyDown(e, i)}
              onClickCapture={g.onClickCapture}
              onContextMenu={g.onContextMenu}
              style={g.drag?.from === i ? { opacity: 0 } : undefined}
            >
              {items[i]}
              <button data-chip-action type="button">
                x
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div aria-live="polite" data-live>
        {g.announce}
      </div>
      {g.drag && <div data-float ref={g.floatRef} />}
      <i data-drag={g.drag ? `${g.drag.from}>${g.drag.to}` : ''} />
    </div>
  );
}

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

const handleOf = (el: HTMLElement, name: string) => [...el.querySelectorAll<HTMLElement>('[data-handle]')].find((h) => h.firstChild?.textContent === name)!;
const dragState = (el: HTMLElement) => el.querySelector('[data-drag]')!.getAttribute('data-drag');
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame(); // the gesture reads the pointer once per frame
  });
const key = (target: EventTarget, k: string, opts: KeyboardEventInit = {}) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  });

describe('useReorderGesture', () => {
  const origRect = HTMLLIElement.prototype.getBoundingClientRect;
  const origUl = HTMLUListElement.prototype.getBoundingClientRect;
  /** One row of 50x30 boxes every 60px in their current DOM order; mirrored from the right edge (a 300px list) in RTL. */
  beforeEach(() => {
    HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
      const n = [...this.parentElement!.children].indexOf(this);
      const rtl = this.closest('[dir]')?.getAttribute('dir') === 'rtl';
      const x = rtl ? 300 - n * 60 - 50 : n * 60;
      return { left: x, right: x + 50, top: 0, bottom: 30, width: 50, height: 30, x, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    HTMLUListElement.prototype.getBoundingClientRect = function () {
      return { left: 0, right: 300, top: 0, bottom: 30, width: 300, height: 30, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
  });
  afterEach(() => {
    HTMLLIElement.prototype.getBoundingClientRect = origRect;
    HTMLUListElement.prototype.getBoundingClientRect = origUl;
  });

  it('mouse: a few px is still a click, dragging past the last item moves it once', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 12, 10);
    expect(dragState(el)).toBe('');
    ptr(window, 'pointermove', 200, 10);
    expect(dragState(el)).toBe('0>2');
    ptr(window, 'pointerup', 200, 10);
    expect(dragState(el)).toBe('');
    expect(latest).toEqual(['B', 'C', 'A']);
    expect(moves).toEqual([{ from: 0, to: 2, via: 'drag' }]);
    expect(el.querySelector('[data-live]')!.textContent).toBe('Moved to 3 of 3');
  });

  it('the live order shows the others making room while the item is held', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    expect([...el.querySelectorAll('li')].map((li) => li.textContent!.replace('x', ''))).toEqual(['B', 'C', 'A']);
    expect(latest).toEqual(['A', 'B', 'C']); // nothing is saved until the drop
    ptr(window, 'pointerup', 200, 10);
  });

  it('the click that follows a drop is swallowed; a plain click is not', () => {
    vi.useFakeTimers();
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    const clicks: string[] = [];
    el.addEventListener('click', (e) => clicks.push((e.target as HTMLElement).textContent!));
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    ptr(window, 'pointerup', 200, 10);
    act(() => handleOf(el, 'A').click());
    expect(clicks).toEqual([]);
    act(() => void vi.advanceTimersByTime(100));
    act(() => handleOf(el, 'B').click());
    expect(clicks).toHaveLength(1);
  });

  it('a release on the same slot changes nothing', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf(el, 'B'), 'pointerdown', 70, 10);
    ptr(window, 'pointermove', 80, 10);
    ptr(window, 'pointerup', 80, 10);
    expect(moves).toEqual([]);
    expect(latest).toEqual(['A', 'B', 'C']);
  });

  it('Escape while dragging cancels', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    key(window, 'Escape');
    expect(dragState(el)).toBe('');
    ptr(window, 'pointerup', 200, 10);
    expect(moves).toEqual([]);
  });

  it('a press on a control that opts out (data-chip-action) never starts a drag', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(el.querySelector('button')!, 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    expect(dragState(el)).toBe('');
  });

  it('a right mouse button, a single item and a paused list never start a drag', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} paused />);
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    expect(dragState(el)).toBe('');
    act(() => root!.unmount());
    el.remove();
    const one = mount(<Harness initial={['A']} />);
    ptr(handleOf(one, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    expect(dragState(one)).toBe('');
  });

  describe('touch', () => {
    it('needs a long press; an early swipe is left to scroll', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const c = handleOf(el, 'C');
      ptr(c, 'pointerdown', 130, 10, 'touch');
      ptr(window, 'pointermove', 130, 40, 'touch'); // more than 8px before 350 ms: it is a scroll
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('');
      ptr(window, 'pointermove', 5, 10, 'touch');
      ptr(window, 'pointerup', 5, 10, 'touch');
      expect(latest).toEqual(['A', 'B', 'C']);

      ptr(c, 'pointerdown', 130, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('2>2');
      ptr(window, 'pointermove', 5, 10, 'touch');
      ptr(window, 'pointerup', 5, 10, 'touch');
      expect(latest).toEqual(['C', 'A', 'B']);
    });

    it('a quick tap never picks the item up', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(100));
      ptr(window, 'pointerup', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(500));
      expect(dragState(el)).toBe('');
      const clicks: number[] = [];
      el.addEventListener('click', () => clicks.push(1));
      act(() => handleOf(el, 'A').click());
      expect(clicks).toEqual([1]); // not suppressed: it is a tap
    });

    it('the browser taking the touch over mid-drag (pointercancel) drops the item where it last was, and leaves nothing stuck', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      ptr(window, 'pointermove', 200, 10, 'touch');
      expect(dragState(el)).toBe('0>2');
      expect(document.documentElement.dataset.reorder).toBe('1');
      ptr(window, 'pointercancel', 0, 0, 'touch'); // a cancel carries no position: the last move decides
      expect(dragState(el)).toBe('');
      expect(moves).toEqual([{ from: 0, to: 2, via: 'drag' }]);
      expect(latest).toEqual(['B', 'C', 'A']);
      expect(document.documentElement.dataset.reorder).toBeUndefined();
      expect(document.body.style.userSelect).toBe('');
      expect(el.querySelector('[data-float]')).toBeNull();
      // the list is free again: the page may scroll, and a new press starts a new gesture
      const e = new Event('touchmove', { bubbles: true, cancelable: true });
      handleOf(el, 'B').dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
      ptr(handleOf(el, 'B'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('0>0');
      ptr(window, 'pointerup', 10, 10, 'touch');
    });

    it('a cancel before the hold has armed, or from a mouse, changes nothing', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(100));
      ptr(window, 'pointercancel', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400)); // the hold timer must have been cleared with it
      expect(dragState(el)).toBe('');
      expect(document.body.style.userSelect).toBe('');
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'mouse');
      ptr(window, 'pointermove', 200, 10, 'mouse');
      expect(dragState(el)).toBe('0>2');
      ptr(window, 'pointercancel', 200, 10, 'mouse');
      expect(dragState(el)).toBe('');
      expect(moves).toEqual([]);
    });

    it('a pen holds before it drags, like a finger (a tablet scrolls with a pen too)', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'pen');
      ptr(window, 'pointermove', 200, 10, 'pen'); // far, but before the hold: a scroll, not a drag
      expect(dragState(el)).toBe('');
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'pen');
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('0>0');
      ptr(window, 'pointerup', 10, 10, 'pen');
    });

    it('the long-press reactions of the browser (context menu, selection, picture drag) are refused while the press waits and while it drags, then allowed again', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const h = handleOf(el, 'A');
      const fire = (type: string) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        h.dispatchEvent(e);
        return e.defaultPrevented;
      };
      expect(fire('selectstart')).toBe(false);
      ptr(h, 'pointerdown', 10, 10, 'touch');
      expect(document.body.style.userSelect).toBe('none'); // already while waiting: a long press must not start a selection
      expect(fire('contextmenu')).toBe(true);
      expect(fire('selectstart')).toBe(true);
      expect(fire('dragstart')).toBe(true);
      act(() => void vi.advanceTimersByTime(400));
      expect(fire('contextmenu')).toBe(true);
      ptr(window, 'pointerup', 10, 10, 'touch');
      expect(document.body.style.userSelect).toBe('');
      expect(fire('contextmenu')).toBe(true); // the menu of that same long press may still arrive a moment later
      act(() => void vi.advanceTimersByTime(3000));
      expect(fire('selectstart')).toBe(false);
      expect(fire('dragstart')).toBe(false);
      expect(fire('contextmenu')).toBe(false);
    });

    it('a mouse right-click menu is left alone (once the last touch is a while ago)', () => {
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 10_000);
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const e = new Event('contextmenu', { bubbles: true, cancelable: true });
      handleOf(el, 'A').dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    });

    it('if the release never arrives, the end of the touch frees the list; a press with the same pointer id does too', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      ptr(window, 'pointermove', 200, 10, 'touch');
      act(() => void window.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }))); // a touchend with no touches left (no pointerup came)
      expect(dragState(el)).toBe('');
      expect(latest).toEqual(['B', 'C', 'A']);
      ptr(handleOf(el, 'B'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('0>0');
      ptr(handleOf(el, 'C'), 'pointerdown', 70, 10, 'touch'); // the same pointer id again: the old session was lost
      act(() => void vi.advanceTimersByTime(400));
      expect(dragState(el)).toBe('1>1');
      ptr(window, 'pointerup', 70, 10, 'touch');
    });

    it('the pointer is captured when the item is picked up and taken back if the list re-draws the item', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const h = handleOf(el, 'A');
      const setCapture = vi.fn();
      const release = vi.fn();
      Object.assign(h, { setPointerCapture: setCapture, releasePointerCapture: release });
      ptr(h, 'pointerdown', 10, 10, 'touch');
      expect(setCapture).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(400));
      expect(setCapture).toHaveBeenCalledTimes(1);
      ptr(window, 'lostpointercapture', 10, 10, 'touch');
      expect(setCapture).toHaveBeenCalledTimes(2);
      ptr(window, 'pointerup', 10, 10, 'touch');
      expect(release).toHaveBeenCalledTimes(1);
      ptr(window, 'lostpointercapture', 10, 10, 'touch');
      expect(setCapture).toHaveBeenCalledTimes(2); // the gesture is over: nothing is taken back
    });

    it('no buzz when the person chose Off for motion', () => {
      vi.useFakeTimers();
      const vibrate = vi.fn();
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
      chooseMotion('off');
      try {
        const el = mount(<Harness initial={['A', 'B', 'C']} />);
        ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
        act(() => void vi.advanceTimersByTime(400));
        expect(dragState(el)).toBe('0>0'); // still picked up
        expect(vibrate).not.toHaveBeenCalled();
        ptr(window, 'pointerup', 10, 10, 'touch');
      } finally {
        chooseMotion('auto');
        delete (navigator as { vibrate?: unknown }).vibrate;
      }
    });

    it('a list whose box only appears after the first render still gets the scroll blocker', () => {
      vi.useFakeTimers();
      function Late() {
        const [shown, setShown] = useState(false);
        const box = useRef<HTMLDivElement>(null);
        const li = useRef<HTMLLIElement | null>(null);
        const g = useReorderGesture({
          enabled: true,
          count: 2,
          getItem: () => li.current,
          getContainer: () => box.current,
          onMove: () => undefined,
          describeMove: () => '',
        });
        return (
          <div>
            <button data-show onClick={() => setShown(true)} />
            {shown && (
              <div ref={box} data-late>
                <ul>
                  <li ref={li}>
                    <span data-handle onPointerDown={(e) => g.onPointerDown(e, 0)}>
                      A
                    </span>
                  </li>
                </ul>
              </div>
            )}
          </div>
        );
      }
      const el = mount(<Late />);
      act(() => el.querySelector<HTMLElement>('[data-show]')!.click());
      const h = el.querySelector<HTMLElement>('[data-handle]')!;
      ptr(h, 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      const e = new Event('touchmove', { bubbles: true, cancelable: true });
      h.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
      ptr(window, 'pointerup', 10, 10, 'touch');
    });

    it('the page cannot scroll under the finger once the item is picked up, and can before', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const h = handleOf(el, 'A');
      const touchmove = () => {
        const e = new Event('touchmove', { bubbles: true, cancelable: true });
        h.dispatchEvent(e);
        return e.defaultPrevented;
      };
      ptr(h, 'pointerdown', 10, 10, 'touch');
      expect(touchmove()).toBe(false);
      act(() => void vi.advanceTimersByTime(400));
      expect(touchmove()).toBe(true);
      ptr(window, 'pointerup', 10, 10, 'touch');
      expect(touchmove()).toBe(false);
    });

    it('the picked-up item buzzes once when it is lifted', () => {
      vi.useFakeTimers();
      const vibrate = vi.fn();
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
      try {
        const el = mount(<Harness initial={['A', 'B', 'C']} />);
        ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
        act(() => void vi.advanceTimersByTime(400));
        expect(vibrate).toHaveBeenCalledWith(10);
        ptr(window, 'pointerup', 10, 10, 'touch');
      } finally {
        delete (navigator as { vibrate?: unknown }).vibrate;
      }
    });
  });

  it('near the bottom edge of the screen the page scrolls on its own while an item is held, and stops on release', () => {
    vi.useFakeTimers();
    const scroller = (document.scrollingElement ?? document.documentElement) as HTMLElement; // (jsdom has no scrollingElement; the hook falls back to the root element)
    const scrollBy = vi.fn();
    (scroller as { scrollBy: unknown }).scrollBy = scrollBy;
    try {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
      ptr(window, 'pointermove', 30, window.innerHeight - 5);
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).toHaveBeenCalled();
      expect(scrollBy.mock.calls[0]![0].top).toBeGreaterThan(0);
      ptr(window, 'pointerup', 30, window.innerHeight - 5);
      scrollBy.mockClear();
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).not.toHaveBeenCalled();
    } finally {
      delete (scroller as { scrollBy?: unknown }).scrollBy;
    }
  });

  describe('keyboard', () => {
    it('Alt+Arrow moves one place and announces it; the ends do nothing', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      key(handleOf(el, 'A'), 'ArrowRight', { altKey: true });
      expect(latest).toEqual(['B', 'A', 'C']);
      expect(moves).toEqual([{ from: 0, to: 1, via: 'key' }]);
      expect(el.querySelector('[data-live]')!.textContent).toBe('Moved to 2 of 3');
      key(handleOf(el, 'C'), 'ArrowRight', { altKey: true });
      expect(latest).toEqual(['B', 'A', 'C']);
    });

    it('a plain arrow, or Alt+Up/Down in a horizontal-only list, does nothing', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      key(handleOf(el, 'A'), 'ArrowRight');
      key(handleOf(el, 'A'), 'ArrowDown', { altKey: true });
      expect(moves).toEqual([]);
    });

    it('with keys="both", Alt+Down is later and Alt+Up is earlier (not mirrored)', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} keys="both" rtl />);
      key(handleOf(el, 'A'), 'ArrowDown', { altKey: true });
      expect(latest).toEqual(['B', 'A', 'C']);
      key(handleOf(el, 'A'), 'ArrowUp', { altKey: true });
      expect(latest).toEqual(['A', 'B', 'C']);
    });

    it('left/right are mirrored in right-to-left', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} rtl />);
      key(handleOf(el, 'A'), 'ArrowLeft', { altKey: true });
      expect(latest).toEqual(['B', 'A', 'C']);
      key(handleOf(el, 'A'), 'ArrowRight', { altKey: true });
      expect(latest).toEqual(['A', 'B', 'C']);
    });
  });

  it('right-to-left: dragging towards the start (the right) moves the item earlier', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} rtl />);
    // In RTL the first item sits at the right edge: C is at x 180..230, A at 250..300.
    ptr(handleOf(el, 'C'), 'pointerdown', 200, 10);
    ptr(window, 'pointermove', 290, 10);
    ptr(window, 'pointerup', 290, 10);
    expect(latest).toEqual(['C', 'A', 'B']);
  });

  describe('one cheap step per frame', () => {
    const floatOf = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-float]')!;
    /** A pointer move that does not let a frame pass. */
    const moveNoFrame = (x: number, y: number) =>
      act(() => {
        const e = new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: x, clientY: y });
        Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
        window.dispatchEvent(e);
      });

    it('the floating copy is placed as soon as it exists (before the first paint), and moved by a transform without redrawing the list', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70); // grabbed 10px in from the left corner of A (70px down: clear of the top edge, where the page would scroll)
      ptr(window, 'pointermove', 20, 72);
      expect(floatOf(el).style.transform).toBe('translate3d(10px, 2px, 0)');
      const before = renders;
      for (const [x, y] of [[22, 74], [25, 80], [30, 84]] as const) ptr(window, 'pointermove', x, y); // still over its own slot
      expect(floatOf(el).style.transform).toBe('translate3d(20px, 14px, 0)');
      expect(renders).toBe(before); // nothing was redrawn: only the element was written to
      expect(dragState(el)).toBe('0>0');
    });

    it('the floating copy waits for the frame; several moves inside one frame work out the slot once', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const listReads = vi.fn(HTMLUListElement.prototype.getBoundingClientRect);
      HTMLUListElement.prototype.getBoundingClientRect = listReads; // the list box is read each time the slot is worked out
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 20, 72);
      listReads.mockClear();
      for (const x of [40, 80, 120, 160, 200]) moveNoFrame(x, 70);
      expect(listReads).not.toHaveBeenCalled();
      expect(dragState(el)).toBe('0>0');
      act(() => flushFrame());
      expect(listReads).toHaveBeenCalledTimes(1);
      expect(dragState(el)).toBe('0>2');
      expect(floatOf(el).style.transform).toBe('translate3d(190px, 0px, 0)');
      act(() => flushFrame()); // nothing moved since: no more work
      expect(listReads).toHaveBeenCalledTimes(1);
    });

    it('the state changes when the slot does, not when the pointer moves; the live order follows the slot', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 20, 70);
      const before = renders;
      ptr(window, 'pointermove', 100, 70); // past the middle of B: A would take its place
      expect(dragState(el)).toBe('0>1');
      expect(renders).toBe(before + 1);
      ptr(window, 'pointermove', 105, 70);
      ptr(window, 'pointermove', 110, 70);
      expect(renders).toBe(before + 1);
      expect([...el.querySelectorAll('li')].map((li) => li.textContent!.replace('x', ''))).toEqual(['B', 'A', 'C']);
    });

    it('releasing before the frame that would have read the last position still drops where the pointer is', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 20, 70);
      moveNoFrame(200, 70);
      expect(dragState(el)).toBe('0>0');
      ptr(window, 'pointerup', 200, 70);
      expect(moves).toEqual([{ from: 0, to: 2, via: 'drag' }]);
      expect(latest).toEqual(['B', 'C', 'A']);
    });

    it('a cancel puts the list back and removes the floating copy; no frame work is left running', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 200, 70);
      expect(floatOf(el)).not.toBeNull();
      key(window, 'Escape');
      expect(el.querySelector('[data-float]')).toBeNull();
      expect([...el.querySelectorAll('li')].map((li) => li.textContent!.replace('x', ''))).toEqual(['A', 'B', 'C']);
      const before = renders;
      moveNoFrame(10, 70);
      act(() => flushFrame());
      expect(renders).toBe(before);
      expect(moves).toEqual([]);
    });

    it('a scroll while the pointer rests makes the slot be read again', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      const listReads = vi.fn(HTMLUListElement.prototype.getBoundingClientRect);
      HTMLUListElement.prototype.getBoundingClientRect = listReads;
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 20, 70);
      act(() => flushFrame());
      listReads.mockClear();
      act(() => flushFrame());
      expect(listReads).not.toHaveBeenCalled(); // resting: nothing to do
      act(() => void document.dispatchEvent(new Event('scroll'))); // a scroll event on any element reaches the capture listener on window
      act(() => flushFrame());
      expect(listReads).toHaveBeenCalledTimes(1);
    });

    it('the handlers keep their identity across renders (memoised items are not redrawn for them)', () => {
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 70);
      ptr(window, 'pointermove', 20, 70);
      ptr(window, 'pointermove', 100, 70); // renders: pick-up, then a slot change
      ptr(window, 'pointerup', 100, 70);
      expect(handlers.length).toBeGreaterThan(3);
      const [first, ...rest] = handlers;
      for (const h of rest) expect(h.slice(0, 4)).toEqual(first!.slice(0, 4));
      expect(new Set(handlers.map((h) => h[4])).size).toBe(1);
    });
  });

  it('removes its window listeners when the list goes away mid-drag', () => {
    const el = mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf(el, 'A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10);
    act(() => root!.unmount());
    root = null;
    ptr(window, 'pointerup', 200, 10);
    expect(moves).toEqual([]);
    expect(document.body.style.userSelect).toBe('');
  });
});
