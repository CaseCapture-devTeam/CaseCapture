import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError, api } from './api';
import ConfirmEmailPage from './ConfirmEmailPage';
import { useSession } from './session';

let root: Root | null = null;
let host: HTMLElement | null = null;
let refresh: ReturnType<typeof vi.fn>;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  refresh = vi.fn(async () => undefined);
  useSession.setState({ status: 'signedOut', user: null, refresh: refresh as never });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.restoreAllMocks();
});

/** Each test uses its own link: the page asks once per link (a link works once). */
async function open(answer: Promise<{ ok: true; email: string }>, search?: string) {
  const token = `link-${++n}`;
  const spy = vi.spyOn(api, 'confirmEmail').mockReturnValue(answer);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/confirm-email${search ?? `?token=${token}`}`]}>
        <ConfirmEmailPage />
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
  });
  return { spy, token };
}
const text = () => host!.textContent ?? '';

describe('the page the confirmation link opens', () => {
  it('while it works: says so, asks the server once with the link\'s token', async () => {
    const { spy, token } = await open(new Promise(() => undefined));
    expect(text()).toContain('Confirming your new email…');
    expect(host!.querySelector('a')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(token);
  });

  it('done: names the new address and points to log in when nobody is signed in on this device', async () => {
    await open(Promise.resolve({ ok: true, email: 'new@example.com' }));
    expect(text()).toContain('Your email is changed');
    expect(text()).toContain('Your email is now new@example.com. Use it to log in from now on.');
    const link = host!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/login');
    expect(link.textContent).toBe('Go to log in');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('done while signed in: refreshes the session so the new address shows, and the button goes to the app', async () => {
    useSession.setState({ status: 'signedIn' });
    await open(Promise.resolve({ ok: true, email: 'new@example.com' }));
    expect(refresh).toHaveBeenCalledTimes(1);
    const link = host!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/');
    expect(link.textContent).toBe('Continue');
  });

  it('an invalid, used or expired link says so and does not refresh anything', async () => {
    await open(Promise.reject(new ApiError(400, 'invalid_token')));
    expect(text()).toContain('We could not confirm this link');
    expect(text()).toContain('This link is invalid, already used, or expired.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('an address that someone else took meanwhile has its own words', async () => {
    await open(Promise.reject(new ApiError(409, 'email_taken')));
    expect(text()).toContain('That email is already used');
    expect(text()).toContain('nothing was changed');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a link with no token is an invalid link and asks the server nothing', async () => {
    const { spy } = await open(Promise.resolve({ ok: true, email: 'x@example.com' }), '');
    expect(text()).toContain('We could not confirm this link');
    expect(spy).not.toHaveBeenCalled();
  });

  it('offline is said as offline, not as a bad link', async () => {
    await open(Promise.reject(new ApiError(0, 'offline')));
    expect(text()).toContain('You are offline.');
    expect(text()).not.toContain('invalid');
  });

  it('is in Arabic when the app is', async () => {
    await i18n.changeLanguage('ar');
    await open(Promise.resolve({ ok: true, email: 'new@example.com' }));
    expect(text()).toContain('تم تغيير بريدك');
    expect(text()).toContain('new@example.com');
  });
});
