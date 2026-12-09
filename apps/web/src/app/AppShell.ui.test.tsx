import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { PageHeader } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { WalletChip } from '@/features/sync/WalletChip';
import { AppShell } from './AppShell';
import { useNavMenu } from './navMenu';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
const realMatchMedia = window.matchMedia;
beforeEach(async () => {
  await i18n.changeLanguage('en');
  localStorage.clear();
  // these tests guard today's menu (look a); the new menu (look d) has its own file, AppShell.menuD.ui.test.tsx
  sessionStorage.setItem('protoMenu', 'a');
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

/* ------------------------------ phones: no strip, the cluster lives in the page ------------------------------ */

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
/** The shell around a page that shows a PageHeader (what Cases, Settings and Plans do). */
function mountAt(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<PageHeader title="A page" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return { main: host.querySelector('main')!, shell: host.firstElementChild as HTMLElement };
}

describe('on a phone', () => {
  beforeEach(() => {
    mockWidth(true);
    useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true }, wallet: { balance: 6000, pricePerCase: 500, enabled: true }, quota: null, serverTime: Date.now() } as never });
  });
  afterEach(() => useSession.setState({ licence: null }));

  it('there is no bar of its own above the page any more: the page is the first and only thing in the main area', () => {
    // Proof that this licence would have drawn the credits chip (so its absence below means something).
    const probe = document.createElement('div');
    const probeRoot = createRoot(probe);
    act(() =>
      probeRoot.render(
        <MemoryRouter>
          <WalletChip />
        </MemoryRouter>,
      ),
    );
    expect(probe.querySelector('a[href$="#wallet"]')).not.toBeNull();
    act(() => probeRoot.unmount());

    const { main } = mountAt('/cases');
    expect(main.children).toHaveLength(1);
    expect(main.firstElementChild!.querySelector('h1')!.textContent).toBe('A page');
    // The credits chip left the top of the phone, with the old strip.
    expect(main.querySelector('a[href$="#wallet"]')).toBeNull();
    expect(main.querySelector(':scope > [class~="md:hidden"]')).toBeNull();
  });

  it('the sync icon and the bell sit at the end of the page header title row, once', () => {
    const { main } = mountAt('/cases');
    const cluster = main.querySelectorAll('[data-testid="phone-status"]');
    expect(cluster).toHaveLength(1);
    const slot = main.querySelector('[data-testid="page-header-slot"]')!;
    expect(slot.contains(cluster[0]!)).toBe(true);
    expect(cluster[0]!.querySelector('[data-sync-state]')!.getAttribute('data-sync-state')).toBe('synced');
    expect(cluster[0]!.querySelector('[data-bell="bare"]')).not.toBeNull();
  });

  it('the page starts below the notch: top padding for the safe area, and a cover that keeps scrolled content out of the status bar', () => {
    const { main, shell } = mountAt('/cases');
    expect(main.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(main.className).toContain('md:pt-0');
    const cover = shell.querySelector('[data-testid="safe-top-cover"]')!;
    expect(cover.getAttribute('aria-hidden')).toBe('true');
    expect(cover.className).toContain('fixed');
    expect(cover.className).toContain('h-[env(safe-area-inset-top)]');
    expect(cover.className).toContain('md:hidden');
  });

  it('inside a case: no padding and no cover from the shell (the editor header carries .safe-top itself) and no cluster (it has its own sync icon)', () => {
    const { main, shell } = mountAt('/cases/abc123/photos');
    expect(main.className).not.toContain('safe-area-inset-top');
    expect(shell.querySelector('[data-testid="safe-top-cover"]')).toBeNull();
    expect(main.querySelector('[data-testid="page-header-slot"]')).toBeNull();
    expect(main.querySelector('[data-testid="phone-status"]')).toBeNull();
  });

  it('inside a case the page has no bottom padding (there is no tab bar there), and everywhere else it keeps the room for the tab bar', () => {
    // The editor is exactly one screen tall with its own bottom bar: 72px of padding under it made the whole page scroll.
    const inCase = mountAt('/cases/abc123/photos').main;
    expect(inCase.className).not.toMatch(/\bpb-/);
    expect(inCase.className).not.toContain('72px');
    act(() => root!.unmount());
    host!.remove();
    const list = mountAt('/cases').main;
    expect(list.className).toContain('pb-[calc(72px+env(safe-area-inset-bottom))]');
    expect(list.className).toContain('md:pb-0');
  });

  it('the rail and the bottom bar are still the shell\'s own: the bell and sync live in the rail from 768px up (unchanged)', () => {
    const { shell } = mountAt('/cases');
    expect(shell.querySelector('aside')).not.toBeNull();
    expect(shell.querySelector('nav.safe-bottom')).not.toBeNull();
  });
});

describe('from 768px up (tablet and desktop)', () => {
  beforeEach(() => mockWidth(false));

  it('no cluster in the page (the rail has sync and the bell), and no strip', () => {
    const { main } = mountAt('/cases');
    expect(main.querySelector('[data-testid="phone-status"]')).toBeNull();
    expect(main.children).toHaveLength(1);
    // The rail still carries both.
    expect(host!.querySelector('aside [data-sync-state], aside button[aria-label^="Sync status"]')).not.toBeNull();
    expect(host!.querySelector('aside button[aria-label="Notifications"]')).not.toBeNull();
  });
});

/* ------------------------------ "My templates" is a tab of Cases, not a menu line ------------------------------ */

