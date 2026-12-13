import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { useLearning } from '@/features/learning/engine';
import { wrapLayout } from '@/test/chipLayout';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { ChipInput, type ChipValue } from './ChipInput';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: ChipValue[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  installFrames();
  useLearning.setState({ items: new Map(), pairs: new Map() });
});
afterEach(() => {
  removeFrames();
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function Harness({
  initial = [],
  onToggle,
  presets = ['Braces', 'Aligners', 'Class II, div 1'],
}: {
  initial?: ChipValue[];
  onToggle?: (i: number) => void;
  presets?: string[];
}) {
  const [values, setValues] = useState<ChipValue[]>(initial);
  latest = values;
  return (
    <ChipInput field="test|field" presets={presets} values={values} onChange={setValues} onToggle={onToggle} isOn={(_v, i) => i === 0} />
  );
}

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const blur = (input: HTMLInputElement, to: Element | null = null) =>
  act(() => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));
  });
const texts = () => latest.map((v) => v.text);

describe('ChipInput', () => {
  it('turns typed text into a chip when the field loses focus', () => {
    const el = mount(<Harness />);
    const input = el.querySelector('input')!;
    type(input, 'Space maintainer');
    blur(input);
    expect(texts()).toEqual(['Space maintainer']);
    expect(input.value).toBe('');
  });

  it('does not commit on blur when focus only moved to a control of the same field', () => {
    const el = mount(<Harness />);
    const input = el.querySelector('input')!;
    type(input, 'Space');
    const addBtn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Add'))!;
    blur(input, addBtn);
    expect(texts()).toEqual([]);
    expect(input.value).toBe('Space');
  });

  it('a click on a suggestion keeps focus in the field and adds only that suggestion', () => {
    vi.useFakeTimers();
    try {
      const el = mount(<Harness />);
      const input = el.querySelector('input')!;
      type(input, 'bra');
      const option = el.querySelector('[role="option"]')!;
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      act(() => {
        option.dispatchEvent(down);
      });
      expect(down.defaultPrevented).toBe(true); // stops the input from blurring (which would commit "bra")
      expect(texts()).toEqual(['Braces']);
      expect(input.value).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('also stops suggestion chips and the remove button from stealing focus', () => {
    const el = mount(<Harness initial={[{ text: 'One' }]} />);
    const chip = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Aligners')!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => {
      chip.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
  });

  it('splits typed text on commas (English and Arabic) into separate chips', () => {
    const el = mount(<Harness />);
    const input = el.querySelector('input')!;
    type(input, 'Braces, Retainer،Expander');
    expect(texts()).toEqual(['Braces', 'Retainer']);
    expect(input.value).toBe('Expander'); // still being typed
    blur(input);
    expect(texts()).toEqual(['Braces', 'Retainer', 'Expander']);
  });

  it('keeps a known suggestion that contains a comma whole', () => {
    const el = mount(<Harness />);
    const input = el.querySelector('input')!;
    type(input, 'class ii, div 1'); // pasted or picked as a whole: not split
    expect(texts()).toEqual([]);
    blur(input);
    expect(texts()).toEqual(['Class II, div 1']);
  });

  it('a tap anywhere on a chip toggles it, and the remove button does not', () => {
    const onToggle = vi.fn();
    const el = mount(<Harness initial={[{ text: 'Crowding' }, { text: 'Spacing' }]} onToggle={onToggle} />);
    const chip = el.querySelector('button[aria-pressed]') as HTMLButtonElement;
    expect(chip.getAttribute('aria-pressed')).toBe('true'); // isOn(_, 0)
    act(() => chip.click());
    expect(onToggle).toHaveBeenCalledWith(0);
    const remove = el.querySelector('button[aria-label*="Spacing"]') as HTMLButtonElement;
    act(() => remove.click());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(['Crowding']);
  });

  it('shows an Add button only while there is text, and it adds the text', () => {
    const el = mount(<Harness />);
    const input = el.querySelector('input')!;
    const addBtn = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Add'));
    expect(addBtn()).toBeUndefined();
    type(input, 'Bonding');
    act(() => addBtn()!.click());
    expect(texts()).toEqual(['Bonding']);
    expect(addBtn()).toBeUndefined();
  });

  it('Backspace in an empty field never deletes a chip, even when held down', () => {
    const el = mount(<Harness initial={[{ text: 'One' }, { text: 'Two' }]} />);
    const input = el.querySelector('input')!;
    for (const repeat of [false, true, true, true]) {
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat, bubbles: true, cancelable: true }));
      });
    }
    expect(texts()).toEqual(['One', 'Two']);
  });

  it('a picked suggestion stays in its place, shows as picked, and tapping it again removes it', () => {
    const el = mount(<Harness presets={['Braces', 'Aligners', 'Retainer']} />);
    const row = () => [...el.querySelectorAll('button[aria-pressed]')].filter((b) => !b.closest('ul')) as HTMLButtonElement[];
    const names = () => row().map((b) => b.textContent);
    expect(names()).toEqual(['Braces', 'Aligners', 'Retainer']);

    act(() => row()[1].click());
    expect(texts()).toEqual(['Aligners']);
    expect(names()).toEqual(['Braces', 'Aligners', 'Retainer']); // nothing moved
    expect(row()[1].getAttribute('aria-pressed')).toBe('true');
    expect(row()[1].querySelector('svg')).not.toBeNull();
    expect(row()[0].getAttribute('aria-pressed')).toBe('false');

    act(() => row()[2].click());
    expect(names()).toEqual(['Braces', 'Aligners', 'Retainer']);
    expect(texts()).toEqual(['Aligners', 'Retainer']);

    act(() => row()[1].click()); // tap again: un-pick
    expect(texts()).toEqual(['Retainer']);
    expect(names()).toEqual(['Braces', 'Aligners', 'Retainer']);
    expect(row()[1].getAttribute('aria-pressed')).toBe('false');
  });

  it('values that were already chosen when the field opened stay out of the suggestions', () => {
    const el = mount(<Harness initial={[{ text: 'Braces' }]} presets={['Braces', 'Aligners']} />);
    const row = [...el.querySelectorAll('button[aria-pressed]')].filter((b) => !b.closest('ul'));
    expect(row.map((b) => b.textContent)).toEqual(['Aligners']);
  });

  it('on a touch screen a suggestion tap leaves focus alone unless the field already has it', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('pointer: coarse'),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const el = mount(<Harness />);
      const input = el.querySelector('input')!;
      const chip = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Aligners')!;
      const down = () => new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      const first = down();
      act(() => {
        chip.dispatchEvent(first);
      });
      expect(first.defaultPrevented).toBe(false); // keyboard closed: nothing is forced to take focus
      expect(document.activeElement).not.toBe(input);

      act(() => input.focus());
      const second = down();
      act(() => {
        chip.dispatchEvent(second);
      });
      expect(second.defaultPrevented).toBe(true); // keyboard already open: it stays open
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('ChipInput edit and reorder', () => {
  function Reorder({ initial, rtl }: { initial: ChipValue[]; rtl?: boolean }) {
    const [values, setValues] = useState<ChipValue[]>(initial);
    latest = values;
    return (
      <div dir={rtl ? 'rtl' : 'ltr'}>
        <ChipInput field="test|reorder" presets={[]} values={values} onChange={setValues} highlightable reorderable editable />
      </div>
    );
  }
  const three: ChipValue[] = [{ text: 'A' }, { text: 'B', hl: true }, { text: 'C' }];
  const chip = (el: HTMLElement, name: string) => [...el.querySelectorAll<HTMLElement>('ul li')].find((li) => li.textContent?.trim() === name)!;
  const mainOf = (el: HTMLElement, name: string) => chip(el, name).querySelector<HTMLElement>('[data-chip-main]')!;
  const pencil = (el: HTMLElement, name: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${name}"]`)!;
  const editInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>('ul input')!;
  const key = (target: EventTarget, k: string, opts: KeyboardEventInit = {}) =>
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
    });

  it('edits a chip in place: Enter saves, keeps highlight and position', () => {
    const el = mount(<Reorder initial={three} />);
    act(() => pencil(el, 'B').click());
    const input = editInput(el);
    expect(input.value).toBe('B');
    type(input, 'B2');
    key(input, 'Enter');
    expect(latest).toEqual([{ text: 'A' }, { text: 'B2', hl: true }, { text: 'C' }]);
    expect(editInput(el)).toBeNull();
  });

  it('Escape and empty text cancel the edit', () => {
    const el = mount(<Reorder initial={three} />);
    act(() => pencil(el, 'A').click());
    type(editInput(el), 'Changed');
    key(editInput(el), 'Escape');
    expect(texts()).toEqual(['A', 'B', 'C']);
    expect(editInput(el)).toBeNull();
    act(() => pencil(el, 'A').click());
    type(editInput(el), '   ');
    key(editInput(el), 'Enter');
    expect(texts()).toEqual(['A', 'B', 'C']);
    expect(editInput(el)).toBeNull();
  });

  it('refuses a duplicate (any case) and keeps the old text', () => {
    const el = mount(<Reorder initial={three} />);
    act(() => pencil(el, 'A').click());
    type(editInput(el), 'c');
    key(editInput(el), 'Enter');
    expect(texts()).toEqual(['A', 'B', 'C']);
    expect(editInput(el).getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    type(editInput(el), 'a'); // same chip, other case: allowed
    key(editInput(el), 'Enter');
    expect(texts()).toEqual(['a', 'B', 'C']);
  });

  it('Alt+Arrow moves the focused chip and announces it', () => {
    const el = mount(<Reorder initial={three} />);
    key(mainOf(el, 'A'), 'ArrowRight', { altKey: true });
    expect(texts()).toEqual(['B', 'A', 'C']);
    expect(el.querySelector('[aria-live="polite"]')!.textContent).toBe('Moved to position 2 of 3');
    expect(document.activeElement).toBe(mainOf(el, 'A'));
    key(document.activeElement!, 'ArrowLeft', { altKey: true });
    key(document.activeElement!, 'ArrowLeft', { altKey: true }); // already first: nothing happens
    expect(texts()).toEqual(['A', 'B', 'C']);
  });

  it('Alt+Arrow is mirrored in right-to-left', () => {
    const el = mount(<Reorder initial={three} rtl />);
    key(mainOf(el, 'A'), 'ArrowLeft', { altKey: true });
    expect(texts()).toEqual(['B', 'A', 'C']);
  });

  describe('dragging', () => {
    const origRect = HTMLLIElement.prototype.getBoundingClientRect;
    const origListRect = HTMLUListElement.prototype.getBoundingClientRect;
    beforeEach(() => {
      // One row, 50x30 chips every 60px, in their current DOM order.
      HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
        const x = [...this.parentElement!.children].indexOf(this) * 60;
        return { left: x, right: x + 50, top: 0, bottom: 30, width: 50, height: 30, x, y: 0, toJSON: () => ({}) } as DOMRect;
      };
    });
    afterEach(() => {
      HTMLLIElement.prototype.getBoundingClientRect = origRect;
      HTMLUListElement.prototype.getBoundingClientRect = origListRect;
      vi.useRealTimers();
    });
    const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
      act(() => {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
        Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
        target.dispatchEvent(e);
        if (type === 'pointermove') flushFrame(); // the gesture reads the pointer once per frame
      });

    it('mouse: dragging the first chip past the last one reorders once and does not toggle highlight', () => {
      const el = mount(<Reorder initial={three} />);
      ptr(mainOf(el, 'A'), 'pointerdown', 10, 10);
      ptr(window, 'pointermove', 12, 10); // under 4px: still a click
      expect(document.body.querySelector('.fixed')).toBeNull();
      ptr(window, 'pointermove', 200, 10);
      expect(document.body.querySelector('.fixed')).not.toBeNull(); // lifted chip follows the pointer
      // ...by a transform written to the element (grabbed 10px in from the corner of the first chip), not by left/top
      const floating = document.body.querySelector<HTMLElement>('body > .fixed')!;
      expect(floating.style.transform).toBe('translate3d(190px, 0px, 0)');
      expect(floating.style.left).toBe('');
      ptr(window, 'pointerup', 200, 10);
      expect(texts()).toEqual(['B', 'C', 'A']);
      act(() => mainOf(el, 'A').click()); // the click that follows the drop
      expect(latest.find((v) => v.text === 'A')!.hl).toBeFalsy();
    });

    it('a plain click still toggles highlight', () => {
      const el = mount(<Reorder initial={three} />);
      const main = mainOf(el, 'A');
      ptr(main, 'pointerdown', 10, 10);
      ptr(window, 'pointerup', 10, 10);
      act(() => main.click());
      expect(latest[0]!.hl).toBe(true);
      expect(texts()).toEqual(['A', 'B', 'C']);
    });

    it('Escape while dragging restores the order', () => {
      const el = mount(<Reorder initial={three} />);
      ptr(mainOf(el, 'A'), 'pointerdown', 10, 10);
      ptr(window, 'pointermove', 200, 10);
      key(window, 'Escape');
      ptr(window, 'pointerup', 200, 10);
      expect(texts()).toEqual(['A', 'B', 'C']);
    });

    it('touch: needs a long press; an early swipe is left to scroll', () => {
      vi.useFakeTimers();
      const el = mount(<Reorder initial={three} />);
      const main = mainOf(el, 'C');
      ptr(main, 'pointerdown', 130, 10, 'touch');
      ptr(window, 'pointermove', 130, 40, 'touch'); // more than 8px before 350 ms: it is a scroll
      act(() => {
        vi.advanceTimersByTime(400);
      });
      ptr(window, 'pointermove', 5, 10, 'touch');
      ptr(window, 'pointerup', 5, 10, 'touch');
      expect(texts()).toEqual(['A', 'B', 'C']);

      ptr(main, 'pointerdown', 130, 10, 'touch');
      act(() => {
        vi.advanceTimersByTime(400);
      });
      ptr(window, 'pointermove', 5, 10, 'touch');
      ptr(window, 'pointerup', 5, 10, 'touch');
      expect(texts()).toEqual(['C', 'A', 'B']);
    });

    // Narrow phone: every chip fills a whole row, so the rows stack (200x30 boxes, 40px apart, in DOM order).
    const stackRects = () => {
      HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
        const y = [...this.parentElement!.children].indexOf(this) * 40;
        return { left: 0, right: 200, top: y, bottom: y + 30, width: 200, height: 30, x: 0, y, toJSON: () => ({}) } as DOMRect;
      };
    };
    const touchmove = (target: EventTarget, cancelable = true) => {
      const e = new Event('touchmove', { bubbles: true, cancelable });
      target.dispatchEvent(e);
      return e;
    };
    const holdAndRelease = (main: HTMLElement, x: number, y: number, moves: [number, number][]) => {
      ptr(main, 'pointerdown', x, y, 'touch');
      act(() => {
        vi.advanceTimersByTime(400);
      });
      for (const [mx, my] of moves) ptr(window, 'pointermove', mx, my, 'touch');
      const [ex, ey] = moves.length ? moves[moves.length - 1]! : [x, y];
      ptr(window, 'pointerup', ex, ey, 'touch');
    };

    // x never changes (x = 50 is left of every chip's centre, where the old row-and-x rule could never reach a later slot);
    // the finger only goes straight down, through the chips in between.
    const straightDown: { to: string; moves: [number, number][]; expected: string[] }[] = [
      { to: 'the middle of the next chip', moves: [[50, 40], [50, 60]], expected: ['B', 'A', 'C'] },
      { to: 'the last chip', moves: [[50, 40], [50, 60], [50, 100]], expected: ['B', 'C', 'A'] },
    ];
    for (const { to, moves, expected } of straightDown) {
      it(`touch, stacked chips: a long press then a purely vertical move down to ${to} reorders`, () => {
        vi.useFakeTimers();
        stackRects();
        const el = mount(<Reorder initial={three} />);
        holdAndRelease(mainOf(el, 'A'), 50, 10, moves);
        expect(texts()).toEqual(expected);
      });
    }

    it('touch, stacked chips: a purely vertical move upwards also reorders', () => {
      vi.useFakeTimers();
      stackRects();
      const el = mount(<Reorder initial={three} />);
      holdAndRelease(mainOf(el, 'C'), 150, 90, [[150, 60], [150, 40], [150, 5]]); // x = 150 is right of the centres
      expect(texts()).toEqual(['C', 'A', 'B']);
    });

    it.each([
      ['A', 10, 28],
      ['A', 40, 29],
      ['B', 70, 28],
      ['B', 100, 29],
    ])('touch, two chips on one row: a long press on %s (x %i, y %i) released without moving leaves the order alone', (name, x, y) => {
      vi.useFakeTimers();
      const el = mount(<Reorder initial={[{ text: 'A' }, { text: 'B' }]} />);
      ptr(mainOf(el, name), 'pointerdown', x, y, 'touch');
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(document.body.querySelector('.fixed')).not.toBeNull(); // the chip was picked up
      ptr(window, 'pointerup', x, y, 'touch');
      expect(texts()).toEqual(['A', 'B']);
    });

    // A phone-width list that wraps like the real one: 340px wide, chips 30px tall with a 6px gap, each as wide as its name says,
    // laid out in their current DOM order (so the placeholder of a lifted chip sits where it is dropped), mirrored in RTL.
    const LIST_W = 340;
    const wrapRects = (widths: Record<string, number>) => {
      const layout = (li: HTMLElement) => {
        const items = [...li.parentElement!.children] as HTMLElement[];
        const rtl = li.closest('[dir]')?.getAttribute('dir') === 'rtl';
        return wrapLayout(items.map((n) => widths[n.textContent!.trim()]!), LIST_W, rtl)[items.indexOf(li)]!;
      };
      HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
        const b = layout(this);
        return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.right - b.left, height: b.bottom - b.top, x: b.left, y: b.top, toJSON: () => ({}) } as DOMRect;
      };
      HTMLUListElement.prototype.getBoundingClientRect = function () {
        return { left: 0, right: LIST_W, top: 0, bottom: 200, width: LIST_W, height: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      };
    };
    const domOrder = (el: HTMLElement) => [...el.querySelectorAll('ul li')].map((li) => li.textContent!.trim()).join('');
    const boxOf = (el: HTMLElement, name: string) => chip(el, name).getBoundingClientRect();
    const pickUp = (main: HTMLElement, x: number, y: number) => {
      ptr(main, 'pointerdown', x, y, 'touch');
      act(() => {
        vi.advanceTimersByTime(400);
      });
    };
    const named = (names: string, widths: number[]): [ChipValue[], Record<string, number>] => [
      [...names].map((text) => ({ text })),
      Object.fromEntries([...names].map((n, i) => [n, widths[i]!])),
    ];

    describe.each([false, true])('wrapping rows of mixed chips (rtl = %s)', (rtl) => {
      const mixed = (names: string, widths: number[]) => {
        const [initial, sizes] = named(names, widths);
        wrapRects(sizes);
        return mount(<Reorder initial={initial} rtl={rtl} />);
      };
      const ahead = (fromStart: number) => (rtl ? LIST_W - fromStart : fromStart); // x measured from the start edge, in reading direction

      it('[A B]/[L]: holding L with the finger resting above the list (between A and B) goes to the first place and stays there, not back and forth', () => {
        vi.useFakeTimers();
        const el = mixed('ABL', [100, 100, 340]);
        pickUp(mainOf(el, 'L'), ahead(20), 45);
        const seen: string[] = [];
        // The finger rests, trembling by a pixel; between the centres of A (50) and B (156), above the first row.
        for (const [x, y] of [[100, -15], [100, -15], [101, -16], [100, -15], [99, -14], [100, -15], [100, -15], [100, -15]] as const) {
          ptr(window, 'pointermove', ahead(x), y, 'touch');
          seen.push(domOrder(el));
        }
        expect(seen.slice(2)).toEqual(Array(6).fill('LAB')); // two moves at most to get there, then nothing changes any more
        ptr(window, 'pointerup', ahead(100), -15, 'touch');
        expect(texts()).toEqual(['L', 'A', 'B']);
      });

      // Press a chip, do not move, let go: nothing moves, wherever on the chip the finger was.
      it.each([
        ['[A]/[b c]/[D]', 'AbcD', [300, 100, 100, 300]],
        ['[L]/[b c]', 'Lbc', [340, 100, 100]],
        ['[a b]/[L]/[c d]', 'abLcd', [100, 100, 340, 100, 100]],
        ['[a B]/[D]', 'aBD', [60, 200, 200]],
      ])('%s: a long press on any chip released without moving leaves the order alone', (_name, names, widths) => {
        vi.useFakeTimers();
        for (const name of names) {
          const el = mixed(names, widths as number[]);
          const b = boxOf(el, name);
          const points = [
            [b.left + 2, b.top + 2],
            [b.right - 2, b.top + 2],
            [b.left + 2, b.bottom - 1],
            [b.right - 2, b.bottom - 1],
            [(b.left + b.right) / 2, b.bottom - 1],
            [(b.left + b.right) / 2, (b.top + b.bottom) / 2],
          ] as const;
          for (const [x, y] of points) {
            pickUp(mainOf(el, name), x, y);
            expect(document.body.querySelector('.fixed')).not.toBeNull(); // picked up
            ptr(window, 'pointerup', x, y, 'touch');
            expect(texts()).toEqual([...names]);
          }
          act(() => root!.unmount());
          host!.remove();
        }
      });

      it('[a B]/[D]: moving straight down onto D and resting there gives one stable place', () => {
        vi.useFakeTimers();
        const el = mixed('aBD', [60, 200, 200]);
        pickUp(mainOf(el, 'a'), ahead(10), 10);
        const seen: string[] = [];
        for (const y of [36, 44, 44, 44, 50, 56, 56, 60]) {
          ptr(window, 'pointermove', ahead(20), y, 'touch'); // left of D's middle, in reading direction
          seen.push(domOrder(el));
        }
        expect(new Set(seen)).toEqual(new Set(['BaD'])); // fits beside the lone chip, so x decides: before D
        ptr(window, 'pointerup', ahead(20), 60, 'touch');
        expect(texts()).toEqual(['B', 'a', 'D']);
      });

      it('[A]/[B] with 140 + 198 in a 340px list: they are stacked (the 6px gap between chips counts), so a straight drag down from A at any x moves it after B', () => {
        vi.useFakeTimers();
        for (const x of [10, 50, 98, 130]) {
          const el = mixed('AB', [140, 198]);
          el.querySelector('ul')!.style.columnGap = '6px'; // what the list's gap-1.5 gives in a browser (jsdom loads no stylesheet)
          pickUp(mainOf(el, 'A'), ahead(x), 15);
          for (const y of [30, 45, 60, 100, 140]) ptr(window, 'pointermove', ahead(x), y, 'touch'); // straight down, x never changes
          ptr(window, 'pointerup', ahead(x), 140, 'touch');
          expect(texts()).toEqual(['B', 'A']);
          act(() => root!.unmount());
          host!.remove();
        }
      });

      it('[A]/[B] with 140 + 198: holding B, a straight drag up at any x moves it before A', () => {
        vi.useFakeTimers();
        for (const x of [10, 120, 190]) {
          const el = mixed('AB', [140, 198]);
          el.querySelector('ul')!.style.columnGap = '6px';
          pickUp(mainOf(el, 'B'), ahead(x), 51);
          for (const y of [40, 25, 10, -20, -60]) ptr(window, 'pointermove', ahead(x), y, 'touch');
          ptr(window, 'pointerup', ahead(x), -60, 'touch');
          expect(texts()).toEqual(['B', 'A']);
          act(() => root!.unmount());
          host!.remove();
        }
      });

      it('[A]/[B]/[C d]: a finger resting where moving the chip re-flows the rows under it picks one place and keeps it', () => {
        vi.useFakeTimers();
        // Moving C changes which chips fit on which row, so slot after slot disagrees; the rest guard breaks the tie.
        const el = mixed('ABCd', [146, 252, 146, 54]);
        pickUp(mainOf(el, 'C'), ahead(20), 85);
        const seen: string[] = [];
        for (let k = 0; k < 8; k += 1) {
          ptr(window, 'pointermove', ahead(126), 40, 'touch');
          seen.push(domOrder(el));
        }
        expect(new Set(seen.slice(1)).size).toBe(1); // after the first move, repeated identical moves change nothing
        const settled = seen[seen.length - 1]!;
        ptr(window, 'pointerup', ahead(126), 40, 'touch');
        expect(texts().join('')).toBe(settled);
      });
    });

    describe('page scroll is blocked only while a chip is being dragged', () => {
      const attach = (spy: { mock: { calls: readonly (readonly unknown[])[]; contexts: readonly unknown[] } }) =>
        spy.mock.calls
          .map((c, n) => ({ type: c[0], fn: c[1], passive: (c[2] as AddEventListenerOptions | undefined)?.passive, target: spy.mock.contexts[n] }))
          .filter((c) => c.type === 'touchmove');

      const checkBlocking = (el: HTMLElement) => {
        const main = mainOf(el, 'A');
        ptr(main, 'pointerdown', 10, 10, 'touch');
        expect(touchmove(main).defaultPrevented).toBe(false); // waiting for the long press: a swipe still scrolls
        act(() => {
          vi.advanceTimersByTime(400);
        });
        expect(touchmove(main).defaultPrevented).toBe(true); // dragging: the page must not scroll
        const notCancelable = new Event('touchmove', { bubbles: true, cancelable: false });
        const spy = vi.spyOn(notCancelable, 'preventDefault');
        main.dispatchEvent(notCancelable);
        expect(spy).not.toHaveBeenCalled(); // a touch that can no longer be cancelled is left alone
        ptr(window, 'pointerup', 10, 10, 'touch');
        expect(touchmove(main).defaultPrevented).toBe(false); // released: scrolling is back
      };

      it('a cancelable touchmove on a chip is prevented only once the long press has fired', () => {
        vi.useFakeTimers();
        checkBlocking(mount(<Reorder initial={three} />));
      });

      it('the same holds for a field that was mounted empty and filled afterwards', () => {
        vi.useFakeTimers();
        const el = mount(<Reorder initial={[]} />);
        expect(el.querySelector('ul')).toBeNull(); // no list yet, so nothing to hang a listener on but the outer box
        type(el.querySelector('input')!, 'A, B, C,');
        expect(texts()).toEqual(['A', 'B', 'C']);
        checkBlocking(el);
      });

      it('one non-passive listener sits on the outer box from the start, none on window, and it is removed on unmount', () => {
        vi.useFakeTimers();
        const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
        const remove = vi.spyOn(EventTarget.prototype, 'removeEventListener');
        // window's own method: vitest binds it to the window when the environment is set up, so a spy on the prototype above
        // never sees a call made as window.addEventListener(...).
        const windowAdd = vi.spyOn(window, 'addEventListener');
        try {
          const el = mount(<Reorder initial={three} />);
          const blockers = attach(add).filter((c) => c.passive === false); // React's own root listener is passive
          expect(blockers).toHaveLength(1);
          const box = blockers[0]!.target as HTMLElement;
          expect(el.contains(box)).toBe(true);
          expect(box.querySelector('ul')).not.toBeNull();
          expect(box.parentElement?.getAttribute('dir')).toBe('ltr'); // the ChipInput's own outer box, not the <ul>

          // Picking up, dragging and dropping never add a touchmove listener on window (the old, too-late blocker).
          holdAndRelease(mainOf(el, 'A'), 10, 10, [[200, 10]]);
          expect(texts()).toEqual(['B', 'C', 'A']);
          expect(windowAdd.mock.calls.some((c) => c[0] === 'pointermove')).toBe(true); // the spy does see calls made on window
          expect(windowAdd.mock.calls.filter((c) => c[0] === 'touchmove')).toEqual([]);
          expect(attach(add).filter((c) => c.passive === false)).toHaveLength(1);

          expect(remove.mock.calls.some((c, n) => c[0] === 'touchmove' && c[1] === blockers[0]!.fn && remove.mock.contexts[n] === box)).toBe(false);
          act(() => root!.unmount());
          expect(remove.mock.calls.some((c, n) => c[0] === 'touchmove' && c[1] === blockers[0]!.fn && remove.mock.contexts[n] === box)).toBe(true);
        } finally {
          add.mockRestore();
          remove.mockRestore();
          windowAdd.mockRestore();
        }
      });

      it('a field that is not reorderable adds no blocker at all', () => {
        const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
        try {
          mount(<Harness initial={[{ text: 'A' }, { text: 'B' }]} />);
          expect(attach(add).filter((c) => c.passive === false)).toHaveLength(0);
        } finally {
          add.mockRestore();
        }
      });
    });
  });

  it('names the text box after the section it belongs to', () => {
    const el = mount(<ChipInput field="test|field" presets={[]} values={[]} onChange={() => undefined} label="Extractions" />);
    expect(el.querySelector('input')!.getAttribute('aria-label')).toBe('Extractions');
  });
});

