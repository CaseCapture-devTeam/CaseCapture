import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

/** What the Plans line knows about the dentist: no plan yet ('trial') or a plan. */
const standing = vi.hoisted(() => ({ kind: 'plan' as 'plan' | 'trial' | null }));
vi.mock('@/features/hero/useCasesHero', () => ({
  useCasesHero: () => ({ state: 'ready', model: null, standing: standing.kind ? { kind: standing.kind } : null }),
}));

import { AppShell } from './AppShell';
import { useAnswers } from '@/features/patientPage/retention/answers';

/**
 * The side menu the owner chose on 2026-11-28 (look d): the work first (Home, Cases, Public portfolio, Patient feedback), Plans last in gold,
 * "How it works" and Support folded into Help, no "All synced" line and no Notifications line (sync and the bell are icons by the logo),
 * and the dentist's own name is the account fold (look, language, settings, log out).
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
const licence = { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true }, wallet: null, quota: null, serverTime: Date.now() } as never;
beforeEach(async () => {
  sessionStorage.removeItem('protoMenu'); // the default is look d
  await i18n.changeLanguage('en');
  localStorage.clear();
  localStorage.setItem('cc.rail', '0');
  standing.kind = 'plan';
  useSession.setState({ licence, user: { id: 'u1', role: 'dentist', name: 'Dr Mona Adel', email: 'mona@example.com' } as never, status: 'signedIn' });
  // A wide screen: the expanded rail.
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useSession.setState({ licence: null, user: null, status: 'signedOut' });
});

function mount(path = '/cases') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<p />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host.querySelector('aside')!;
}
const names = (rail: Element) => [...rail.querySelector('nav')!.querySelectorAll('a')].map((a) => (a.textContent ?? '').trim());

describe('side menu, look d (owner 2026-11-28)', () => {
  it('main lines: Home, Cases, Patient feedback, Plans (Public portfolio sits before feedback when the portfolio is on); How it works is not one of them', () => {
    const rail = mount();
    expect(names(rail)).toEqual(['Home', 'Cases', 'Patient feedback', 'Plans']);
  });

  it('Plans wears the reward gold; no "Upgrade" for a dentist with a plan', () => {
    const rail = mount();
    const plans = [...rail.querySelectorAll('nav a')].find((a) => a.getAttribute('href') === '/subscription')!;
    expect(plans.querySelector('svg')!.getAttribute('class')).toContain('text-reward');
    expect(rail.querySelector('[data-testid="plans-upgrade"]')).toBeNull();
  });

  it('a small gold "Upgrade" at the end of Plans for a dentist with no plan yet', () => {
    standing.kind = 'trial';
    const rail = mount();
    const up = rail.querySelector('[data-testid="plans-upgrade"]')!;
    expect(up.textContent).toBe('Upgrade');
    expect(up.closest('a')!.getAttribute('href')).toBe('/subscription');
  });

  it('sync and the bell are icons by the logo; no "All synced" or Notifications line further down', () => {
    const rail = mount();
    const top = rail.querySelector('[data-testid="rail-top-icons"]')!;
    expect(top).not.toBeNull();
    expect(top.querySelectorAll('button').length).toBeGreaterThanOrEqual(1);
    const lines = [...rail.querySelectorAll('button, a')].filter((b) => !top.contains(b)).map((b) => (b.textContent ?? '').trim());
    expect(lines.some((l) => /^Notifications/.test(l))).toBe(false);
    expect(lines.some((l) => /synced/i.test(l))).toBe(false);
  });

  it('Help folds How it works (and Support when it is on)', () => {
    const rail = mount();
    const help = [...rail.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Help')!;
    expect(help).toBeDefined();
    act(() => help.click());
    expect([...rail.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/how-it-works')).toBe(true);
  });

  it('the name row is the account fold: Mode, Language, Settings and Log out live inside it, nowhere else', () => {
    const rail = mount();
    const me = rail.querySelector('[data-testid="rail-me"]')!;
    expect(me.textContent).toContain('Dr Mona Adel');
    expect([...rail.querySelectorAll('button')].some((b) => (b.textContent ?? '').trim() === 'Log out')).toBe(false);
    act(() => (me.querySelector('button') as HTMLButtonElement).click());
    const inside = [...me.querySelectorAll('button, a')].map((b) => (b.textContent ?? '').trim());
    expect(inside.some((x) => x.startsWith('Mode'))).toBe(true);
    expect(inside.some((x) => x.startsWith('Language'))).toBe(true);
    expect(inside).toContain('Settings');
    expect(inside).toContain('Log out');
    expect(rail.querySelector('[data-testid="rail-account"]')).toBeNull();
  });

  it('Patient feedback carries a count of the answers waiting (not marked Done), like a message count; none when nothing waits', () => {
    useAnswers.setState({ rows: [{ handled: false }, { handled: false }, { handled: true }] as never });
    const rail = mount();
    const count = rail.querySelector('[data-testid="feedback-count"]')!;
    expect(count.closest('a')!.getAttribute('href')).toBe('/feedback');
    expect(count.textContent).toContain('2');
    act(() => useAnswers.setState({ rows: [{ handled: true }] as never }));
    expect(rail.querySelector('[data-testid="feedback-count"]')).toBeNull();
    useAnswers.getState().reset();
  });
});
