import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const unsubscribe = vi.fn<(token: string) => Promise<{ ok: true }>>();
vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return { ...original, api: { ...original.api, unsubscribe: (token: string) => unsubscribe(token) } };
});

import UnsubscribePage from './UnsubscribePage';
import { ApiError } from './api';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  unsubscribe.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function show(search: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/unsubscribe${search}`]}>
        <UnsubscribePage />
      </MemoryRouter>,
    ),
  );
  return host;
}
const text = () => host!.textContent ?? '';
const buttons = () => [...host!.querySelectorAll('button')].map((b) => b.textContent);

describe('the public unsubscribe page', () => {
  it('unsubscribes with the token from the link and says so in English', async () => {
    unsubscribe.mockResolvedValue({ ok: true });
    await show('?token=abc.def');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledWith('abc.def');
    expect(text()).toContain('You will no longer receive tips and offers by email.');
    // turning it back on needs a sign-in: the page points to Settings instead of offering a one-click undo
    expect(text()).toContain('Sign in and tick');
    expect(buttons()).toContain('Sign in to change this');
    expect(host!.querySelector('a[href="/settings"]')).not.toBeNull();
  });

  it('says it in Arabic too, with the same promise', async () => {
    await i18n.changeLanguage('ar');
    unsubscribe.mockResolvedValue({ ok: true });
    await show('?token=ar.token');
    expect(text()).toContain('لن تصلك بعد الآن نصائح وعروض بالبريد الإلكتروني.');
    expect(buttons()).toContain('سجّل الدخول لتغيير ذلك');
  });

  it('shows what is happening while the request is out', async () => {
    let finish!: () => void;
    unsubscribe.mockReturnValue(new Promise((resolve) => (finish = () => resolve({ ok: true }))));
    await show('?token=slow.token');
    expect(text()).toContain('Updating your choice');
    await act(async () => finish());
    expect(text()).toContain('You are unsubscribed');
  });

  it('a link without a token never calls the server and offers no retry', async () => {
    await show('');
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(text()).toContain('We could not use this link');
    expect(buttons()).not.toContain('Try again');
  });

  it('a refused link shows a calm message and "Try again" asks again', async () => {
    unsubscribe.mockRejectedValueOnce(new ApiError(400, 'invalid_token', 'bad'));
    await show('?token=bad.token');
    expect(text()).toContain('We could not use this link');
    expect(text()).not.toContain('invalid_token');
    unsubscribe.mockResolvedValueOnce({ ok: true });
    await act(async () => {
      [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click();
    });
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(text()).toContain('You are unsubscribed');
  });
});
