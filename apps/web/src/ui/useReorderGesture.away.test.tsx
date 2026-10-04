import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { moveItem } from './chipReorder';
import { useReorderGesture, type AwayRoute } from './useReorderGesture';

/**
 * The optional `away` part of the gesture: places outside the list an item can be dropped. The list under test is a bare row of
 * three 50x30 boxes (60px apart); `route` is under the test's control.
 */
type Hit = { where: string };
let root: Root | null = null;
let host: HTMLElement | null = null;
let moves: { from: number; to: number }[] = [];
let calls: string[] = [];
let route: (x: number, y: number) => AwayRoute<Hit> = () => ({ kind: 'here' });
let routeCalls = 0;
let held = false;
let cover = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const origLi = HTMLLIElement.prototype.getBoundingClientRect;
const origUl = HTMLUListElement.prototype.getBoundingClientRect;
beforeEach(() => {
  moves = [];
  calls = [];
  routeCalls = 0;
  held = false;
  cover = 0;
  route = () => ({ kind: 'here' });
  installFrames();
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
    const n = [...this.parentElement!.children].indexOf(this);
    return { left: n * 60, right: n * 60 + 50, top: 0, bottom: 30, width: 50, height: 30, x: n * 60, y: 0, toJSON: () => ({}) } as DOMRect;
  };
  HTMLUListElement.prototype.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 30, width: 300, height: 30, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
});
afterEach(async () => {
  removeFrames();
  HTMLLIElement.prototype.getBoundingClientRect = origLi;
  HTMLUListElement.prototype.getBoundingClientRect = origUl;
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  await new Promise((r) => setTimeout(r, 70)); // a drop on an outside target swallows clicks for 60 ms (on the window): let that pass before the next test
});

