import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { AppShell } from './AppShell';
import { setMotionSetting } from '@/features/motion/motion';

import { useNavMenu } from './navMenu';

/**
 * The phone side menu must never stay on screen once the store says closed. The bug: log out from inside the menu, log in again:
 * the store still said "open", the shell mounted with it open and closed it in the same pass, and the drawer + overlay stayed
 * on screen with Radix saying "closed" (a drawer that no tap, X or Esc could close).
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
beforeEach(async () => {
  // these tests guard today's menu (look a); the new menu (look d) has its own file, AppShell.menuD.ui.test.tsx
  sessionStorage.setItem('protoMenu', 'a');
  await i18n.changeLanguage('en');
  localStorage.clear();
  setMotionSetting('auto', { fromAccount: true });
  useNavMenu.setState({ open: false, side: 'start' });
  // A phone: no wide-screen rail.
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  vi.useRealTimers();
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={['/cases']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<p>page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const drawer = () => document.body.querySelector('aside[data-side]');
const overlay = () => document.body.querySelector('div.fixed.inset-0[data-state]');
const gone = () => {
  expect(drawer()).toBeNull();
  expect(overlay()).toBeNull();
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
};
const open = (side: 'start' | 'end' = 'end') => act(() => useNavMenu.getState().show(side));

describe('phone side menu never gets stuck open', () => {
  it('mounting the shell while the store is still open (as after a log-out from the menu) shows no menu, and closes the store', async () => {
    useNavMenu.setState({ open: true, side: 'end' });
    mount();
    gone();
    expect(useNavMenu.getState().open).toBe(false);
    await wait(400);
    gone();
  });

  it('is not shown even for the very first paint: the shell reports closed until its reset ran', () => {
    useNavMenu.setState({ open: true, side: 'end' });
    mount();
    expect(document.querySelector('button[aria-haspopup="dialog"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and shows the drawer with its overlay', () => {
    mount();
    open();
    expect(drawer()).not.toBeNull();
    expect(overlay()).not.toBeNull();
    expect(drawer()!.getAttribute('data-state')).toBe('open');
  });

  it('open then closed in the same tick leaves no drawer or overlay', async () => {
    mount();
    act(() => {
      useNavMenu.getState().show('end');
      useNavMenu.getState().hide();
    });
    gone();
    await wait(400);
    gone();
  });

  it('opened, rendered, then closed straight away (in the middle of the slide-in): gone once the slide-out time is over', async () => {
    mount();
    open();
    await wait(30);
    act(() => useNavMenu.getState().hide());
    // While it slides out it is not clickable.
    expect(drawer()!.className).toContain('pointer-events-none');
    expect(overlay()!.className).toContain('pointer-events-none');
    await wait(450);
    gone();
  });

  it('closes when the page changes, and never comes back by itself', async () => {
    mount();
    open();
    const home = [...document.body.querySelectorAll('aside[data-side] a')].find((a) => a.getAttribute('href') === '/')!;
    act(() => (home as HTMLElement).click());
    expect(useNavMenu.getState().open).toBe(false);
    await wait(450);
    gone();
  });

  it('the X button closes it', async () => {
    mount();
    open();
    act(() => (drawer()!.querySelector('button[aria-label="Close"]') as HTMLElement).click());
    expect(useNavMenu.getState().open).toBe(false);
    await wait(450);
    gone();
  });

  it('Esc closes it', async () => {
    mount();
    open();
    await wait(20);
    act(() => {
      drawer()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useNavMenu.getState().open).toBe(false);
    await wait(450);
    gone();
  });

  it('a tap outside (on the dark overlay) closes it', async () => {
    mount();
    open();
    await wait(30);
    act(() => {
      // A tap is a pointer-down followed by a click (Radix waits for the click before it dismisses).
      overlay()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      overlay()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useNavMenu.getState().open).toBe(false);
    await wait(450);
    gone();
  });

  it('on a phone that asks for less motion (gentle) the menu still animates, but it fades in 12 px away instead of sliding its whole width', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('prefers-reduced-motion'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    mount();
    open('end');
    const el = drawer() as HTMLElement;
    expect(el).not.toBeNull();
    // the very first frame: transparent and a few pixels off, never 100 % of the width away
    expect(el.style.opacity).toBe('0');
    expect(el.style.transform).toMatch(/translateX\(-?12px\)/);
    expect(el.style.transform).not.toContain('%');
    await wait(500);
    expect(el.style.opacity).toBe('1');
    act(() => useNavMenu.getState().hide());
    await wait(500);
    gone();
  });

  it('with full motion the menu slides its whole width, as designed', () => {
    mount();
    open('end');
    expect((drawer() as HTMLElement).style.transform).toContain('100%');
  });

  it('with Motion set to Off it is gone at once', async () => {
    setMotionSetting('off', { fromAccount: true });
    mount();
    open();
    act(() => useNavMenu.getState().hide());
    await wait(30);
    gone();
  });

  it('is gone even when animations never run (a background tab): a timer removes it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mount();
    open();
    act(() => useNavMenu.getState().hide());
    expect(drawer()).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    gone();
  });

  it('logging out from inside the menu leaves the store closed, so the next sign-in starts with no menu', async () => {
    const logout = vi.fn().mockResolvedValue(undefined);
    useSession.setState({ logout, user: { id: 'u1', role: 'dentist', name: 'Dr', email: 'a@b.c' } as never, status: 'signedIn' });
    mount();
    open();
    const btn = [...drawer()!.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Log out')!;
    act(() => btn.click());
    expect(logout).toHaveBeenCalled();
    expect(useNavMenu.getState().open).toBe(false);
    // The shell goes away (the sign-in screen), and a new one mounts at the next sign-in with no menu.
    act(() => root!.unmount());
    host!.remove();
    mount();
    gone();
    useSession.setState({ user: null, status: 'signedOut' });
  });
});
