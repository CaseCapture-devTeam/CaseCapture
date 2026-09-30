import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { ChipInput, type ChipValue } from './ChipInput';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: ChipValue[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function Harness({ initial = [], onToggle }: { initial?: ChipValue[]; onToggle?: (i: number) => void }) {
  const [values, setValues] = useState<ChipValue[]>(initial);
  latest = values;
  return (
    <ChipInput
      field="test|field"
      presets={['Braces', 'Aligners', 'Class II, div 1']}
      values={values}
      onChange={setValues}
      onToggle={onToggle}
      isOn={(_v, i) => i === 0}
    />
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
});
