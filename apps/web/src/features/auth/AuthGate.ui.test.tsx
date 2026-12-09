import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthGate, PublicOnly } from './AuthGate';
import { useSession } from './session';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  useSession.setState({ status: 'signedOut', user: null });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useSession.setState({ status: 'signedOut', user: null });
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}

/** The same shape as the real router: a login route, then the signed-in app with Home, a case list, Settings and the console. */
function mount(path: string, state?: unknown) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[{ pathname: path, state }]}>
        <Where />
        <Routes>
          <Route
            path="/login"
            element={
              <PublicOnly>
                <p data-testid="login">login screen</p>
              </PublicOnly>
            }
          />
          <Route
            path="/register"
            element={
              <PublicOnly>
                <p data-testid="register">register screen</p>
              </PublicOnly>
            }
          />
          <Route element={<AuthGate>{() => <Outlet />}</AuthGate>}>
            <Route path="/first-run" element={<p data-testid="first-run">first run</p>} />
            <Route
              path="/"
              element={
                <p data-testid="home">
                  home <Link to="/admin">to console</Link>
                </p>
              }
            />
            <Route path="/cases" element={<p data-testid="cases">cases</p>} />
            <Route path="/settings" element={<p data-testid="settings">settings</p>} />
            <Route
              path="/admin"
              element={
                <p data-testid="console">
                  console <Link to="/">to home</Link> <Link to="/cases">to cases</Link>
                </p>
              }
            />
            <Route path="/admin/insights" element={<p data-testid="insights">insights</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}
const where = () => host!.querySelector('[data-testid="where"]')!.textContent;
const signIn = (role: string) => useSession.setState({ status: 'signedIn', user: { id: `u-${role}`, role } as never });
const click = (label: string) => act(() => [...host!.querySelectorAll('a')].find((a) => a.textContent === label)!.click());

describe('where people land after signing in', () => {
  it('a staff account that signs in with nowhere in particular to go opens the Owner Console', () => {
    mount('/login');
    expect(where()).toBe('/login');
    act(() => signIn('owner'));
    expect(where()).toBe('/admin');
    expect(host!.querySelector('[data-testid="console"]')).not.toBeNull();
  });

  it('a staff account sent to the login from "/" also lands in the console', () => {
    mount('/');
    expect(where()).toBe('/login');
    act(() => signIn('manager'));
    expect(where()).toBe('/admin');
  });

  it('a staff account that was heading to a dentist page lands in the console instead', () => {
    mount('/login', { from: '/cases' });
    act(() => signIn('owner'));
    expect(where()).toBe('/admin');
  });

  it('a staff account that was heading to a console page goes there', () => {
    mount('/login', { from: '/admin/insights' });
    act(() => signIn('owner'));
    expect(where()).toBe('/admin/insights');
  });

  it('a dentist goes Home, or back to where they were heading', () => {
    mount('/login');
    act(() => signIn('user'));
    expect(where()).toBe('/');
    expect(host!.querySelector('[data-testid="home"]')).not.toBeNull();

    act(() => root?.unmount());
    host?.remove();
    useSession.setState({ status: 'signedOut', user: null });
    mount('/login', { from: '/cases' });
    act(() => signIn('user'));
    expect(where()).toBe('/cases');
  });

  it('a "from" that leaves the app is ignored', () => {
    mount('/login', { from: '//evil.example' });
    act(() => signIn('user'));
    expect(where()).toBe('/');
  });

  it('a dentist who just registered starts with the sample case, not the film', () => {
    mount('/register');
    act(() => signIn('user'));
    expect(where()).toBe('/first-run');
    expect(host!.querySelector('[data-testid="first-run"]')).not.toBeNull();
  });

  it('a "from" on the register page is still followed', () => {
    mount('/register', { from: '/cases' });
    act(() => signIn('user'));
    expect(where()).toBe('/cases');
  });
});

describe('a staff account never sees the dentist app', () => {
  it('opening Home, Cases or Settings sends it to the console, every time', () => {
    for (const path of ['/', '/cases', '/settings']) {
      signIn('owner');
      mount(path);
      expect(where()).toBe('/admin');
      expect(host!.querySelector('[data-testid="console"]')).not.toBeNull();
      act(() => root?.unmount());
      host?.remove();
      useSession.setState({ status: 'signedOut', user: null });
    }
  });

  it('every staff role is sent, not only the owner', () => {
    for (const role of ['manager', 'payments', 'support', 'content', 'marketing', 'viewer']) {
      signIn(role);
      mount('/cases');
      expect(where()).toBe('/admin');
      act(() => root?.unmount());
      host?.remove();
      useSession.setState({ status: 'signedOut', user: null });
    }
  });

  it('leaving the console for the dentist app bounces straight back, however often it is tried', () => {
    signIn('owner');
    mount('/');
    expect(where()).toBe('/admin');
    click('to home');
    expect(where()).toBe('/admin');
    click('to cases');
    expect(where()).toBe('/admin');
    expect(host!.querySelector('[data-testid="home"]')).toBeNull();
    expect(host!.querySelector('[data-testid="cases"]')).toBeNull();
  });

  it('pages inside the console are left alone', () => {
    signIn('owner');
    mount('/admin/insights');
    expect(where()).toBe('/admin/insights');
    expect(host!.querySelector('[data-testid="insights"]')).not.toBeNull();
  });

  it('a dentist opening Home or Cases stays there', () => {
    signIn('user');
    mount('/');
    expect(where()).toBe('/');
    expect(host!.querySelector('[data-testid="home"]')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    mount('/cases');
    expect(where()).toBe('/cases');
  });
});
