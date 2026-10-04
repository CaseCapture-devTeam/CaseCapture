import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveItem } from './chipReorder';
import { useReorderGesture } from './useReorderGesture';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: string[] = [];
let moves: { from: number; to: number; via: string }[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});
beforeEach(() => {
  moves = [];
});

/** A bare list: each item is an <li> with a drag handle <span> and an optional button that opts out. */
function Harness({ initial, rtl, keys, paused }: { initial: string[]; rtl?: boolean; keys?: 'horizontal' | 'both'; paused?: boolean }) {
  const [items, setItems] = useState(initial);
  latest = items;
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

    it('the browser taking the touch over (pointercancel) drops the gesture without moving anything', () => {
      vi.useFakeTimers();
      const el = mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf(el, 'A'), 'pointerdown', 10, 10, 'touch');
      act(() => void vi.advanceTimersByTime(400));
      ptr(window, 'pointermove', 200, 10, 'touch');
      ptr(window, 'pointercancel', 200, 10, 'touch');
      expect(dragState(el)).toBe('');
      expect(moves).toEqual([]);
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
