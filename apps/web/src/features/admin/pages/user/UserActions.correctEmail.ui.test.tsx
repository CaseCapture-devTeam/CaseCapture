import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { billingApi } from '@/features/billing/api';
import { ApiError } from '@/features/auth/api';
import { adminApi } from '../../api';
import { UserActionDialogs } from './UserActions';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.spyOn(billingApi, 'plans').mockResolvedValue({ plans: [] } as never);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.restoreAllMocks();
});

const detail = { profile: { id: 'user-1', name: 'Dr Ali', email: 'dr.ali@gmial.com' }, quota: { trial: { limit: 3, used: 0 } }, subscriptions: { current: null } };
const onClose = vi.fn();
const onPatched = vi.fn();

async function mount() {
  onClose.mockClear();
  onPatched.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <UserActionDialogs action="correctEmail" detail={detail as never} onClose={onClose} onPatched={onPatched} onReload={vi.fn()} />
      </MemoryRouter>,
    ),
  );
}
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const input = () => dialog().querySelector<HTMLInputElement>('#correct-email')!;
const save = () => [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Save e-mail')!;
function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Console: Correct e-mail', () => {
  it('shows what the address is now and keeps Save closed until the new one looks like an address', async () => {
    await mount();
    expect(dialog().textContent).toContain('Correct the e-mail of Dr Ali');
    expect(dialog().textContent).toContain('Now: dr.ali@gmial.com');
    expect(dialog().textContent).toContain('No mail is sent.');
    const correct = vi.spyOn(adminApi.users, 'correctEmail').mockResolvedValue({ email: 'x', emailVerified: false });
    typeInto(input(), 'dr.ali@');
    await act(async () => save().click());
    expect(correct).not.toHaveBeenCalled();
  });

  it('saves, tells the page the address changed (and is no longer verified) and closes', async () => {
    await mount();
    const correct = vi.spyOn(adminApi.users, 'correctEmail').mockResolvedValue({ email: 'dr.ali@gmail.com', emailVerified: false });
    typeInto(input(), '  dr.ali@gmail.com ');
    await act(async () => save().click());
    expect(correct).toHaveBeenCalledWith('user-1', 'dr.ali@gmail.com');
    const patch = onPatched.mock.calls[0]![0] as (d: typeof detail & { profile: Record<string, unknown> }) => { profile: Record<string, unknown> };
    expect(patch(detail as never).profile).toMatchObject({ email: 'dr.ali@gmail.com', emailVerified: false });
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the dialog open and says why when the address is taken', async () => {
    await mount();
    vi.spyOn(adminApi.users, 'correctEmail').mockRejectedValue(new ApiError(409, 'email_taken'));
    typeInto(input(), 'taken@example.com');
    await act(async () => save().click());
    expect(dialog().textContent).toContain('An account with this email already exists.');
    expect(onClose).not.toHaveBeenCalled();
    expect(input().value).toBe('taken@example.com');
  });

  it('is in Arabic when the console is', async () => {
    await i18n.changeLanguage('ar');
    await mount();
    expect(dialog().textContent).toContain('تصحيح البريد الإلكتروني لـ Dr Ali');
    expect(input().getAttribute('dir')).toBe('ltr');
  });
});
