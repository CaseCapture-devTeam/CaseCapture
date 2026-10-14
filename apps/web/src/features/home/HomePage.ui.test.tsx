import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { AuthGate } from '@/features/auth/AuthGate';
import { useSession } from '@/features/auth/session';
import { PublicWhenSignedOut } from '@/features/howItWorks/PublicWhenSignedOut';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import HomePage, { HOME_SPECIALTIES } from './HomePage';
import { FILM_SECONDS } from './film/beats';
import { chooseMotion } from '@/features/motion/testkit';
import { setMotionAccountActive } from '@/features/motion/motion';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ status: 'signedOut', user: null });
  mockMotion(false);
});
afterEach(() => {
  chooseMotion('auto');
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.body.innerHTML = '';
});

/** `reduce`: the visitor asked their device for less motion. Every other query says "no". */
function mockMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}

/** The same shape as the real router (main.tsx): the public home page around the signed-in app. */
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
              <PublicWhenSignedOut paths={['/']} publicPage={<HomePage />}>
                <AuthGate>{() => <Outlet />}</AuthGate>
              </PublicWhenSignedOut>
            }
          >
            <Route path="/" element={<p data-testid="app-home">the dentist's home</p>} />
            <Route path="/cases" element={<p data-testid="cases">cases</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}

function mountPage() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <HomePage />
      </MemoryRouter>,
    ),
  );
  return host;
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const hrefs = (text: string) => qa<HTMLAnchorElement>('a').filter((a) => a.textContent?.trim() === text).map((a) => a.getAttribute('href'));

describe('the "/" route', () => {
  it('shows the public home page to a visitor who is signed out, not the login screen', () => {
    mountApp('/');
    expect(q('[data-testid="home-page"]')).not.toBeNull();
    expect(q('[data-testid="login"]')).toBeNull();
    expect(q('[data-testid="app-home"]')).toBeNull();
  });

  it('keeps the dentist who is signed in in the app', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'user' } as never });
    mountApp('/');
    expect(q('[data-testid="app-home"]')).not.toBeNull();
    expect(q('[data-testid="home-page"]')).toBeNull();
  });

  it('still sends a staff account to the Owner Console, never to the home page', () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u2', name: 'Owner', email: 'o@x.com', role: 'owner' } as never });
    mountApp('/');
    expect(q('[data-testid="home-page"]')).toBeNull();
    expect(q('[data-testid="where"]')!.textContent).toBe('/admin');
  });

  it('shows nothing but a loading screen while the sign-in is still being read', () => {
    useSession.setState({ status: 'booting', user: null });
    mountApp('/');
    expect(q('[data-testid="home-page"]')).toBeNull();
    expect(q('[data-testid="app-home"]')).toBeNull();
  });

  it('leaves every other page as it was: signed out, /cases still goes to the login screen', () => {
    mountApp('/cases');
    expect(q('[data-testid="login"]')).not.toBeNull();
    expect(q('[data-testid="home-page"]')).toBeNull();
  });
});

