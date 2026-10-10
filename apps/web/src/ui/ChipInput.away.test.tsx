import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { useLearning } from '@/features/learning/engine';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { ChipInput, type ChipListApi, type ChipValue } from './ChipInput';
import type { AwayOptions, AwayRoute } from './useReorderGesture';

/**
 * The optional parts of ChipInput that let items travel between lists: `incoming` (a dashed slot for an item of another list), `register` (the list's elements for the page
 * that routes the drag) and `away` (the gesture's outside targets, with the gap the item leaves closing). Without them the list is what it always was.
 */
type Hit = { stage: string };
let root: Root | null = null;
let host: HTMLElement | null = null;
let api: ChipListApi | null = null;
let registered: Array<ChipListApi | null> = [];
let calls: string[] = [];
let route: () => AwayRoute<Hit> = () => ({ kind: 'here' });
const origLi = HTMLLIElement.prototype.getBoundingClientRect;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  api = null;
  registered = [];
  calls = [];
  route = () => ({ kind: 'here' });
  installFrames();
  useLearning.setState({ items: new Map(), pairs: new Map() });
  // rows 40 tall, 50 apart, in their DOM order
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
    const y = [...this.parentElement!.children].indexOf(this) * 50;
    return { left: 0, right: 300, top: y, bottom: y + 40, width: 300, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect;
  };
});
afterEach(async () => {
  removeFrames();
  HTMLLIElement.prototype.getBoundingClientRect = origLi;
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  await new Promise((r) => setTimeout(r, 70)); // a drop on an outside target swallows clicks for 60 ms
});

const register = (a: ChipListApi | null) => {
  registered.push(a);
  api = a;
};
const awayOpts: AwayOptions<Hit> = {
  begin: (from, size) => calls.push(`begin ${from} ${size.w}x${size.h}`),
  route: () => route(),
  end: () => calls.push('end'),
  drop: (from, hit) => calls.push(`drop ${from} ${hit.stage}`),
};

function Harness({ initial, rows = true, extra }: { initial: string[]; rows?: boolean; extra?: Partial<React.ComponentProps<typeof ChipInput<Hit>>> }) {
  const [values, setValues] = useState<ChipValue[]>(initial.map((text) => ({ text })));
  return <ChipInput<Hit> field="test|steps" presets={[]} values={values} onChange={setValues} rows={rows} reorderable {...extra} />;
}
function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
const rowsText = () => [...host!.querySelectorAll('ul[aria-label] > li')].map((li) => (li.hasAttribute('data-drop-slot') ? '[slot]' : (li.querySelector('[data-chip-main]')?.textContent ?? '')));
const rowEl = (name: string) => [...host!.querySelectorAll<HTMLLIElement>('ul[aria-label] > li')].find((li) => li.textContent === name)!;
const ptr = (target: EventTarget, type: string, x: number, y: number) =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });

describe('ChipInput without the new props is what it always was', () => {
  it('draws no list while it is empty, no dashed slot, and the usual hint only from two items', () => {
    mount(<Harness initial={[]} />);
    expect(host!.querySelector('ul[aria-label]')).toBeNull();
    expect(host!.querySelector('[data-drop-slot]')).toBeNull();
    act(() => root!.render(<Harness initial={['A']} />));
    expect(host!.textContent).not.toContain('Hold a chip and drag to reorder');
    act(() => root!.unmount());
    host!.remove();
    mount(<Harness initial={['A', 'B']} />);
    expect(host!.textContent).toContain('Hold a chip and drag to reorder');
  });

  it('a single item cannot be picked up (there is nowhere to put it)', () => {
    mount(<Harness initial={['Only']} />);
    ptr(host!.querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    expect(document.body.querySelector('body > .fixed')).toBeNull();
    ptr(window, 'pointerup', 20, 120);
  });
});

describe('incoming: the dashed slot of an item from another list', () => {
  it('is drawn at the slot, between the items, as big as the dragged item, and hidden from assistive technology', () => {
    mount(<Harness initial={['A', 'B', 'C']} extra={{ incoming: { slot: 1, w: 280, h: 72 } }} />);
    expect(rowsText()).toEqual(['A', '[slot]', 'B', 'C']);
    const slot = host!.querySelector<HTMLElement>('[data-drop-slot]')!;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.style.height).toBe('72px');
    expect(slot.className).toContain('border-dashed');
    expect(slot.className).toContain('w-full'); // a row
  });

  it('pills get the dragged item\'s width as well as its height', () => {
    mount(<Harness initial={['A', 'B']} rows={false} extra={{ incoming: { slot: 0, w: 120, h: 36 } }} />);
    const slot = host!.querySelector<HTMLElement>('[data-drop-slot]')!;
    expect([slot.style.width, slot.style.height]).toEqual(['120px', '36px']);
    expect(rowsText()).toEqual(['[slot]', 'A', 'B']);
  });

  it('a slot past the end is the last place and a negative one the first; it moves when the slot changes', () => {
    mount(<Harness initial={['A', 'B']} extra={{ incoming: { slot: 99, w: 10, h: 40 } }} />);
    expect(rowsText()).toEqual(['A', 'B', '[slot]']);
    act(() => root!.render(<Harness initial={['A', 'B']} extra={{ incoming: { slot: -3, w: 10, h: 40 } }} />));
    expect(rowsText()).toEqual(['[slot]', 'A', 'B']);
    act(() => root!.render(<Harness initial={['A', 'B']} extra={{ incoming: { slot: 1, w: 10, h: 40 } }} />));
    expect(rowsText()).toEqual(['A', '[slot]', 'B']);
    act(() => root!.render(<Harness initial={['A', 'B']} extra={{ incoming: null }} />));
    expect(host!.querySelector('[data-drop-slot]')).toBeNull();
  });

  it('an empty list is drawn while it has an incoming slot, and goes again when the slot does', () => {
    mount(<Harness initial={[]} extra={{ incoming: { slot: 0, w: 300, h: 44 } }} />);
    expect(host!.querySelector('ul[aria-label]')).not.toBeNull();
    expect(rowsText()).toEqual(['[slot]']);
    act(() => root!.render(<Harness initial={[]} extra={{ incoming: null }} />));
    expect(host!.querySelector('ul[aria-label]')).toBeNull();
  });
});

