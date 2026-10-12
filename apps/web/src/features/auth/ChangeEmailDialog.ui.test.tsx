import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError, api } from './api';
import { ChangeEmailDialog } from './ChangeEmailDialog';
import { useSession } from './session';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ user: { id: 'u1', email: 'old@example.com', emailVerified: true } as never, online: true });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.restoreAllMocks();
});

const onOpenChange = vi.fn();

async function mount() {
  onOpenChange.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ChangeEmailDialog open onOpenChange={onOpenChange} />));
}
// Radix puts the dialog in a portal on the page body.
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const field = (name: string) => dialog().querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const submitButton = () => dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!;

function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function send() {
  await act(async () => {
    dialog().querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
const fill = (email: string, password = 'My-password-1') => {
  typeInto(field('new-email'), email);
  typeInto(field('current-password'), password);
};

describe('Change my email (dialog)', () => {
  it('asks for the new address and the password, and explains that nothing changes until the link is opened', async () => {
    await mount();
    expect(dialog().textContent).toContain('Change your email');
    expect(dialog().textContent).toContain('Your email changes only when you open that link.');
    expect(field('new-email').type).toBe('email');
    expect(field('new-email').getAttribute('dir')).toBe('ltr');
    expect(field('current-password').type).toBe('password');
    expect(field('current-password').autocomplete).toBe('current-password');
    expect(submitButton().textContent).toBe('Send confirmation');
  });

  it('a bad address stops at the field, with no request', async () => {
    const request = vi.spyOn(api, 'requestEmailChange').mockResolvedValue({ ok: true });
    await mount();
    fill('not-an-email');
    await send();
    expect(request).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('Enter a valid email address.');
    expect(field('new-email').getAttribute('aria-invalid')).toBe('true');
    expect(dialog().textContent).not.toContain('Check your new inbox');
  });

  it('no password stops at the field', async () => {
    const request = vi.spyOn(api, 'requestEmailChange').mockResolvedValue({ ok: true });
    await mount();
    fill('new@example.com', '');
    await send();
    expect(request).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('Enter your password.');
  });

  it('success: sends the address (lower case) and the password, then says where the link went and that the old address keeps working', async () => {
    const request = vi.spyOn(api, 'requestEmailChange').mockResolvedValue({ ok: true });
    await mount();
    fill('  New.Address@Example.com ');
    await send();
    expect(request).toHaveBeenCalledWith('new.address@example.com', 'My-password-1');
    const text = dialog().textContent!;
    expect(text).toContain('Check your new inbox');
    expect(text).toContain('We sent a link to new.address@example.com. Your email changes when you open it.');
    expect(text).toContain('Until then, old@example.com keeps working to log in.');
    expect(dialog().querySelector('form')).toBeNull();
    // the password is not kept on screen
    expect(dialog().querySelector('input[type="password"]')).toBeNull();
    const done = [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Done')!;
    act(() => done.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('a wrong password is said at the password field and the dialog stays open', async () => {
    vi.spyOn(api, 'requestEmailChange').mockRejectedValue(new ApiError(403, 'invalid_credentials'));
    await mount();
    fill('new@example.com', 'wrong-pass-1');
    await send();
    expect(dialog().textContent).toContain('That password is not correct.');
    expect(field('current-password').getAttribute('aria-invalid')).toBe('true');
    expect(field('new-email').getAttribute('aria-invalid')).toBeNull();
    expect(dialog().textContent).not.toContain('Check your new inbox');
    // the typed values stay so a second try is one tap
    expect(field('new-email').value).toBe('new@example.com');
  });

  it('the address the account already has is said at the address field', async () => {
    vi.spyOn(api, 'requestEmailChange').mockRejectedValue(new ApiError(422, 'email_unchanged'));
    await mount();
    fill('old@example.com');
    await send();
    expect(dialog().textContent).toContain('That is already your email.');
    expect(field('new-email').getAttribute('aria-invalid')).toBe('true');
  });

  it('offline: the request fails with a calm sentence, and an offline device cannot press the button at all', async () => {
    vi.spyOn(api, 'requestEmailChange').mockRejectedValue(new ApiError(0, 'offline'));
    await mount();
    fill('new@example.com');
    await send();
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe('You are offline. Connect to the internet and try again.');
    act(() => useSession.setState({ online: false }));
    expect(submitButton().disabled).toBe(true);
  });

  it('too many tries shows the shared "wait a few minutes" sentence', async () => {
    vi.spyOn(api, 'requestEmailChange').mockRejectedValue(new ApiError(429, 'rate_limited'));
    await mount();
    fill('new@example.com');
    await send();
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain('Too many attempts');
  });

  it('offers "Did you mean" for a misspelt domain, one tap applies it, and nothing is offered for a correct address', async () => {
    const request = vi.spyOn(api, 'requestEmailChange').mockResolvedValue({ ok: true });
    await mount();
    typeInto(field('new-email'), 'dr.mona@gmial.com');
    const suggestion = dialog().querySelector<HTMLButtonElement>('[data-testid="email-suggestion"]')!;
    expect(suggestion.textContent).toBe('Did you mean dr.mona@gmail.com?');
    expect(suggestion.className).toContain('min-h-11');
    act(() => suggestion.click());
    expect(field('new-email').value).toBe('dr.mona@gmail.com');
    expect(dialog().querySelector('[data-testid="email-suggestion"]')).toBeNull();
    // it never blocks: the misspelt address can still be sent as it is
    typeInto(field('new-email'), 'dr.mona@gmial.com');
    typeInto(field('current-password'), 'My-password-1');
    await send();
    expect(request).toHaveBeenCalledWith('dr.mona@gmial.com', 'My-password-1');
  });

  it('is in Arabic when the app is', async () => {
    await i18n.changeLanguage('ar');
    await mount();
    expect(dialog().textContent).toContain('تغيير بريدك الإلكتروني');
    expect(submitButton().textContent).toBe('إرسال رابط التأكيد');
  });
});
