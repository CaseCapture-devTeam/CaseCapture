import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ConfirmHost, Dialog, Menu, confirmDialog } from './overlays';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
});
beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});

function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
}

describe('Menu', () => {
  it('runs the chosen action only after the menu has closed (next tick), and is not modal', async () => {
    const order: string[] = [];
    const onSelect = vi.fn(() => void order.push('action'));
    mount(
      <Menu
        open
        onOpenChange={(o) => {
          if (!o) order.push('closed');
        }}
        trigger={<button>more</button>}
        items={[{ label: 'Move to trash', onSelect }]}
      />,
    );
    const item = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(item).toBeTruthy();
    act(() => item.click());
    // Not in the same tick as the click: the menu closes first.
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(order[0]).toBe('closed');
    // A modal menu would have switched the page off.
    expect(document.body.style.pointerEvents).toBe('');
  });

  it('an optional header sits above the items and is not a menu item', () => {
    mount(<Menu open trigger={<button>more</button>} header={<span>Dina · dina@example.com</span>} items={[{ label: 'Log out', onSelect: () => undefined }]} />);
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(['Log out']);
    expect(document.querySelector('[role="menu"]')!.textContent).toContain('dina@example.com');
  });

  it('a failing action is reported with a toast and does not crash', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(<Menu open trigger={<button>more</button>} items={[{ label: 'Boom', onSelect: () => Promise.reject(new Error('nope')) }]} />);
    act(() => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('confirm dialogs', () => {
  it('a second question waits for the first instead of replacing it', async () => {
    mount(<ConfirmHost />);
    let first: boolean | undefined;
    let second: boolean | undefined;
    act(() => {
      void confirmDialog({ title: 'First?' }).then((v) => (first = v));
      void confirmDialog({ title: 'Second?' }).then((v) => (second = v));
    });
    expect(document.body.textContent).toContain('First?');
    expect(document.body.textContent).not.toContain('Second?');

    const confirmBtn = () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Confirm')!;
    await act(async () => confirmBtn().click());
    expect(first).toBe(true);
    expect(document.body.textContent).toContain('Second?');
    expect(second).toBeUndefined();

    const cancel = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!;
    await act(async () => cancel.click());
    expect(second).toBe(false);
  });
});

describe('Dialog', () => {
  it('gives focus back to the button that opened it when it closes', async () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button id="opener" onClick={() => setOpen(true)}>
            Recharge
          </button>
          <Dialog open={open} onOpenChange={setOpen} title="Recharge credits" />
        </>
      );
    }
    mount(<Host />);
    const opener = document.getElementById('opener') as HTMLButtonElement;
    opener.focus();
    await act(async () => opener.click());
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.activeElement).not.toBe(opener);

    const close = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!;
    await act(async () => close.click());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(document.activeElement).toBe(opener);
  });
});
