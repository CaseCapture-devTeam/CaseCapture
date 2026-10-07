import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthGate, PublicOnly } from './AuthGate';
import { resetLanding } from './landing';
import { useSession } from './session';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  resetLanding();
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

/** The same shape as the real router: a login route, then the signed-in app with Home, a case list and the console. */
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
          <Route element={<AuthGate>{() => <Outlet />}</AuthGate>}>
            <Route
              path="/"
              element={
                <p data-testid="home">
                  home <Link to="/admin">to console</Link>
                </p>
              }
            />
            <Route path="/cases" element={<p data-testid="cases">cases</p>} />
            <Route
              path="/admin"
              element={
                <p data-testid="console">
                  console <Link to="/">back to app</Link>
                </p>
              }
            />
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

  it('a staff account that was heading to a page goes there, not to the console', () => {
    mount('/login', { from: '/cases' });
    act(() => signIn('owner'));
    expect(where()).toBe('/cases');
  });

  it('a dentist goes Home, or back to where they were heading', () => {
    mount('/login');
    act(() => signIn('user'));
    expect(where()).toBe('/');
    expect(host!.querySelector('[data-testid="home"]')).not.toBeNull();

    act(() => root?.unmount());
    host?.remove();
    useSession.setState({ status: 'signedOut', user: null });
    resetLanding();
    mount('/login', { from: '/cases' });
    act(() => signIn('user'));
    expect(where()).toBe('/cases');
  });

  it('a "from" that leaves the app is ignored', () => {
    mount('/login', { from: '//evil.example' });
    act(() => signIn('user'));
    expect(where()).toBe('/');
  });
});

describe('opening the app while already signed in', () => {
  it('staff opening "/" the first time are sent to the console', () => {
    signIn('owner');
    mount('/');
    expect(where()).toBe('/admin');
  });

  it('after that, "/" is Home again: "Back to app" does not bounce', () => {
    signIn('owner');
    mount('/');
    expect(where()).toBe('/admin');
    click('back to app');
    expect(where()).toBe('/');
    expect(host!.querySelector('[data-testid="home"]')).not.toBeNull();
    click('to console');
    click('back to app');
    expect(where()).toBe('/');
  });

  it('a staff account that signed in to the console and presses "Back to app" stays on Home', () => {
    mount('/login');
    act(() => signIn('owner'));
    expect(where()).toBe('/admin');
    click('back to app');
    expect(where()).toBe('/');
  });

  it('staff opening another page first are left there', () => {
    signIn('owner');
    mount('/cases');
    expect(where()).toBe('/cases');
  });

  it('dentists opening "/" stay on Home', () => {
    signIn('user');
    mount('/');
    expect(where()).toBe('/');
    expect(host!.querySelector('[data-testid="home"]')).not.toBeNull();
  });
});
