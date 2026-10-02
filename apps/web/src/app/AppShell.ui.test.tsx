import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { AppShell } from './AppShell';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  // A wide screen: the rail is expanded (the slim rail shows the group as one icon with a menu instead).
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<MemoryRouter><AppShell /></MemoryRouter>));
  return host.querySelector('aside')!;
}
const labels = (el: Element) => [...el.querySelectorAll('a,button')].map((e) => (e.textContent || e.getAttribute('aria-label') || '').trim());

describe('side menu', () => {
  it('ends with Support, Notifications, then the "Account & settings" group; Settings is no longer a top-level page', () => {
    localStorage.setItem('cc.rail', '0');
    const rail = mount();
    const group = rail.querySelector('[data-testid="rail-account"]')!;
    expect(group).toBeTruthy();
    const all = labels(rail);
    const nav = labels(rail.querySelector('nav')!);
    expect(nav).not.toContain('Settings');
    expect(all.indexOf('Account & settings')).toBeGreaterThan(all.findIndex((l) => /Notifications/.test(l)));
    expect(all.indexOf('Log out')).toBeGreaterThan(all.indexOf('Account & settings'));
  });

  it('the group opens to Mode, Language and Settings, and remembers that it was opened', () => {
    localStorage.setItem('cc.rail', '0');
    const rail = mount();
    const group = rail.querySelector('[data-testid="rail-account"]')!;
    const head = group.querySelector('button')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    act(() => head.click());
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(labels(group).slice(1)).toEqual(['Mode: Auto', 'Language: English', 'Settings']);
    expect(localStorage.getItem('cc.rail.account')).toBe('1');
    // Tapping Mode walks light, dark, auto.
    const mode = [...group.querySelectorAll('button')][1]!;
    act(() => mode.click());
    expect(mode.textContent).toMatch(/^Mode: (Light|Dark)$/);
  });
});
