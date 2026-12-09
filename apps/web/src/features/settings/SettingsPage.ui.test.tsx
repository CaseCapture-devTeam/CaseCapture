import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { LegacyTemplatesRedirect } from '@/features/templates/LegacyTemplatesRedirect';
import { TEMPLATES_ROUTE } from '@/features/templates/links';
import SettingsPage from './SettingsPage';

// The sections' own content is tested elsewhere; here they only need to be recognisable.
vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p data-testid="section-account">account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p data-testid="support-card">support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p data-testid="drive-card">drive</p> }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let nav: NavigateFunction;
let where = '';
let whereSearch = '';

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
  const loc = useLocation();
  where = loc.pathname;
  whereSearch = loc.search;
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
          {/* The same routes main.tsx has: the redirect is the more specific one, so it wins over /settings/:tab?. */}
          <Route path="/settings/templates" element={<LegacyTemplatesRedirect />} />
          <Route path="/settings/:tab?" element={<SettingsPage />} />
          <Route path={TEMPLATES_ROUTE} element={<p data-testid="cases-templates">the Cases templates tab</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const SECTIONS = ['account', 'profile', 'defaults', 'learning', 'reminders', 'data'];
const rows = () => [...host!.querySelectorAll('ul a')] as HTMLAnchorElement[];
/** The rows that lead out of Settings, into the Cases page. */
const templatesLinks = () => [...host!.querySelectorAll('a')].filter((a) => a.getAttribute('href') === TEMPLATES_ROUTE) as HTMLAnchorElement[];
const back = () => [...host!.querySelectorAll('button')].find((b) => /^(Back to settings|العودة إلى الإعدادات)$/.test((b.textContent ?? '').trim())) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
const sectionShown = (id: string) => host!.querySelector(`[data-testid="section-${id}"]`) !== null;
const tabButtons = () => [...host!.querySelectorAll('nav button')].map((b) => (b.textContent ?? '').trim());

describe('Settings on a phone', () => {
  beforeEach(() => mockWidth(true));

  it('/settings lists the sections, then one row that opens My specialty templates in Cases, and no sideways tabs', async () => {
    await mount('/settings');
    expect(rows().map((a) => a.getAttribute('href'))).toEqual([...SECTIONS.map((id) => `/settings/${id}`), TEMPLATES_ROUTE]);
    const names = rows().map((a) => a.querySelector('span:nth-of-type(2) > span')!.textContent);
    expect(names).toEqual(['Account', 'Profile & branding', 'Defaults', 'What CaseCapture learned', 'Patient reminders', 'Data & privacy', 'My specialty templates']);
    // Every row says what is inside, so the dentist can find things without opening them all.
    for (const a of rows()) expect(a.querySelectorAll('span > span')[1]!.textContent!.length).toBeGreaterThan(10);
    expect(host!.querySelector('.overflow-x-auto')).toBeNull();
    expect(tabButtons()).toEqual([]);
    expect(back()).toBeUndefined();
    expect(sectionShown('account')).toBe(false);
  });

  it('there is no templates section any more, and its link row says it opens in Cases', async () => {
    await mount('/settings');
    expect(templatesLinks()).toHaveLength(1);
    expect(templatesLinks()[0]!.textContent).toContain('Opens in Cases');
    expect(templatesLinks()[0]!.querySelector('svg.lucide-arrow-up-right')).not.toBeNull();
    expect(rows().some((a) => a.getAttribute('href') === '/settings/templates')).toBe(false);
  });

  it('rows are at least 44px tall; section rows have a chevron, the templates row an arrow out', async () => {
    await mount('/settings');
    for (const a of rows()) {
      expect(a.className).toMatch(/min-h-\[(\d+)px\]/);
      expect(Number(/min-h-\[(\d+)px\]/.exec(a.className)![1])).toBeGreaterThanOrEqual(44);
    }
    for (const a of rows().slice(0, SECTIONS.length)) expect(a.querySelector('svg.lucide-chevron-right')).not.toBeNull();
    expect(templatesLinks()[0]!.querySelector('svg.lucide-chevron-right')).toBeNull();
  });

  it('a name that is not a section shows the list', async () => {
    await mount('/settings/nonsense');
    expect(rows()).toHaveLength(SECTIONS.length + 1);
  });

  it('the old address /settings/templates lands on the Cases tab', async () => {
    await mount('/settings/templates');
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
    expect(host!.querySelector('[data-testid="cases-templates"]')).not.toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('the old address keeps its query string, so an open editor reopens', async () => {
    await mount('/settings/templates?specialty=ortho&tab=plan');
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
    expect(whereSearch).toBe('?specialty=ortho&tab=plan');
  });

  it('the redirect replaces the old address: the browser Back button does not bounce off it', async () => {
    await mount('/settings');
    await act(async () => void nav('/settings/templates'));
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
    await act(async () => void nav(-1));
    await settle();
    expect(where).toBe('/settings');
  });

  it('the deep link opens a section directly, with Back to settings at the top and no focus stolen', async () => {
    await mount('/settings/account');
    await settle();
    expect(sectionShown('account')).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(back()).toBeTruthy();
    expect(host!.firstElementChild!.firstElementChild).toBe(back());
    expect(document.activeElement).not.toBe(back());
  });

  it('tapping the templates row goes to the Cases tab', async () => {
    await mount('/settings');
    await click(templatesLinks()[0]);
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
    expect(host!.querySelector('[data-testid="cases-templates"]')).not.toBeNull();
  });

  it('tapping a row opens that section at /settings/:tab and moves focus to Back', async () => {
    await mount('/settings');
    await click(rows()[0]);
    await settle();
    expect(where).toBe('/settings/account');
    expect(sectionShown('account')).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(back());
  });

  it('Back to settings returns to the list and focus goes back to the row that was open', async () => {
    await mount('/settings');
    await click(rows()[3]);
    await settle();
    expect(where).toBe('/settings/learning');
    await click(back());
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(SECTIONS.length + 1);
    expect(document.activeElement).toBe(rows()[3]);
    expect(back()).toBeUndefined();
  });

  it('Back works after a deep link too', async () => {
    await mount('/settings/data');
    await click(back());
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(SECTIONS.length + 1);
  });

  it("the browser's Back button goes from a section to the list", async () => {
    await mount('/settings');
    await click(rows()[1]);
    await settle();
    expect(where).toBe('/settings/profile');
    await act(async () => void nav(-1));
    await settle();
    expect(where).toBe('/settings');
    expect(rows()).toHaveLength(SECTIONS.length + 1);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('in Arabic the list, the hints and Back are Arabic and the arrows flip', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount('/settings');
    expect(host!.textContent).toContain('قوالب تخصصي');
    expect(host!.textContent).toContain('أعمدتك وخططك وصياغتك الخاصة لكل تخصص');
    expect(templatesLinks()[0]!.textContent).toContain('يفتح في الحالات');
    for (const a of rows().slice(0, SECTIONS.length)) expect(a.querySelector('svg.lucide-chevron-right')!.getAttribute('class')).toContain('rtl:-scale-x-100');
    expect(templatesLinks()[0]!.querySelector('svg.lucide-arrow-up-right')!.getAttribute('class')).toContain('rtl:-scale-x-100');
    await click(rows()[0]);
    await settle();
    expect(back()!.textContent).toBe('العودة إلى الإعدادات');
    expect(back()!.querySelector('svg')!.getAttribute('class')).toContain('rtl:-scale-x-100');
  });
});

describe('Settings on a tablet or desktop', () => {
  beforeEach(() => mockWidth(false));

  it('/settings opens Profile with the six section tabs, no list and no Back control', async () => {
    await mount('/settings');
    expect(host!.querySelector('input#profile-doctor')).not.toBeNull();
    expect(rows()).toHaveLength(0);
    expect(back()).toBeUndefined();
    // The pill tabs (tablet) and the sidebar (desktop) both carry every section.
    const names = tabButtons();
    expect(names).toHaveLength(12);
    expect(names.slice(0, 6)).toEqual(['Account', 'Profile & branding', 'Defaults', 'What CaseCapture learned', 'Patient reminders', 'Data & privacy']);
    expect(names).not.toContain('My specialty templates');
    expect(host!.querySelector('nav.overflow-x-auto')).not.toBeNull();
  });

  it('the pills (tablet) and the sidebar (desktop) each have one link row to My specialty templates in Cases', async () => {
    await mount('/settings');
    const links = templatesLinks();
    expect(links).toHaveLength(2);
    for (const a of links) {
      expect(a.closest('nav')).not.toBeNull();
      expect(a.textContent).toContain('My specialty templates');
      expect(a.textContent).toContain('Opens in Cases');
      expect(a.querySelector('svg.lucide-arrow-up-right')).not.toBeNull();
      // It is not a section of Settings: it is never lit up as one.
      expect(a.getAttribute('aria-current')).toBeNull();
    }
    const navClasses = links.map((a) => a.closest('nav')!.className);
    expect(navClasses.some((c) => c.includes('lg:hidden'))).toBe(true);
    expect(navClasses.some((c) => c.includes('hidden w-56'))).toBe(true);
  });

  it('the old address /settings/templates lands on the Cases tab and keeps the query', async () => {
    await mount('/settings/templates?specialty=endo');
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
    expect(whereSearch).toBe('?specialty=endo');
    expect(host!.querySelector('input#profile-doctor')).toBeNull();
  });

  it('tapping the link goes to the Cases tab', async () => {
    await mount('/settings');
    await click(templatesLinks()[0]);
    await settle();
    expect(where).toBe(TEMPLATES_ROUTE);
  });

  it('a tab switches the section and replaces the address', async () => {
    await mount('/settings');
    const tab = [...host!.querySelectorAll('nav button')].find((b) => b.textContent === 'Defaults');
    await click(tab);
    await settle();
    expect(where).toBe('/settings/defaults');
    // Replaced, not added: Back leaves Settings instead of walking through tabs.
    await act(async () => void nav(-1));
    expect(where).not.toBe('/settings');
  });

  it('in Arabic the tabs and the link are Arabic, and the arrow flips', async () => {
    await i18n.changeLanguage('ar');
    await mount('/settings');
    expect(templatesLinks()[0]!.textContent).toContain('قوالب تخصصي');
    expect(templatesLinks()[0]!.querySelector('svg.lucide-arrow-up-right')!.getAttribute('class')).toContain('rtl:-scale-x-100');
  });
});
