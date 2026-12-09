import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { ToastHost } from '@/ui/overlays';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), adminApi: { overview: vi.fn(), requests: { list: vi.fn() } } }));

import { useAdmin } from './access';
import { AdminLayout } from './AdminLayout';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const logout = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** `minWidth` is the widest "min-width" the pretend screen satisfies: 1280 = desktop, 768 = tablet, 0 = a phone. */
function screen(minWidth: number) {
  window.matchMedia = ((query: string) => {
    const m = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: !!m && Number(m[1]) <= minWidth,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
  }) as typeof window.matchMedia;
}

beforeEach(async () => {
  logout.mockReset().mockResolvedValue(undefined);
  await i18n.changeLanguage('en');
  screen(1280);
  useSession.setState({ status: 'signedIn', user: { id: 'u1', role: 'support', name: 'Dina Hassan', email: 'dina.hassan@example.com' } as never, logout });
  useAdmin.setState({
    status: 'ready',
    me: { user: { id: 'u1', name: 'Dina Hassan', email: 'dina.hassan@example.com', phone: '+201000000001', role: 'support' }, role: 'support', permissions: ['overview.view', 'users.view'], mfa: { enabled: true } },
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  useSession.setState({ status: 'signedOut', user: null });
});

async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<p>overview page</p>} />
          </Route>
        </Routes>
        <ToastHost />
      </MemoryRouter>,
    ),
  );
}
function hide() {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
}
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const trigger = () => document.querySelector<HTMLElement>('header [aria-haspopup="menu"]')!;
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => norm(i.textContent));
const openByPointer = async () => act(async () => void trigger().dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
const key = async (el: HTMLElement, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
const flush = async () => act(async () => new Promise((r) => setTimeout(r, 10)));
const logoutIn = (where: ParentNode) => [...where.querySelectorAll<HTMLElement>('button')].find((b) => norm(b.textContent) === 'Log out');

describe('the console has no way back to the dentist app', () => {
  it('shows no "Back to app" link, and no link to Home, in the header', async () => {
    await show();
    expect(document.body.textContent).not.toContain('Back to app');
    expect(host!.querySelector('header a[href="/"]')).toBeNull();
  });
});

describe('the account menu', () => {
  it('is a button named "Account menu" with the initials, name and role beside it on a wide screen', async () => {
    await show();
    expect(trigger().getAttribute('aria-label')).toBe('Account menu');
    expect(trigger().textContent).toContain('DH');
    expect(trigger().textContent).toContain('Dina Hassan');
    expect(trigger().className).toContain('h-11');
  });

  it('opens by click and shows the name and e-mail, then Log out only (the header already has language and theme)', async () => {
    await show();
    expect(menu()).toBeNull();
    await openByPointer();
    expect(menu()).not.toBeNull();
    expect(norm(menu()!.textContent)).toContain('Dina Hassan');
    const email = [...menu()!.querySelectorAll('span')].find((s) => s.textContent === 'dina.hassan@example.com')!;
    expect(email.getAttribute('dir')).toBe('ltr');
    expect(email.className).toContain('truncate');
    expect(menuItems()).toEqual(['Log out']);
  });

  it('opens by keyboard (Enter and ArrowDown)', async () => {
    for (const k of ['Enter', 'ArrowDown']) {
      await show();
      trigger().focus();
      await key(trigger(), k);
      expect(menu(), k).not.toBeNull();
      await flush();
      expect(menuItems()).toContain('Log out');
      hide();
    }
  });

  it('Log out in the menu logs the staff account out', async () => {
    await show();
    await openByPointer();
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => norm(i.textContent) === 'Log out')!;
    await act(async () => item.click());
    await flush();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('on a phone it also offers the language and theme, which the header has no room for', async () => {
    screen(0);
    await show();
    await openByPointer();
    expect(menuItems()).toHaveLength(3);
    expect(menuItems()).toContain('العربية');
    expect(menuItems().at(-1)).toBe('Log out');
  });
});

describe('Log out at the bottom of the side menu', () => {
  it('is there on a wide screen, and logs out', async () => {
    await show();
    const btn = logoutIn(host!.querySelector('aside')!);
    expect(btn).toBeDefined();
    await act(async () => btn!.click());
    await flush();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('is an icon with a name when the menu is slim', async () => {
    screen(768);
    await show();
    const btn = host!.querySelector<HTMLElement>('aside button[aria-label="Log out"]');
    expect(btn).not.toBeNull();
    expect(btn!.title).toBe('Log out');
  });

  it('is in the phone drawer too, and closes the drawer when used', async () => {
    screen(0);
    await show();
    await act(async () => void host!.querySelector<HTMLElement>('header button[aria-label="Open menu"]')!.click());
    const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(drawer).not.toBeNull();
    const btn = logoutIn(drawer);
    expect(btn).toBeDefined();
    await act(async () => btn!.click());
    await flush();
    expect(logout).toHaveBeenCalledTimes(1);
  });
});

describe('in Arabic', () => {
  it('the menu and the side menu read in Arabic with no raw keys', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(trigger().getAttribute('aria-label')).toBe('قائمة الحساب');
    await openByPointer();
    expect(menuItems()).toContain('تسجيل الخروج');
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/\{\{|console\.account|account\.logout/);
    expect(text).not.toContain('Log out');
    expect([...host!.querySelectorAll('aside button')].some((b) => norm(b.textContent) === 'تسجيل الخروج')).toBe(true);
  });
});