describe('register: the list shows its elements to the page that routes the drag', () => {
  it('hands out the list, the items in stored order, the dashed slot and the count, and says null when it goes away', () => {
    mount(<Harness initial={['A', 'B', 'C']} extra={{ register, incoming: { slot: 2, w: 300, h: 40 } }} />);
    expect(api).not.toBeNull();
    expect(api!.list()).toBe(host!.querySelector('ul[aria-label]'));
    expect(api!.count()).toBe(3);
    expect(api!.item(1)).toBe(rowEl('B'));
    expect(api!.item(5)).toBeNull();
    expect(api!.placeholder()).toBe(host!.querySelector('[data-drop-slot]'));
    act(() => root!.render(<Harness initial={['A', 'B', 'C']} extra={{ register }} />));
    expect(api!.placeholder()).toBeNull();
    act(() => root!.unmount());
    expect(registered.at(-1)).toBeNull();
    root = null;
  });

  it('the count follows the values without registering again', () => {
    function Two() {
      const [values, setValues] = useState<ChipValue[]>([{ text: 'A' }]);
      return <ChipInput<Hit> field="test|steps" presets={[]} values={values} onChange={setValues} rows reorderable register={register} />;
    }
    mount(<Two />);
    const first = registered.length;
    const input = host!.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(input, 'B,');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(api!.count()).toBe(2);
    expect(registered.length).toBe(first);
  });
});

describe('away: dragging an item out of the list', () => {
  it('a list with outside targets can be dragged from even with one item, and says how to (the hint shows from one item)', () => {
    mount(<Harness initial={['Only']} extra={{ away: awayOpts }} />);
    expect(host!.textContent).toContain('Hold a chip and drag to reorder');
    ptr(host!.querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    expect(calls).toEqual(['begin 0 300x40']);
    expect(document.body.querySelector('body > .fixed')).not.toBeNull();
    ptr(window, 'pointerup', 20, 120);
  });

  it('over an outside target the item\'s row closes up but stays mounted; a release hands the drop to the page and the values do not change', () => {
    mount(<Harness initial={['A', 'B', 'C']} extra={{ away: awayOpts }} />);
    const before = rowEl('A');
    ptr(before.querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 30);
    expect(before.className).not.toContain('size-0'); // still in the list while it is over it
    route = () => ({ kind: 'away', hit: { stage: 'B' }, vacate: true });
    ptr(window, 'pointermove', 500, 500);
    expect(rowEl('A')).toBe(before); // the element is the same one (a touch drag keeps sending its events to it)
    expect(before.className).toContain('absolute');
    expect(before.className).toContain('size-0');
    expect(before.className).not.toContain('w-full');
    ptr(window, 'pointerup', 500, 500);
    expect(calls).toEqual(['begin 0 300x40', 'end', 'drop 0 B']);
    expect(rowsText()).toEqual(['A', 'B', 'C']);
    expect(rowEl('A').className).not.toContain('size-0');
    expect(document.body.querySelector('body > .fixed')).toBeNull();
  });

  it('over nothing, or back over the list, the row is where it was and a release cancels', () => {
    mount(<Harness initial={['A', 'B', 'C']} extra={{ away: awayOpts }} />);
    ptr(rowEl('A').querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 30);
    route = () => ({ kind: 'nowhere' });
    ptr(window, 'pointermove', 500, 500);
    expect(rowEl('A').className).not.toContain('size-0');
    ptr(window, 'pointerup', 500, 500);
    expect(calls).toEqual(['begin 0 300x40', 'end']);
    expect(rowsText()).toEqual(['A', 'B', 'C']);
  });

  it('inside its own list it still reorders as before', () => {
    mount(<Harness initial={['A', 'B', 'C']} extra={{ away: awayOpts }} />);
    ptr(rowEl('A').querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 30);
    ptr(window, 'pointermove', 20, 130);
    ptr(window, 'pointerup', 20, 130);
    expect(rowsText()).toEqual(['B', 'C', 'A']);
    expect(calls).toEqual(['begin 0 300x40', 'end']);
  });
});

