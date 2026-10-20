import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { ToastHost } from '@/ui/overlays';

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), adminApi: { overview: vi.fn(), requests: { list: vi.fn() } } }));

import { useAdmin } from './access';
import { AdminLayout } from './AdminLayout';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function desktop() {
  window.matchMedia = ((query: string) => {
    const m = /min-width:\s*(\d+)px/.exec(query);
    return { matches: !!m && Number(m[1]) <= 1280, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
}

const PAGES = ['users', 'support', 'settings', 'usage', 'issues', 'audit', 'requests', 'subscriptions', 'plans', 'finance', 'marketing', 'messaging', 'insights', 'content', 'team', 'portfolios'];

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

/** The console as the Developer signs in: every page is a stub, so what is tested is the menu and which addresses open. */
async function show(path: string) {
  useSession.setState({ status: 'signedIn', user: { id: 'u1', role: 'viewer', name: 'Dina Developer', email: 'dina@example.com' } as never, logout: vi.fn() });
  useAdmin.setState({
    status: 'ready',
    me: { user: { id: 'u1', name: 'Dina Developer', email: 'dina@example.com', phone: '+201000000001', role: 'developer' }, role: 'developer', permissions: [...DEFAULT_ROLE_PERMISSIONS.developer], mfa: { enabled: true } },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<p>overview page</p>} />
            {PAGES.map((p) => (
              <Route key={p} path={`${p}/*`} element={<p>{p} page</p>} />
            ))}
          </Route>
        </Routes>
        <Where />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
}

beforeEach(async () => {
  desktop();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  useSession.setState({ status: 'signedOut', user: null });
});

const menuLabels = () => [...document.querySelectorAll<HTMLElement>('nav[aria-label] a')].filter((a) => a.closest('aside')).map((a) => (a.textContent ?? '').replace(/\s+/g, ' ').trim());
const where = () => document.querySelector('[data-testid="where"]')!.textContent;

describe.each(['en', 'ar'] as const)('the console as a Developer (%s)', (lang) => {
  const label = (key: string) => i18n.t(`console.nav.${key}`, { lng: lang });

  it('shows exactly Users (dentists), Support inbox, Settings, Usage & hosting, Issues and the Audit log, and nothing else', async () => {
    await i18n.changeLanguage(lang);
    await show('/admin/users');
    expect(menuLabels().sort()).toEqual([label('users'), label('support'), label('settings'), label('usage'), label('issues'), label('audit')].sort());
    for (const hidden of ['overview', 'requests', 'subscriptions', 'plans', 'finance', 'marketing', 'messaging', 'insights', 'content', 'team', 'portfolios']) {
      expect(menuLabels(), hidden).not.toContain(label(hidden));
    }
    // the English names are the ones agreed with the owner
    if (lang === 'en') expect(menuLabels().sort()).toEqual(['Audit log', 'Issues', 'Settings', 'Support inbox', 'Usage & hosting', 'Users'].sort());
  });

  it('the role shows as Developer in the account menu and the page of an allowed address opens', async () => {
    await i18n.changeLanguage(lang);
    await show('/admin/usage');
    expect(where()).toBe('/admin/usage');
    expect(document.body.textContent).toContain('usage page');
    expect(document.body.textContent).toContain(i18n.t('console.roles.developer', { lng: lang }));
  });

  it.each(['/admin/requests', '/admin/subscriptions', '/admin/plans', '/admin/finance', '/admin/marketing', '/admin/messaging', '/admin/insights', '/admin/content', '/admin/team', '/admin/portfolios'])(
    'typing %s sends the Developer to the first page they can use, and shows nothing of that page',
    async (path) => {
      await i18n.changeLanguage(lang);
      await show(path);
      expect(where()).toBe('/admin/users');
      expect(document.body.textContent).toContain('users page');
      expect(document.body.textContent).not.toContain(`${path.split('/')[2]} page`);
    },
  );

  it('the overview address sends the Developer to Users too', async () => {
    await i18n.changeLanguage(lang);
    await show('/admin');
    expect(where()).toBe('/admin/users');
    expect(document.body.textContent).not.toContain('overview page');
  });
});