function Here() {
  return <p data-testid="here">{useLocation().pathname}</p>;
}
function mountShellAt(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<Here />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}
const link = (scope: ParentNode, label: string) => [...scope.querySelectorAll('a')].find((a) => (a.textContent ?? '').trim() === label || a.getAttribute('aria-label') === label) as HTMLAnchorElement | undefined;
const drawer = () => document.body.querySelector('[role="dialog"]')!;
const licenceWith = (templates: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates }, wallet: null, quota: null, serverTime: Date.now() }) as never;

describe('Patient feedback has its own menu line, right under Cases', () => {
  beforeEach(() => {
    localStorage.setItem('cc.rail', '0');
    useSession.setState({ licence: licenceWith(true) });
  });
  afterEach(() => {
    act(() => useNavMenu.getState().hide());
    useSession.setState({ licence: null });
  });

  it('is in the side rail under Cases, lit at /feedback, with its own icon', () => {
    mountShellAt('/feedback');
    const rail = host!.querySelector('aside')!;
    const names = [...rail.querySelector('nav')!.querySelectorAll('a')].map((a) => (a.textContent ?? '').trim());
    expect(names.slice(0, 3)).toEqual(['Home', 'Cases', 'Patient feedback']);
    const mine = link(rail, 'Patient feedback')!;
    expect(mine.getAttribute('href')).toBe('/feedback');
    expect(mine.getAttribute('aria-current')).toBe('page');
    expect(mine.querySelector('svg')).not.toBeNull();
    expect(link(rail, 'Cases')!.getAttribute('aria-current')).toBeNull();
  });

  it('is in the phone Menu drawer too', () => {
    mockWidth(true);
    mountShellAt('/cases');
    act(() => useNavMenu.getState().show('end'));
    expect(link(drawer(), 'Patient feedback')!.getAttribute('href')).toBe('/feedback');
  });

  it('is not there while the owner has the patient page off', () => {
    useSession.setState({ licence: { ...(licenceWith(true) as object), globalFeatures: { patientPage: false } } as never });
    mountShellAt('/cases');
    const rail = host!.querySelector('aside')!;
    expect(link(rail, 'Patient feedback')).toBeUndefined();
  });
});

describe('"My templates" is a tab of the Cases page, not a menu line', () => {
  beforeEach(() => {
    localStorage.setItem('cc.rail', '0');
    useSession.setState({ licence: licenceWith(true) });
  });
  afterEach(() => {
    act(() => useNavMenu.getState().hide());
    useSession.setState({ licence: null });
  });

  it('is not in the side rail any more', () => {
    mountShellAt('/cases');
    const rail = host!.querySelector('aside')!;
    const names = [...rail.querySelector('nav')!.querySelectorAll('a')].map((a) => (a.textContent ?? '').trim());
    expect(names).not.toContain('My templates');
    expect(names).toEqual(['Home', 'Cases', 'Patient feedback', 'Plans', 'How it works']);
    expect(link(rail, 'My templates')).toBeUndefined();
  });

  it('is not in the phone Menu drawer either', () => {
    mockWidth(true);
    mountShellAt('/cases');
    act(() => useNavMenu.getState().show('end'));
    expect(link(drawer(), 'Cases')).toBeTruthy();
    expect(link(drawer(), 'My templates')).toBeUndefined();
  });

  it('Cases is lit in the rail at /cases and at /cases/templates (and Settings is not)', () => {
    localStorage.setItem('cc.rail.account', '1');
    for (const path of ['/cases', '/cases/templates', '/cases/templates?specialty=ortho&tab=plan']) {
      mountShellAt(path);
      const rail = host!.querySelector('aside')!;
      expect(link(rail, 'Cases')!.getAttribute('aria-current'), path).toBe('page');
      expect(link(rail, 'Home')!.getAttribute('aria-current'), path).toBeNull();
      expect(link(rail, 'Settings')!.getAttribute('aria-current'), path).toBeNull();
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it('Cases is lit in the drawer at /cases/templates', () => {
    mockWidth(true);
    mountShellAt('/cases/templates');
    act(() => useNavMenu.getState().show('end'));
    expect(link(drawer(), 'Cases')!.getAttribute('aria-current')).toBe('page');
  });

  it('other Settings sections still light Settings, not Cases', () => {
    localStorage.setItem('cc.rail.account', '1');
    mountShellAt('/settings/profile');
    const rail = host!.querySelector('aside')!;
    expect(link(rail, 'Cases')!.getAttribute('aria-current')).toBeNull();
    expect(link(rail, 'Settings')!.getAttribute('aria-current')).toBe('page');
  });

  it('on a phone the bottom bar is there at /cases/templates, with Cases lit (it is not a case editor)', () => {
    mockWidth(true);
    mountShellAt('/cases/templates');
    const bar = host!.querySelector('nav[aria-label="Main navigation"].md\\:hidden')!;
    expect(bar).toBeTruthy();
    expect(link(bar, 'Cases')!.getAttribute('aria-current')).toBe('page');
    expect(link(bar, 'Home')!.getAttribute('aria-current')).toBeNull();
    // The safe-area cover and padding stay too: the page header sits below the notch.
    expect(host!.querySelector('[data-testid="safe-top-cover"]')).not.toBeNull();
  });

  it('inside a real case there is no bottom bar, as before', () => {
    mockWidth(true);
    mountShellAt('/cases/abc123def456/photos');
    expect(host!.querySelector('nav[aria-label="Main navigation"].md\\:hidden')).toBeNull();
    expect(host!.querySelector('[data-testid="safe-top-cover"]')).toBeNull();
  });
});
