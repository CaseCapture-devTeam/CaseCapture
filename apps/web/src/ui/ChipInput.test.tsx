import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { useLearning } from '@/features/learning/engine';
import { ChipInput, type ChipValue } from './ChipInput';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: ChipValue[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => useLearning.setState({ items: new Map(), pairs: new Map() }));
afterEach(() => {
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
    beforeEach(() => {
      // One row, 50x30 chips every 60px, in their current DOM order.
      HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
        const x = [...this.parentElement!.children].indexOf(this) * 60;
        return { left: x, right: x + 50, top: 0, bottom: 30, width: 50, height: 30, x, y: 0, toJSON: () => ({}) } as DOMRect;
      };
    });
    afterEach(() => {
      HTMLLIElement.prototype.getBoundingClientRect = origRect;
      vi.useRealTimers();
    });
    const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
      act(() => {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
        Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
        target.dispatchEvent(e);
      });

    it('mouse: dragging the first chip past the last one reorders once and does not toggle highlight', () => {
      const el = mount(<Reorder initial={three} />);
      ptr(mainOf(el, 'A'), 'pointerdown', 10, 10);
      ptr(window, 'pointermove', 12, 10); // under 4px: still a click
      expect(document.body.querySelector('.fixed')).toBeNull();
      ptr(window, 'pointermove', 200, 10);
      expect(document.body.querySelector('.fixed')).not.toBeNull(); // lifted chip follows the pointer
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
  });

  it('names the text box after the section it belongs to', () => {
    const el = mount(<ChipInput field="test|field" presets={[]} values={[]} onChange={() => undefined} label="Extractions" />);
    expect(el.querySelector('input')!.getAttribute('aria-label')).toBe('Extractions');
  });
});
