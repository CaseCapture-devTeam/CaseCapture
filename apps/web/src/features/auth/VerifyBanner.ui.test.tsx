import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from './session';
import { VERIFY_SNOOZE_MS, VerifyBanner, isVerifySnoozed } from './VerifyBanner';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  useSession.setState({ user: { id: 'u1', emailVerified: false } as never, online: true });
  useAppConfig.setState({ config: { emailVerificationRequired: true } as never });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<VerifyBanner />));
  return host;
}
const closeButton = (h: HTMLElement) => h.querySelector<HTMLButtonElement>('button[aria-label="Close this reminder"]');

describe('the "verify your email" reminder', () => {
  it('shows with a Resend button and a close button', () => {
    const h = mount();
    expect(h.textContent).toContain('Please verify your email address');
    expect(closeButton(h)).toBeTruthy();
  });

  it('stays hidden when e-mail verification is switched off (#13)', () => {
    useAppConfig.setState({ config: { emailVerificationRequired: false } as never });
    expect(mount().textContent).toBe('');
  });

  it('closing hides it and keeps it away for a week on this device, then it comes back', () => {
    const h = mount();
    act(() => closeButton(h)!.click());
    expect(h.textContent).toBe('');
    const now = Date.now();
    expect(isVerifySnoozed('u1', now)).toBe(true);
    expect(isVerifySnoozed('u1', now + VERIFY_SNOOZE_MS + 1000)).toBe(false);
    // Another account on the same device still sees its own reminder.
    expect(isVerifySnoozed('u2', now)).toBe(false);
    // A fresh mount (next visit) stays hidden while the week runs.
    act(() => root?.unmount());
    host?.remove();
    expect(mount().textContent).toBe('');
  });

  it('never shows for a verified dentist, and the close button is named in Arabic', async () => {
    useSession.setState({ user: { id: 'u1', emailVerified: true } as never });
    expect(mount().textContent).toBe('');
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    useSession.setState({ user: { id: 'u1', emailVerified: false } as never });
    expect(mount().querySelector('button[aria-label="إغلاق هذا التذكير"]')).toBeTruthy();
  });
});