describe('ChipInput: step status (treatment journey)', () => {
  const statusButtons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('[data-chip-status]')];

  function StatusHarness({ initial, onStatus = () => undefined }: { initial: ChipValue[]; onStatus?: (text: string) => void }) {
    const [values, setValues] = useState<ChipValue[]>(initial);
    latest = values;
    const status: Record<string, 'done' | 'skipped'> = { Scaling: 'done', Polish: 'skipped' };
    return <ChipInput field="test|status" presets={[]} values={values} onChange={setValues} highlightable reorderable editable statusOf={(t) => status[t] ?? 'planned'} onStatus={onStatus} />;
  }

  it('without statusOf and onStatus the chips are exactly what they were: no status button', () => {
    const el = mount(<Harness initial={[{ text: 'One' }, { text: 'Two' }]} />);
    expect(statusButtons(el)).toHaveLength(0);
    expect(el.querySelector('[data-chip-main]')!.className).toContain('ps-3');
    // only one of the two props is not enough either
    act(() => root!.unmount());
    host!.remove();
    const half = mount(<ChipInput field="test|f" presets={[]} values={[{ text: 'One' }]} onChange={() => undefined} statusOf={() => 'done'} />);
    expect(statusButtons(half)).toHaveLength(0);
  });

  it('gives every chip a leading status button that says the state and the action, in words', () => {
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }, { text: 'Scaling' }, { text: 'Polish' }]} />);
    const b = statusButtons(el);
    expect(b.map((x) => x.dataset.chipStatus)).toEqual(['planned', 'done', 'skipped']);
    expect(b.map((x) => x.getAttribute('aria-label'))).toEqual([
      'Not done yet. Tap to mark done · Extract',
      'Done. Tap to take the tick off · Scaling',
      'Skipped. Tap to mark not done · Polish',
    ]);
    expect(b.map((x) => x.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'mixed']);
    // the button comes first in its chip, so it is the first thing a keyboard reaches
    expect(b[0]!.nextElementSibling!.getAttribute('data-chip-main')).not.toBeNull();
  });

  it('a tap reports the chip text, and changes nothing else (no highlight toggle, no removal)', () => {
    const onStatus = vi.fn();
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }, { text: 'Scaling' }]} onStatus={onStatus} />);
    act(() => statusButtons(el)[0]!.click());
    expect(onStatus).toHaveBeenCalledWith('Extract', { text: 'Extract' }); // the chip itself comes too (a list of several stages tells its steps apart by `ref`)
    expect(latest).toEqual([{ text: 'Extract' }, { text: 'Scaling' }]);
  });

  it('a list that holds the steps of several stages tells them apart by ref: it comes back with the chip, and noAdd leaves the list with no text box and no suggestions', () => {
    const seen: Array<[string, string | undefined]> = [];
    const el = mount(
      <ChipInput
        field="test|byproblem"
        presets={['Suggested']}
        values={[{ text: 'Same', ref: 'p:0' }, { text: 'Same', ref: 'p:1' }]}
        onChange={() => undefined}
        rows
        noAdd
        statusOf={(_t, v) => (v.ref === 'p:1' ? 'done' : 'planned')}
        onStatus={(t, v) => void seen.push([t, v.ref])}
      />,
    );
    expect(statusButtons(el).map((b) => b.dataset.chipStatus)).toEqual(['planned', 'done']);
    act(() => statusButtons(el)[1]!.click());
    expect(seen).toEqual([['Same', 'p:1']]);
    expect(el.querySelector('input')).toBeNull();
    expect(el.textContent).not.toContain('Suggested');
  });

  it('settled chips look quiet, a skipped one is struck through and also says so in words; planned ones are as before', () => {
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }, { text: 'Scaling' }, { text: 'Polish' }]} />);
    const chips = [...el.querySelectorAll('ul[aria-label] > li > span')] as HTMLElement[];
    expect(chips[0]!.className).toContain('bg-accent');
    expect(chips[1]!.className).toContain('bg-surface-2');
    expect(chips[1]!.className).not.toContain('bg-accent');
    expect(chips[2]!.className).toContain('bg-surface-2');
    expect(chips[1]!.querySelector('.line-through')).toBeNull();
    expect(chips[2]!.querySelector('.line-through')!.textContent).toBe('Polish');
    expect(chips[2]!.querySelector('.sr-only')!.textContent).toBe(' (skipped)');
    expect(chips[1]!.querySelector('.sr-only')).toBeNull();
  });

  it('a button has a 44px touch size on a touch screen, like the other chip controls', () => {
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }]} />);
    expect(statusButtons(el)[0]!.className).toContain('pointer-coarse:size-11');
  });

  it('highlight, edit and remove still work on a chip with a status', () => {
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }, { text: 'Scaling' }]} />);
    act(() => (el.querySelector('[data-chip-main]') as HTMLElement).click());
    expect(latest[0]).toMatchObject({ text: 'Extract', hl: true });
    const remove = [...el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Remove Scaling')!;
    act(() => remove.click());
    expect(texts()).toEqual(['Extract']);
    const edit = [...el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Edit Extract')!;
    act(() => edit.click());
    const field = el.querySelector<HTMLInputElement>('input[aria-label="Edit"]')!;
    type(field, 'Extract 14');
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(texts()).toEqual(['Extract 14']);
  });

  it('a press on the status button never starts a drag', () => {
    const el = mount(<StatusHarness initial={[{ text: 'Extract' }, { text: 'Scaling' }]} />);
    expect(statusButtons(el)[0]!.hasAttribute('data-chip-action')).toBe(true);
  });
});