function Harness({ initial, withAway = true }: { initial: string[]; withAway?: boolean }) {
  const [items, setItems] = useState(initial);
  const els = useRef<(HTMLLIElement | null)[]>([]);
  const ul = useRef<HTMLUListElement>(null);
  const g = useReorderGesture<Hit>({
    enabled: true,
    count: items.length,
    getItem: (i) => els.current[i] ?? null,
    getContainer: () => ul.current,
    onMove: (from, to) => {
      moves.push({ from, to });
      setItems((cur) => moveItem(cur, from, to));
    },
    describeMove: (pos, total) => `Moved to ${pos} of ${total}`,
    away: withAway
      ? {
          begin: (from, size) => calls.push(`begin ${from} ${size.w}x${size.h}`),
          route: (x, y) => {
            routeCalls++;
            return route(x, y);
          },
          hover: () => held,
          cover: () => cover,
          end: () => calls.push('end'),
          drop: (from, hit) => calls.push(`drop ${from} ${hit.where}`),
        }
      : undefined,
  });
  return (
    <div>
      <ul ref={ul}>
        {g.order.map((i) => (
          <li key={items[i]} ref={(el) => void (els.current[i] = el)}>
            <span data-handle onPointerDown={(e) => g.onPointerDown(e, i)} onClickCapture={g.onClickCapture}>
              {items[i]}
            </span>
          </li>
        ))}
      </ul>
      <div data-live aria-live="polite">
        {g.announce}
      </div>
      {g.drag && <div data-float ref={g.floatRef} />}
      <i data-drag={g.drag ? `${g.drag.from}>${g.drag.to}${g.drag.away ? ' away' : ''}` : ''} />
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
const handleOf = (name: string) => [...host!.querySelectorAll<HTMLElement>('[data-handle]')].find((h) => h.textContent === name)!;
const dragState = () => host!.querySelector('[data-drag]')!.getAttribute('data-drag');
const shown = () => [...host!.querySelectorAll('li')].map((li) => li.textContent);
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
const away = (where = 'X', vacate = true): AwayRoute<Hit> => ({ kind: 'away', hit: { where }, vacate });

describe('useReorderGesture: dropping outside the list', () => {
  it('is told when the drag starts, with the item and its size, and asks where the pointer is', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 12, 10);
    expect(calls).toEqual([]); // 2px: still a click
    ptr(window, 'pointermove', 30, 10);
    expect(calls).toEqual(['begin 0 50x30']);
    expect(routeCalls).toBeGreaterThan(0);
    ptr(window, 'pointerup', 30, 10);
  });

  it('over an outside target the item leaves the list (the view says so, the order stays), and a release drops it there, not in the list', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    expect(dragState()).toBe('0>0');
    route = () => away('Z');
    ptr(window, 'pointermove', 200, 400);
    expect(dragState()).toBe('0>0 away');
    expect(shown()).toEqual(['A', 'B', 'C']); // the element stays mounted (a touch drag needs it); the list decides how to hide it
    ptr(window, 'pointerup', 200, 400);
    expect(dragState()).toBe('');
    expect(moves).toEqual([]);
    expect(calls).toEqual(['begin 0 50x30', 'end', 'drop 0 Z']);
    expect(host!.querySelector('[data-live]')!.textContent).toBe(''); // the owner of the outside target does the announcing
  });

  it('an outside target that does not take the item out keeps its slot (vacate: false) and still takes the drop', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('B'), 'pointerdown', 70, 10);
    ptr(window, 'pointermove', 90, 10);
    route = () => away('chip', false);
    ptr(window, 'pointermove', 100, 400);
    expect(dragState()).toBe('1>1');
    ptr(window, 'pointerup', 100, 400);
    expect(calls).toContain('drop 1 chip');
  });

  it('over nothing the item goes back to its own place and a release does nothing at all', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 200, 10); // over the list: the slot moves
    expect(dragState()).toBe('0>2');
    route = () => ({ kind: 'nowhere' });
    ptr(window, 'pointermove', 200, 500);
    expect(dragState()).toBe('0>0');
    expect(shown()).toEqual(['A', 'B', 'C']);
    ptr(window, 'pointerup', 200, 500);
    expect(moves).toEqual([]);
    expect(calls).toEqual(['begin 0 50x30', 'end']);
  });

  it('coming back over the list reads the slot again and a release reorders as it always did', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    route = () => away();
    ptr(window, 'pointermove', 200, 400);
    expect(dragState()).toBe('0>0 away');
    route = () => ({ kind: 'here' });
    ptr(window, 'pointermove', 200, 10);
    expect(dragState()).toBe('0>2');
    expect(shown()).toEqual(['B', 'C', 'A']);
    ptr(window, 'pointerup', 200, 10);
    expect(moves).toEqual([{ from: 0, to: 2 }]);
    expect(calls).toEqual(['begin 0 50x30', 'end']);
    expect(host!.querySelector('[data-live]')!.textContent).toBe('Moved to 3 of 3');
  });

  it('the click that follows a drop on an outside target is swallowed wherever it lands, for a moment only', () => {
    vi.useFakeTimers();
    mount(<Harness initial={['A', 'B', 'C']} />);
    const clicks: string[] = [];
    document.body.addEventListener('click', (e) => clicks.push((e.target as HTMLElement).tagName));
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    route = () => away('Z');
    ptr(window, 'pointermove', 200, 400);
    ptr(window, 'pointerup', 200, 400);
    act(() => handleOf('B').click()); // some other element: the browser may aim the click at it
    expect(clicks).toEqual([]);
    act(() => void vi.advanceTimersByTime(100));
    act(() => handleOf('B').click());
    expect(clicks).toEqual(['SPAN']);
  });

  it('Escape over an outside target cancels: nothing is dropped, and the owner is told it is over', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    route = () => away();
    ptr(window, 'pointermove', 200, 400);
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(dragState()).toBe('');
    ptr(window, 'pointerup', 200, 400);
    expect(calls).toEqual(['begin 0 50x30', 'end']);
  });

  it('a pointercancel (the browser took the touch) cancels too', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    route = () => away();
    ptr(window, 'pointermove', 200, 400);
    ptr(window, 'pointercancel', 200, 400);
    expect(calls).toEqual(['begin 0 50x30', 'end']);
  });

  it('a list with outside targets can be dragged from with a single item; a list without cannot', () => {
    mount(<Harness initial={['A']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    expect(dragState()).toBe('0>0');
    route = () => away('Z');
    ptr(window, 'pointermove', 200, 400);
    ptr(window, 'pointerup', 200, 400);
    expect(calls).toContain('drop 0 Z');
    act(() => root!.unmount());
    host!.remove();
    calls = [];
    mount(<Harness initial={['A']} withAway={false} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    expect(dragState()).toBe('');
  });

  it('works out where the pointer is once per frame, however many moves came in', () => {
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 30, 10);
    route = () => away('Z');
    ptr(window, 'pointermove', 100, 300); // (well below the top edge zone, where the page would scroll and make the list read again)
    routeCalls = 0;
    for (const x of [110, 150, 200, 250]) {
      const e = new MouseEvent('pointermove', { clientX: x, clientY: 300, bubbles: true, cancelable: true });
      Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      act(() => void window.dispatchEvent(e));
    }
    expect(routeCalls).toBe(0);
    act(() => flushFrame());
    expect(routeCalls).toBe(1);
    act(() => flushFrame()); // nothing moved since: not asked again
    expect(routeCalls).toBe(1);
    ptr(window, 'pointerup', 250, 300);
  });

  it('touch: after the hold the same routing applies', () => {
    vi.useFakeTimers();
    mount(<Harness initial={['A', 'B', 'C']} />);
    ptr(handleOf('A'), 'pointerdown', 10, 10, 'touch');
    act(() => void vi.advanceTimersByTime(400));
    expect(calls).toEqual(['begin 0 50x30']);
    route = () => away('T');
    ptr(window, 'pointermove', 200, 400, 'touch');
    ptr(window, 'pointerup', 200, 400, 'touch');
    expect(calls).toEqual(['begin 0 50x30', 'end', 'drop 0 T']);
  });

  describe('the edge of the screen', () => {
    const scroller = () => (document.scrollingElement ?? document.documentElement) as HTMLElement;
    let scrollBy: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      vi.useFakeTimers();
      scrollBy = vi.fn();
      (scroller() as { scrollBy: unknown }).scrollBy = scrollBy;
    });
    afterEach(() => void delete (scroller() as { scrollBy?: unknown }).scrollBy);

    it('the page scrolls near the bottom edge, but not while the pointer is over what holds the edge (the bar)', () => {
      mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf('A'), 'pointerdown', 10, 10);
      ptr(window, 'pointermove', 30, window.innerHeight - 5);
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).toHaveBeenCalled();
      scrollBy.mockClear();
      held = true;
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).not.toHaveBeenCalled();
      held = false;
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).toHaveBeenCalled();
      ptr(window, 'pointerup', 30, window.innerHeight - 5);
    });

    it('the bottom edge zone sits above what covers the bottom of the screen, not under it', () => {
      cover = 120;
      mount(<Harness initial={['A', 'B', 'C']} />);
      ptr(handleOf('A'), 'pointerdown', 10, 10);
      // inside what would be the zone without the cover (the last 56px of the screen) but a good way above the covered part: nothing
      ptr(window, 'pointermove', 30, window.innerHeight - 120 - 70);
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).not.toHaveBeenCalled();
      // just above the cover: the page scrolls
      ptr(window, 'pointermove', 30, window.innerHeight - 120 - 10);
      act(() => void vi.advanceTimersByTime(100));
      expect(scrollBy).toHaveBeenCalled();
      ptr(window, 'pointerup', 30, 100);
    });
  });
});