describe('the home page', () => {
  it.each([
    ['en', 'Your case photos, ready to present.', 'Start free', 'See how it works'],
    ['ar', 'صور حالاتك، جاهزة للعرض.', 'ابدأ مجانًا', 'شاهد كيف يعمل'],
  ] as const)('renders in %s with its headline and the two main buttons', async (lang, headline, start, how) => {
    await i18n.changeLanguage(lang);
    mountPage();
    const h1 = qa('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0]!.textContent).toBe(headline);
    // Start free (top bar, hero, last call to action) always goes to the sign-up with its source; "See how it works" to the public walkthrough.
    expect(hrefs(start)).toEqual(['/register?src=home', '/register?src=home', '/register?src=home']);
    expect(hrefs(how)).toEqual(['/how-it-works']);
    // Every section has a heading of its own, and they are all there.
    expect(qa('h2')).toHaveLength(7); // the six sections and "See it for your specialty" under the film
    expect(document.title).toBe(i18n.t('home.docTitle'));
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(i18n.t('home.metaDescription'));
  });

  it('keeps the headings in order: one h1, then h2 sections, and h3 only under an h2', () => {
    mountPage();
    const levels = qa('h1, h2, h3, h4').map((h) => Number(h.tagName[1]));
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
  });

  it('points the links where they should', () => {
    mountPage();
    expect(hrefs('Log in')).toContain('/login');
    expect(hrefs('Privacy')).toEqual(['/legal/privacy']);
    expect(hrefs('Terms')).toEqual(['/legal/terms']);
    expect(hrefs('Create account')).toEqual(['/register?src=home']);
    expect(hrefs('Read the privacy policy')).toEqual(['/legal/privacy']);
    expect(hrefs('Watch the full walkthrough')).toEqual(['/how-it-works']);
    // No link goes anywhere but inside the app.
    for (const a of qa<HTMLAnchorElement>('a[href]')) expect(a.getAttribute('href')!.startsWith('/') || a.getAttribute('href')!.startsWith('#')).toBe(true);
  });

  it('lists every built-in specialty except the flexible template, with its name in the language in use', async () => {
    mountPage();
    const items = qa('[data-specialty]');
    expect(items).toHaveLength(HOME_SPECIALTIES.length);
    expect(HOME_SPECIALTIES).not.toContain('general');
    expect(HOME_SPECIALTIES.length).toBe(14);
    expect(items[0]!.textContent).toBe(BUILT_IN_SPECIALTIES[HOME_SPECIALTIES[0]!]!.name);
    act(() => root!.unmount());
    host!.remove();
    await i18n.changeLanguage('ar');
    mountPage();
    expect(qa('[data-specialty]')[0]!.textContent).toBe(BUILT_IN_SPECIALTIES[HOME_SPECIALTIES[0]!]!.nameAr);
  });

  it('names the film, hides its moving picture from a screen reader, and every svg is named or hidden', () => {
    mountPage();
    const film = q('[data-testid="home-film"]')!;
    expect(film.getAttribute('role')).toBe('group');
    expect(film.getAttribute('aria-label')).toBe(`CaseCapture in ${FILM_SECONDS} seconds`);
    expect(q('[data-testid="film-stage"] [aria-hidden="true"]')).not.toBeNull();
    for (const svg of qa('svg')) {
      const hidden = svg.closest('[aria-hidden="true"]') !== null || svg.getAttribute('aria-hidden') === 'true';
      expect(hidden || !!svg.getAttribute('aria-label')).toBe(true);
    }
  });

  it('puts the film high on a phone (after the headline, before the words) and beside the headline on a wide screen', () => {
    mountPage();
    const order = qa('#home-title, [data-testid="home-film"], #home-title ~ div > p').map((e) => e.id || e.getAttribute('data-testid') || e.tagName);
    expect(order.slice(0, 2)).toEqual(['home-title', 'home-film']);
    expect(q('[data-testid="home-film"]')!.className).toContain('lg:col-start-2');
  });

  it('carries the specialty picked under the film to every "Start free" and to the sign-up address', () => {
    mountPage();
    expect(hrefs('Start free')).toEqual(['/register?src=home', '/register?src=home', '/register?src=home']);
    act(() => q('[data-film-specialty="endo"]')!.click());
    expect(hrefs('Start free')).toEqual(Array(3).fill('/register?src=home&sp=endo'));
    expect(hrefs('Create account')).toEqual(['/register?src=home&sp=endo']);
    act(() => q('[data-testid="film-more"]')!.click());
    act(() => q('[data-film-specialty="perio"]')!.click());
    expect(hrefs('Start free')).toEqual(Array(3).fill('/register?src=home&sp=perio'));
  });

  it('switches the page to Arabic (right to left) from the language button', () => {
    mountPage();
    const btn = qa('button').find((b) => b.getAttribute('aria-label') === 'العربية')!;
    act(() => btn.click());
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    expect(q('h1')!.textContent).toBe('صور حالاتك، جاهزة للعرض.');
    act(() => {
      qa('button').find((b) => b.getAttribute('aria-label') === 'English')!.click();
    });
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('has no animation class only when Motion is Off; a phone that asks for less motion (gentle) and everyone else get the rise', () => {
    chooseMotion('off');
    mountPage();
    expect(qa('.home-rise')).toHaveLength(0);
    expect(qa('[class*="animate-"]')).toHaveLength(0);
    act(() => root!.unmount());
    host!.remove();
    chooseMotion('auto');
    mockMotion(true);
    mountPage();
    expect(qa('.home-rise').length).toBeGreaterThan(0);
    act(() => root!.unmount());
    host!.remove();
    mockMotion(false);
    mountPage();
    expect(qa('.home-rise').length).toBeGreaterThan(0);
  });

  it('a signed-out visitor never gets a saved Motion choice: the public home page runs on Auto', () => {
    chooseMotion('off');
    setMotionAccountActive(false);
    mountPage();
    expect(qa('.home-rise').length).toBeGreaterThan(0);
    setMotionAccountActive(true);
  });


  it('puts the page title back when the visitor leaves', () => {
    const before = document.title;
    mountPage();
    expect(document.title).not.toBe(before);
    act(() => root!.unmount());
    root = null;
    expect(document.title).toBe(before);
  });
});