describe('ChipInput: something under a row (renderRowBelow)', () => {
  function Rows({ below, reorderable = true, asRows = true }: { below?: (v: ChipValue, i: number) => React.ReactNode; reorderable?: boolean; asRows?: boolean }) {
    const [values, setValues] = useState<ChipValue[]>([{ text: 'Extraction' }, { text: 'Implant' }, { text: 'Crown' }]);
    latest = values;
    return <ChipInput field="test|below" presets={[]} values={values} onChange={setValues} rows={asRows} reorderable={reorderable} renderRowBelow={below} />;
  }
  const strip = (v: ChipValue) =>
    v.text === 'Implant' ? null : (
      <span data-chip-action data-test-strip={v.text} className="flex gap-2 border-t border-line px-3 py-2">
        <button type="button" data-test-thumb>
          photo
        </button>
      </span>
    );
  const lis = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('ul[aria-label] > li')];
  const ptr = (target: EventTarget, type: string, x: number, y: number) =>
    act(() => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
      Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      target.dispatchEvent(e);
      if (type === 'pointermove') flushFrame();
    });

  it('draws what it is given inside the row\'s own card, after its line, and nothing for a row that gets null', () => {
    const el = mount(<Rows below={strip} />);
    const rows = lis(el);
    const card = (li: HTMLElement) => li.querySelector<HTMLElement>(':scope > span')!;
    expect(card(rows[0]!).querySelector('[data-test-strip="Extraction"]')).not.toBeNull();
    expect(card(rows[1]!).querySelector('[data-test-strip]')).toBeNull();
    expect(card(rows[2]!).querySelector('[data-test-strip="Crown"]')).not.toBeNull();
    // after the row's own line (its text), as the last thing of the card, asking for the whole width so it wraps under the line
    const holder = card(rows[0]!).lastElementChild as HTMLElement;
    expect(holder.contains(card(rows[0]!).querySelector('[data-test-strip]'))).toBe(true);
    expect(holder.className).toContain('basis-full');
    expect(holder.className).toContain('order-last');
    expect(card(rows[0]!).className).toContain('flex-wrap');
  });

  it('every row of such a list wraps (so a row never changes how it is laid out when something appears under it); without the prop nothing changes', () => {
    const el = mount(<Rows below={strip} />);
    expect(lis(el).every((li) => li.querySelector(':scope > span')!.className.includes('flex-wrap'))).toBe(true);
    act(() => root!.unmount());
    host!.remove();
    const plain = mount(<Rows />);
    expect(plain.querySelector('.flex-wrap.min-h-11')).toBeNull();
    expect(plain.querySelector('.order-last')).toBeNull();
  });

  it('is only for rows: pills ignore it', () => {
    const el = mount(<Rows below={strip} asRows={false} />);
    expect(el.querySelector('[data-test-strip]')).toBeNull();
  });

  it('a press that starts on what is under a row never starts a drag, and a press on the row itself still does', () => {
    const el = mount(<Rows below={strip} />);
    ptr(el.querySelector('[data-test-thumb]')!, 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 10, 200);
    expect(document.body.querySelector('body > .fixed')).toBeNull();
    ptr(window, 'pointerup', 10, 200);
    expect(texts()).toEqual(['Extraction', 'Implant', 'Crown']);
    ptr(lis(el)[0]!.querySelector('[data-chip-main]')!, 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 10, 200);
    expect(document.body.querySelector('body > .fixed')).not.toBeNull();
    ptr(window, 'pointerup', 10, 200);
  });

  it('the placeholder of a lifted row is as tall as the row (what is under it stays in the list, hidden)', () => {
    const el = mount(<Rows below={strip} />);
    const first = lis(el)[0]!;
    ptr(first.querySelector('[data-chip-main]')!, 'pointerdown', 10, 10);
    ptr(window, 'pointermove', 10, 8);
    ptr(window, 'pointermove', 10, 60);
    const lifted = lis(el).find((li) => li.className.includes('relative'))!;
    expect(lifted.querySelector('[data-test-strip]')).not.toBeNull(); // still in the list: it is what makes the gap tall
    expect(lifted.querySelector<HTMLElement>(':scope > span')!.className).toContain('opacity-0');
    ptr(window, 'pointerup', 10, 60);
  });

  it('Alt+Arrow still moves a row that has a strip, and the strip goes with it', () => {
    const el = mount(<Rows below={strip} />);
    const main = lis(el)[0]!.querySelector<HTMLElement>('[data-chip-main]')!;
    act(() => void main.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true })));
    expect(texts()).toEqual(['Implant', 'Extraction', 'Crown']);
    expect(lis(el)[1]!.querySelector('[data-test-strip="Extraction"]')).not.toBeNull();
  });
});

