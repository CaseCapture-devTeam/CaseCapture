import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const register = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
vi.mock('./session', () => ({
  useSession: (sel: (s: unknown) => unknown) => sel({ register, notice: null, clearNotice: () => undefined }),
}));

import RegisterPage from './RegisterPage';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  register.mockClear();
  await i18n.changeLanguage('en');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/register']}>
        <RegisterPage />
      </MemoryRouter>,
    ),
  );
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
const email = () => host!.querySelector<HTMLInputElement>('input[name="email"]')!;
const suggestion = () => host!.querySelector<HTMLButtonElement>('[data-testid="email-suggestion"]');

describe('Register page: "Did you mean gmail.com?"', () => {
  it('stays quiet for a correct address and while nothing is typed', () => {
    expect(suggestion()).toBeNull();
    typeInto(email(), 'dr.mona@gmail.com');
    expect(suggestion()).toBeNull();
  });

  it('offers the corrected address under the field, and one tap puts it in', () => {
    typeInto(email(), 'dr.mona@gmial.com');
    expect(suggestion()!.textContent).toBe('Did you mean dr.mona@gmail.com?');
    expect(suggestion()!.className).toContain('min-h-11');
    act(() => suggestion()!.click());
    expect(email().value).toBe('dr.mona@gmail.com');
    expect(suggestion()).toBeNull();
  });

  it('reads in Arabic, with the address kept left-to-right', async () => {
    await i18n.changeLanguage('ar');
    typeInto(email(), 'dr.mona@hotmial.com');
    expect(suggestion()!.textContent).toBe('هل تقصد dr.mona@hotmail.com؟');
    expect(suggestion()!.querySelector('b')!.getAttribute('dir')).toBe('ltr');
  });

  it('never blocks the sign-up: the misspelt address is sent as typed when the dentist ignores the hint', async () => {
    typeInto(host!.querySelector<HTMLInputElement>('input[name="name"]')!, 'Dr Mona Ali');
    typeInto(host!.querySelector<HTMLInputElement>('input[name="phone"]')!, '01012345678');
    typeInto(email(), 'mona@gmial.com');
    typeInto(host!.querySelector<HTMLInputElement>('input[name="password"]')!, 'goodpass1');
    act(() => host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((b) => b.click()));
    expect(suggestion()).not.toBeNull();
    await act(async () => {
      host!.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]![0]).toMatchObject({ email: 'mona@gmial.com' });
  });
});
