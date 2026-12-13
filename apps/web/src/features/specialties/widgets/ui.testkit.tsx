/** Small helpers for the widgets' component tests (react-dom + act, like the other UI tests in the app). Never imported by app code. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { rootOf } from '@casecapture/shared';
import { groupOfRoot } from './teeth/groups';

let root: Root | null = null;
let host: HTMLElement | null = null;

export function setupDom() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
  // jsdom has no layout: give Radix something to measure.
  (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
}

export function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
  return host;
}

export function unmount() {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
}

export const $ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document): T | null => within.querySelector<T>(sel);
export const $$ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document): T[] => [...within.querySelectorAll<T>(sel)];

export const click = (el: Element | null) => {
  if (!el) throw new Error('click: element not found');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
};

export const key = (el: Element | null, k: string) => {
  if (!el) throw new Error('key: element not found');
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
};

export const typeInto = (input: HTMLInputElement | null, value: string) => {
  if (!input) throw new Error('typeInto: input not found');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    input.focus();
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

export const blur = (el: HTMLElement | null) => {
  if (!el) throw new Error('blur: element not found');
  act(() => {
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

/** Find a button by its visible text or aria-label. */
export const button = (name: string | RegExp, within: ParentNode = document): HTMLButtonElement | null =>
  $$<HTMLButtonElement>('button', within).find((b) => {
    const text = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
    return typeof name === 'string' ? text === name : name.test(text);
  }) ?? null;

export const flush = async (ms = 0) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
};

/** The search field of an open option picker. */
export const searchBox = (within: ParentNode = document) => $<HTMLInputElement>('[data-option-search]', within);

/** Reach any option from the first screen of the picker: type its name into the search field and tap the best match (or the row of `id`). */
export const chooseBySearch = (within: ParentNode, text: string, id?: string) => {
  typeInto(searchBox(within), text);
  click(id ? $(`[data-result][data-option="${id}"]`, within) : $('[data-result]', within));
};

/** From the first screen of the picker: Browse all by specialty, then the tile of the group the root belongs to. Leaves you on that group's items. */
export const browseTo = (within: ParentNode, side: 'findings' | 'plan', id: string) => {
  click($('[data-browse]', within));
  click($(`[data-group-tile="${groupOfRoot(side, rootOf(id))}"]`, within));
};