describe('ChipInput: the print of the suggestion chips follows labelOf', () => {
  const AR: Record<string, string> = { Roth: 'روث (Roth)' };
  function WithWords() {
    const [values, setValues] = useState<ChipValue[]>([]);
    latest = values;
    return <ChipInput field="test|words" presets={['Roth', 'Damon']} values={values} onChange={setValues} labelOf={(v) => AR[v.text] ?? v.text} />;
  }

  it('shows the printed words on the suggestion chips and finds them by what is shown, and stores the stored text', () => {
    const el = mount(<WithWords />);
    const chips = [...el.querySelectorAll('button[aria-pressed]')].map((b) => b.textContent);
    expect(chips).toContain('روث (Roth)');
    expect(chips).toContain('Damon');
    const input = el.querySelector('input') as HTMLInputElement;
    type(input, 'روث');
    expect(el.querySelector('[role="option"]')?.textContent).toBe('روث (Roth)');
    act(() => (el.querySelector('button[aria-pressed]') as HTMLButtonElement).click());
    expect(latest.map((v) => v.text)).toHaveLength(1);
    expect(['Roth', 'Damon']).toContain(latest[0]!.text);
  });
});

describe('no ready-made chips (autocomplete only): the usual suggestions open as soon as the field is tapped', () => {
  function Bare({ initial = [] as ChipValue[] }) {
    const [values, setValues] = useState<ChipValue[]>(initial);
    latest = values;
    return <ChipInput field="test|bare" presets={['Bond upper & lower', 'Levelling & alignment', 'Hawley retainer']} values={values} onChange={setValues} noChips />;
  }
  const options = (el: HTMLElement) => [...el.querySelectorAll('[role=option]')].map((o) => o.textContent?.trim());

  it('tapping the empty field shows the usual steps (no chips under it), and the ones already added are left out', () => {
    const el = mount(<Bare initial={[{ text: 'Hawley retainer' }]} />);
    const input = el.querySelector('input')!;
    // nothing of the usual list is on screen before the field is tapped (no ready-made chips)
    expect(el.textContent).not.toContain('Bond upper & lower');
    act(() => input.focus());
    expect(options(el)).toEqual(['Bond upper & lower', 'Levelling & alignment']);
  });

  it('Enter on the empty field adds nothing; arrow keys then Enter add the chosen one', () => {
    const el = mount(<Bare />);
    const input = el.querySelector('input')!;
    act(() => input.focus());
    const key = (k: string) => act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
    key('Enter');
    expect(latest).toEqual([]);
    key('ArrowDown');
    key('Enter');
    expect(latest.map((v) => v.text)).toEqual(['Levelling & alignment']);
  });

  it('typing narrows the list to what matches', () => {
    const el = mount(<Bare />);
    const input = el.querySelector('input')!;
    act(() => input.focus());
    type(input, 'ret');
    expect(options(el)).toEqual(['Hawley retainer']);
  });
});
