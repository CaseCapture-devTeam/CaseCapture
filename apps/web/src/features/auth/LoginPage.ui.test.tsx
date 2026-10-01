import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const login = vi.fn(async (..._a: unknown[]) => ({ kind: 'done' as const }));
vi.mock('./session', () => ({
  useSession: (sel: (s: unknown) => unknown) => sel({ login, notice: null, clearNotice: () => undefined }),
}));
vi.mock('./lastIdentifier', () => ({ loadLastIdentifier: async () => 'last@example.com' }));
vi.mock('./MfaStep', () => ({ MfaStep: () => null }));

import LoginPage from './LoginPage';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  login.mockClear();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('LoginPage', () => {
  it('pre-fills the last account, shows "Remember me" ticked (44px target), and sends the choice', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const remember = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(remember.checked).toBe(true);
    expect(remember.closest('label')!.textContent).toMatch(/remember me on this device/i);
    expect(remember.closest('label')!.className).toContain('min-h-11');

    const identifier = host.querySelector<HTMLInputElement>('input[name="username"]')!;
    expect(identifier.value).toBe('last@example.com');

    typeInto(host.querySelector<HTMLInputElement>('input[name="password"]')!, 'secret-pass-1');
    act(() => remember.click());
    expect(remember.checked).toBe(false);
    await act(async () => {
      host!.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(login).toHaveBeenCalledWith('last@example.com', 'secret-pass-1', false);
  });
});
