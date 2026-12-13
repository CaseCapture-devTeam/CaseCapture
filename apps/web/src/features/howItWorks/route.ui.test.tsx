import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { AppShell } from '@/app/AppShell';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { AuthGate } from '@/features/auth/AuthGate';
import { useSession } from '@/features/auth/session';
import HowItWorksPage from './HowItWorksPage';
import { PublicWhenSignedOut } from './PublicWhenSignedOut';
import { resetAutoShowForTests, useFirstRunStory } from './autoShow';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const mockWidth = (phone: boolean) => {
  window.matchMedia = ((q: string) => ({
    matches: phone ? /max-width/.test(q) : q.includes('min-width'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};
beforeEach(async () => {
  // these tests guard "How it works" as its own menu line (menu look a); in look d it sits in the Help fold (see app/AppShell.menuD.ui.test.tsx)
  sessionStorage.setItem('protoMenu', 'a');
  await i18n.changeLanguage('en');
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  localStorage.clear();
  mockWidth(false);
  resetAutoShowForTests();
  useSession.setState({ status: 'signedOut', user: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, patch: (p) => useSettings.setState(p) });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.body.innerHTML = '';
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}

/** The same shape as the real router: a public wrapper around the signed-in app, with the story inside the app's shell. */
function mountApp(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/login" element={<p data-testid="login">login screen</p>} />
          <Route
            element={
              <PublicWhenSignedOut paths={['/how-it-works']} publicPage={<HowItWorksPage standalone />}>
                <AuthGate>{() => <Outlet />}</AuthGate>
              </PublicWhenSignedOut>
            }
          >
            <Route element={<AppShell />}>
              <Route path="/" element={<p data-testid="home">home</p>} />
              <Route path="/cases" element={<p data-testid="cases">cases</p>} />
              <Route path="/how-it-works" element={<HowItWorksPage />} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}

describe('the /how-it-works route', () => {
  it('works signed out: the story on its own, full screen, no side menu, no redirect to the login', () => {
    const h = mountApp('/how-it-works');
    expect(h.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('public');
    expect(h.querySelector('h2')!.textContent).toBe('Drop your photos in, they sort themselves');
    expect(h.querySelector('aside')).toBeNull();
    expect(h.querySelector('[data-testid="login"]')).toBeNull();
    expect(h.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works');
  });

  it('works signed out with the deep link and with a trailing slash', () => {
    const h = mountApp('/how-it-works/?scene=4&loop=1');
    expect(h.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('loop');
    expect(h.querySelector('[aria-current="step"]')!.getAttribute('data-segment')).toBe('4');
  });

  it('works signed out with the deep link to the first added scene (?scene=10): it opens inside its part (Part 2, eleven scenes without Team cases)', () => {
    const h = mountApp('/how-it-works?scene=10');
    expect(h.querySelector('[aria-current="step"]')!.getAttribute('data-segment')).toBe('10');
    expect(h.querySelector('h2')!.textContent).toBe('Share a link, not a file');
    expect(h.querySelectorAll('[data-segment]')).toHaveLength(11);
    expect(h.querySelector('[data-part="2"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(h.querySelector('[data-testid="story-counter"]')!.textContent).toBe('9 / 11');
  });

  it('works signed out with ?part=3 and shows the three part cards', () => {
    const h = mountApp('/how-it-works?part=3');
    expect(h.querySelectorAll('[data-testid="story-parts"] button')).toHaveLength(3);
    expect(h.querySelector('[data-part="3"]')!.getAttribute('aria-current')).toBe('true');
    expect(h.querySelector('[aria-current="step"]')!.getAttribute('data-segment')).toBe('11');
  });

  it('other pages still need a sign-in', () => {
    const h = mountApp('/cases');
    expect(h.querySelector('[data-testid="how-it-works"]')).toBeNull();
    expect(h.querySelector('[data-testid="cases"]')).toBeNull();
  });

  it('works signed in: the same page inside the app, side menu included, with the menu item highlighted', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never });
    const h = mountApp('/how-it-works');
    expect(h.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('app');
    const rail = h.querySelector('aside')!;
    expect(rail).not.toBeNull();
    expect(h.querySelector('main')!.contains(h.querySelector('[data-testid="how-it-works"]'))).toBe(true);
    const item = rail.querySelector('nav a[href="/how-it-works"]')!;
    expect(item.getAttribute('title')).toBe('How it works');
    expect(item.getAttribute('aria-current')).toBe('page');
    expect(h.querySelector('header')).toBeNull();
  });

  it('the rail item is there for every signed-in dentist and goes to the story', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never });
    const h = mountApp('/cases');
    const item = h.querySelector<HTMLAnchorElement>('aside nav a[href="/how-it-works"]')!;
    expect(item.getAttribute('aria-current')).toBeNull();
    act(() => item.click());
    expect(h.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works');
    expect(h.querySelector('[data-testid="how-it-works"]')).not.toBeNull();
  });

  it('on a phone the Menu drawer has the "How it works" item too', () => {
    mockWidth(true);
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never });
    const h = mountApp('/cases');
    const menu = [...h.querySelectorAll('nav button')].find((b) => b.textContent === 'Menu')!;
    act(() => (menu as HTMLElement).click());
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a[href="/how-it-works"]')!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('How it works');
  });

  it('the menu item reads in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never });
    const h = mountApp('/cases');
    expect(h.querySelector('aside nav a[href="/how-it-works"]')!.getAttribute('title')).toBe('كيف يعمل');
  });
});

/* ------------------------------ the once-only automatic opening ------------------------------ */

function Home({ count }: { count: number | null }) {
  useFirstRunStory(count);
  return <p data-testid="home">home</p>;
}

function mountHome(count: number | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const render = (c: number | null) =>
    act(() =>
      root!.render(
        <MemoryRouter initialEntries={['/']}>
          <Where />
          <Routes>
            <Route path="/" element={<Home count={c} />} />
            <Route path="/how-it-works" element={<p data-testid="story">story</p>} />
          </Routes>
        </MemoryRouter>,
      ),
    );
  render(count);
  return { host, render, where: () => host!.querySelector('[data-testid="where"]')!.textContent };
}

describe('showing the story once to a new dentist', () => {
  beforeEach(() => useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never }));

  it('a new dentist (no cases, flag off) is taken to the story', () => {
    const { where } = mountHome(0);
    expect(where()).toBe('/how-it-works?part=1');
  });

  it('waits while the case list or the settings are still loading', () => {
    const a = mountHome(null);
    expect(a.where()).toBe('/');
    // The list arrives: now it opens.
    a.render(0);
    expect(a.where()).toBe('/how-it-works?part=1');
    act(() => root!.unmount());
    host!.remove();
    resetAutoShowForTests();
    useSettings.setState({ loaded: false });
    const b = mountHome(0);
    expect(b.where()).toBe('/');
  });

  it('a dentist who already has cases never gets it, and we note that they are past it', () => {
    const { where } = mountHome(3);
    expect(where()).toBe('/');
    expect(useSettings.getState().onboarded).toBe(true);
  });

  it('once the flag is set (finished or skipped) it never shows again', () => {
    useSettings.setState({ onboarded: true });
    const { where } = mountHome(0);
    expect(where()).toBe('/');
  });

  it('comes up once per visit: going Back to Home does not bounce into it again', () => {
    const first = mountHome(0);
    expect(first.where()).toBe('/how-it-works?part=1');
    act(() => root!.unmount());
    host!.remove();
    const second = mountHome(0);
    expect(second.where()).toBe('/');
  });
});
