import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError, api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { ToastHost } from '@/ui/overlays';

const me = vi.fn();
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), adminApi: { me: (...a: unknown[]) => me(...a), overview: vi.fn(), requests: { list: vi.fn() } } }));

import { useAdmin } from './access';
import { AdminGate } from './AdminGate';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const logout = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  me.mockReset();
  logout.mockReset().mockResolvedValue(undefined);
  await i18n.changeLanguage('en');
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  vi.restoreAllMocks();
  useAdmin.getState().reset();
  useSession.setState({ status: 'signedOut', user: null, mfaSetupRequired: false });
});

const signIn = (role: string) => useSession.setState({ status: 'signedIn', user: { id: `u-${role}`, role, name: 'Someone', email: 'someone@example.com' } as never, logout, mfaSetupRequired: false });

async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <AdminGate>
          <p>the console</p>
        </AdminGate>
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const buttons = () => [...host!.querySelectorAll<HTMLElement>('button')];
const byText = (label: string) => buttons().find((b) => b.textContent?.replace(/\s+/g, ' ').trim() === label);
const linkTexts = () => [...host!.querySelectorAll('a')].map((a) => a.textContent?.trim());

describe('AdminGate: no access', () => {
  it('a staff account that the server refuses gets Log out, and no way back to the dentist app', async () => {
    me.mockRejectedValue(new ApiError(403, 'forbidden'));
    signIn('support');
    await show();
    expect(host!.textContent).toContain('only for the CaseCapture team');
    expect(linkTexts()).not.toContain('Back to app');
    expect(byText('Back to app')).toBeUndefined();
    await act(async () => byText('Log out')!.click());
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('a dentist who typed /admin keeps "Back to app" and has no Log out here', async () => {
    me.mockRejectedValue(new ApiError(403, 'forbidden'));
    signIn('user');
    await show();
    expect(byText('Back to app')).toBeDefined();
    expect(host!.querySelector('a[href="/"]')).not.toBeNull();
    expect(byText('Log out')).toBeUndefined();
  });
});

describe('AdminGate: the console cannot load', () => {
  it('a staff account can still log out from the error screen', async () => {
    me.mockRejectedValue(new ApiError(500, 'server_error'));
    signIn('owner');
    await show();
    expect(byText('Try again')).toBeDefined();
    await act(async () => byText('Log out')!.click());
    expect(logout).toHaveBeenCalledTimes(1);
  });
});

describe('AdminGate: two-step login set-up', () => {
  it('Log out is on the scan step, with no "back to the app" way out', async () => {
    vi.spyOn(api, 'mfaSetup').mockReturnValue(new Promise(() => undefined));
    signIn('owner');
    useSession.setState({ mfaSetupRequired: true });
    await show();
    expect(host!.textContent).toContain('6-digit code');
    expect(host!.querySelector('a[href="/"]')).toBeNull();
    await act(async () => byText('Log out')!.click());
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('Log out is in Arabic too, with no raw keys', async () => {
    vi.spyOn(api, 'mfaSetup').mockReturnValue(new Promise(() => undefined));
    await i18n.changeLanguage('ar');
    signIn('owner');
    useSession.setState({ mfaSetupRequired: true });
    await show();
    expect(byText('تسجيل الخروج')).toBeDefined();
    expect(host!.textContent).not.toMatch(/\{\{|console\.mfa|account\.logout/);
  });
});
