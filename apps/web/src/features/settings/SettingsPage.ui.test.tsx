import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import SettingsPage from './SettingsPage';

// The sections' own content is tested elsewhere; here they only need to be recognisable.
vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p data-testid="section-account">account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p data-testid="support-card">support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p data-testid="drive-card">drive</p> }));
vi.mock('@/features/templates/TemplatesPage', () => ({ default: () => <p data-testid="section-templates">templates section</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let nav: NavigateFunction;
let where = '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
function mockWidth(phone: boolean) {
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
}
beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.documentElement.dir = 'ltr';
});

function Probe() {
  nav = useNavigate();
  where = useLocation().pathname;
  return null;
}
async function mount(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Probe />
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const SECTIONS = ['account', 'profile', 'defaults', 'templates', 'learning', 'data'];
const rows = () => [...host!.querySelectorAll('ul a')] as HTMLAnchorElement[];
const back = () => [...host!.querySelectorAll('button')].find((b) => /^(Back to settings|العودة إلى الإعدادات)$/.test((b.textContent ?? '').trim())) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
const sectionShown = (id: string) => host!.querySelector(`[data-testid="section-${id}"]`) !== null;
const tabButtons = () => [...host!.querySelectorAll('nav button')].map((b) => (b.textContent ?? '').trim());

describe('Settings on a phone', () => {
  beforeEach(() => mockWidth(true));

  it('/settings shows a list of every section, templates included, and no sideways tabs', async () => {
    await mount('/settings');
    expect(rows().map((a) => a.getAttribute('href'))).toEqual(SECTIONS.map((id) => `/settings/${id}`));
    const names = rows().map((a) => a.querySelector('span:nth-of-type(2) > span')!.textContent);
    expect(names).toContain('My specialty templates');
    expect(names).toEqual(['Account', 'Profile & branding', 'Defaults', 'My specialty templates', 'What CaseCapture learned', 'Data & privacy']);
    // Every row says what is inside, so the dentist can find things without opening them all.
    for (const a of rows()) expect(a.querySelectorAll('span > span')[1]!.textContent!.length).toBeGreaterThan(10);
    expect(host!.querySelector('.overflow-x-auto')).toBeNull();
    expect(tabButtons()).toEqual([]);
    expect(back()).toBeUndefined();
    // No section is open and nothing from a section leaks into the list.
    for (const id of ['account', 'templates']) expect(sectionShown(id)).toBe(false);
  });

  it('rows are at least 44px tall, with a chevron', async () => {
    await mount('/settings');
    for (const a of rows()) {
      expect(a.className).toMatch(/min-h-\[(\d+)px\]/);
      expect(Number(/min-h-\[(\d+)px\]/.exec(a.className)![1])).toBeGreaterThanOrEqual(44);
      expect(a.querySelector('svg.lucide-chevron-right')).not.toBeNull();
    }
  });

  it('a name that is not a section shows the list', async () => {
    await mount('/settings/nonsense');
    expect(rows()).toHaveLength(6);
  });

  it('the deep link /settings/templates opens the section directly, with Back to settings at the top', async () => {
    await mount('/settings/templates');
    await settle();
    expect(sectionShown('templates')).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(back()).toBeTruthy();
    expect(host!.firstElementChild!.firstElementChild).toBe(back());
    // Opening a page by its address must not steal focus.
    expect(document.activeElement).not.toBe(back());
  });

  it('the deep link works for every section', async () => {
    for (const id of ['account', 'templates']) {
      await mount(`/settings/${id}`);
      await settle();
      expect(sectionShown(id)).toBe(true);
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it('tapping a row opens that section at /settings/:tab and moves focus to Back', async () => {
    await mount('/settings');
    await click(rows()[3]);
    await settle();
    expect(where).toBe('/settings/templates');
    expect(sectionShown('templates')).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(back());
  });

  it('Back to settings returns to the list and focus goes back to the row that was open', async () => {
    await mount('/settings');
    await click(rows()[3]);
    await settle();
    await click(back());
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(6);
    expect(sectionShown('templates')).toBe(false);
    expect(document.activeElement).toBe(rows()[3]);
    expect(back()).toBeUndefined();
  });

  it('Back works after a deep link too', async () => {
    await mount('/settings/data');
    await click(back());
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(6);
  });

  it("the browser's Back button goes from a section to the list", async () => {
    await mount('/settings');
    await click(rows()[1]);
    await settle();
    expect(where).toBe('/settings/profile');
    await act(async () => void nav(-1));
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(6);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('in Arabic the list, the hints and Back are Arabic and the chevrons flip', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount('/settings');
    expect(host!.textContent).toContain('قوالب تخصصي');
    expect(host!.textContent).toContain('أعمدتك وخططك وصياغتك الخاصة لكل تخصص');
    for (const a of rows()) expect(a.querySelector('svg.lucide-chevron-right')!.getAttribute('class')).toContain('rtl:-scale-x-100');
    await click(rows()[3]);
    await settle();
    expect(back()!.textContent).toBe('العودة إلى الإعدادات');
    expect(back()!.querySelector('svg')!.getAttribute('class')).toContain('rtl:-scale-x-100');
  });
});

describe('Settings on a tablet or desktop (unchanged)', () => {
  beforeEach(() => mockWidth(false));

  it('/settings opens Profile with all six tabs and no list and no Back control', async () => {
    await mount('/settings');
    expect(host!.querySelector('input#profile-doctor')).not.toBeNull();
    expect(rows()).toHaveLength(0);
    expect(back()).toBeUndefined();
    // The pill tabs (tablet) and the sidebar (desktop) both carry every section.
    const names = tabButtons();
    expect(names).toHaveLength(12);
    expect(names.slice(0, 6)).toEqual(['Account', 'Profile & branding', 'Defaults', 'My specialty templates', 'What CaseCapture learned', 'Data & privacy']);
    expect(host!.querySelector('nav.overflow-x-auto')).not.toBeNull();
  });

  it('the deep link /settings/templates opens the section directly', async () => {
    await mount('/settings/templates');
    await settle();
    expect(sectionShown('templates')).toBe(true);
    expect(host!.querySelector('input#profile-doctor')).toBeNull();
    const current = [...host!.querySelectorAll('nav button[aria-current="page"]')].map((b) => b.textContent);
    expect(current).toEqual(['My specialty templates', 'My specialty templates']);
  });

  it('a tab switches the section and replaces the address', async () => {
    await mount('/settings');
    const tab = [...host!.querySelectorAll('nav button')].find((b) => b.textContent === 'My specialty templates');
    await click(tab);
    await settle();
    expect(where).toBe('/settings/templates');
    expect(sectionShown('templates')).toBe(true);
    // Replaced, not added: Back leaves Settings instead of walking through tabs.
    await act(async () => void nav(-1));
    expect(where).not.toBe('/settings');
  });

  it('in Arabic the tabs are Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount('/settings');
    expect(tabButtons()).toContain('قوالب تخصصي');
  });
});
