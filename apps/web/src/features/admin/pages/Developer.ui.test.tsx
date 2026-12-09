import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, DEFAULT_ROLE_PERMISSIONS, type AdminMeResponse, type AdminUserDetailResponse, type AdminUserRowDto, type AdminUserTechnicalDto } from '@casecapture/shared';
import i18n from '@/i18n';

const settingsForPage = vi.fn();
const usersList = vi.fn();
const usersDetail = vi.fn();
const usersTechnical = vi.fn();
const usersFeatures = vi.fn();
vi.mock('../api', () => ({
  adminApi: {
    settings: { getForPage: (...a: unknown[]) => settingsForPage(...a), put: vi.fn() },
    users: {
      list: (...a: unknown[]) => usersList(...a),
      detail: (...a: unknown[]) => usersDetail(...a),
      technical: (...a: unknown[]) => usersTechnical(...a),
      features: (...a: unknown[]) => usersFeatures(...a),
      timeline: vi.fn(),
    },
  },
  saveBlob: vi.fn(),
}));
vi.mock('@/features/billing/api', () => ({ billingApi: { plans: vi.fn().mockResolvedValue({ plans: [] }) } }));

import { useAdmin } from '../access';
import Settings from './Settings';
import UserDetail from './UserDetail';
import Users from './Users';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const asDeveloper = () =>
  useAdmin.setState({
    status: 'ready',
    me: { user: { id: 'me', name: 'Dina Developer', email: 'dina@example.com', phone: '+201000000001', role: 'developer' }, role: 'developer', permissions: [...DEFAULT_ROLE_PERMISSIONS.developer], mfa: { enabled: true } } as AdminMeResponse,
  });
const asSupport = () =>
  useAdmin.setState({
    status: 'ready',
    me: { user: { id: 'me', name: 'Sara', email: 'sara@example.com', phone: '+201000000002', role: 'support' }, role: 'support', permissions: [...DEFAULT_ROLE_PERMISSIONS.support], mfa: { enabled: true } } as AdminMeResponse,
  });

beforeEach(async () => {
  for (const m of [settingsForPage, usersList, usersDetail, usersTechnical, usersFeatures]) m.mockReset();
  usersFeatures.mockResolvedValue({ items: [], shareStats: { links: 0, opens: 0, visits: 0, signups: 0 } });
  await i18n.changeLanguage('en');
  window.matchMedia = ((query: string) => ({ matches: query.includes('min-width: 768px'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
});

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}
const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function show(path: string, element: React.ReactNode, routePath: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={routePath} element={element} />
        </Routes>
        <Where />
      </MemoryRouter>,
    ),
  );
  await tick();
  await tick();
}
const text = () => host!.textContent ?? '';
const where = () => document.querySelector('[data-testid="where"]')!.textContent;

describe.each(['en', 'ar'] as const)('Settings as the Developer (%s)', (lang) => {
  it('shows the feature switches only, read only, with no other settings screen', async () => {
    await i18n.changeLanguage(lang);
    asDeveloper();
    settingsForPage.mockResolvedValue({ restricted: true, features: { ...DEFAULT_GLOBAL_FEATURES, journey: true, teams: false } });
    await show('/admin/settings', <Settings />, '/admin/settings/:group?');
    expect(where()).toBe('/admin/settings/features');
    const tabs = [...host!.querySelectorAll('nav a')].map((a) => a.textContent);
    expect(tabs).toEqual([i18n.t('console.settings.group.features', { lng: lang })]);
    expect(text()).toContain(i18n.t('console.settings.featuresTitle', { lng: lang }));
    const switches = [...host!.querySelectorAll<HTMLElement>('[role="switch"], input[type="checkbox"]')];
    expect(switches.length).toBeGreaterThan(5);
    for (const s of switches) expect((s as HTMLInputElement).disabled || s.getAttribute('aria-disabled') === 'true' || s.hasAttribute('disabled'), s.outerHTML).toBe(true);
    // nothing of the other groups
    for (const g of ['payments', 'trial', 'registration', 'support', 'legal', 'maintenance']) expect(tabs).not.toContain(i18n.t(`console.settings.group.${g}`, { lng: lang }));
  });

  it('typing another settings address leads back to the feature switches', async () => {
    await i18n.changeLanguage(lang);
    asDeveloper();
    settingsForPage.mockResolvedValue({ restricted: true, features: { ...DEFAULT_GLOBAL_FEATURES } });
    await show('/admin/settings/payments', <Settings />, '/admin/settings/:group?');
    expect(where()).toBe('/admin/settings/features');
  });
});

const row = (over: Partial<AdminUserRowDto> = {}): AdminUserRowDto => ({
  id: 'u1',
  name: 'Dr Layla Hassan',
  email: 'l***@private-mail.example',
  phone: '',
  role: 'user',
  status: 'active',
  planCode: '',
  billing: null,
  subEndsAt: null,
  casesUsedThisPeriod: 0,
  casesTotal: 12,
  trialUsed: 0,
  trialLimit: 0,
  lastActiveAt: new Date(Date.now() - 86_400_000).toISOString(),
  createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
  governorate: 'cairo',
  mainSpecialty: 'ortho',
  ...over,
});

describe.each(['en', 'ar'] as const)('the dentist list as the Developer (%s)', (lang) => {
  it('shows names and the technical columns: no e-mail, no phone, no plan column or filter, no WhatsApp, a name-only search', async () => {
    await i18n.changeLanguage(lang);
    asDeveloper();
    usersList.mockResolvedValue({ items: [row()], total: 1, nextCursor: null });
    await show('/admin/users', <Users />, '/admin/users');
    expect(text()).toContain('Dr Layla Hassan');
    expect(text()).not.toContain('private-mail');
    const headers = [...host!.querySelectorAll('th')].map((h) => h.textContent);
    expect(headers).not.toContain(i18n.t('console.users.colPlan', { lng: lang }));
    expect(headers).not.toContain(i18n.t('console.users.colContact', { lng: lang }));
    expect(headers).toContain(i18n.t('console.users.colCases', { lng: lang }));
    expect(host!.querySelector('a[href^="https://wa.me"]')).toBeNull();
    expect(text()).not.toContain(i18n.t('console.users.filterPlan', { lng: lang }));
    const search = host!.querySelector<HTMLInputElement>('input[type="search"], input[placeholder]')!;
    expect(search.placeholder).toBe(i18n.t('console.users.searchNamePh', { lng: lang }));
  });

  it('while support (who may see contact details and plans) still gets them', async () => {
    await i18n.changeLanguage(lang);
    asSupport();
    usersList.mockResolvedValue({ items: [row({ email: 'layla@private-mail.example', phone: '+201055566677', planCode: 'basic' })], total: 1, nextCursor: null });
    await show('/admin/users', <Users />, '/admin/users');
    expect(text()).toContain('layla@private-mail.example');
    expect(text()).toContain('+201055566677');
    expect([...host!.querySelectorAll('th')].map((h) => h.textContent)).toContain(i18n.t('console.users.colPlan', { lng: lang }));
    expect(host!.querySelector('a[href^="https://wa.me"]')).not.toBeNull();
  });
});

const detail = (): AdminUserDetailResponse =>
  ({
    profile: { id: 'u1', name: 'Dr Layla Hassan', email: 'l***@private-mail.example', phone: '', role: 'user', status: 'active', suspendedReason: null, emailVerified: true, trialLimitOverride: null, lastLoginAt: null, createdAt: new Date().toISOString(), governorate: 'cairo', city: null, mainSpecialty: 'ortho', clinicType: null, marketingOptIn: false, whatsappBlocked: false },
    quota: { trial: { limit: 0, used: 0, remaining: 0, override: null }, monthlyLimit: null, usedThisPeriod: 0, periodStart: null, periodEnd: null, bonusRemaining: 0, bonusGranted: 0 },
    subscriptions: { current: null, scheduled: [], history: [] },
    requests: [],
    cases: [],
    timeline: { items: [], nextCursor: null },
    sessions: [{ id: 's1', deviceLabel: 'Chrome on Android', userAgent: 'x', ip: null, createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() }],
    notes: [],
    wallet: { balance: 0, reuseFlags: 0 },
    referral: { invitedBy: null, invited: 0, joined: 0, code: null, blocked: false },
  }) as AdminUserDetailResponse;

const technical = (): AdminUserTechnicalDto => ({
  devices: [{ deviceId: 'a1b2c3', lastSeenAt: new Date().toISOString(), events: 40, build: 'bbbb222-mgabc', formFactor: 'tablet', os: 'Android 12', browser: 'Chrome 141', installed: true }],
  reports: [{ id: 'r1', createdAt: new Date().toISOString(), kind: 'sync_slow', signature: 'sync.slow.send', build: 'bbbb222-mgabc', formFactor: 'tablet', os: 'Android 12', browser: 'Chrome 141', note: 'It is slow' }],
  sync: { days: 7, requests: 1234, rowsRead: 5000, rowsWritten: 300, cpuMs: 900, lastDay: '2026-10-20', lastLoginAt: new Date().toISOString(), activeSessions: 2 },
});

describe.each(['en', 'ar'] as const)('one dentist as the Developer (%s)', (lang) => {
  it('shows the technical side only: the tabs, no contact buttons, no plan, no actions', async () => {
    await i18n.changeLanguage(lang);
    asDeveloper();
    usersDetail.mockResolvedValue(detail());
    usersTechnical.mockResolvedValue(technical());
    await show('/admin/users/u1', <UserDetail />, '/admin/users/:id');
    const tabs = [...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim());
    const label = (k: string) => i18n.t(`console.userDetail.tab.${k}`, { lng: lang });
    expect(tabs).toEqual([label('overview'), label('activity'), label('cases'), label('devices'), label('technical')]);
    for (const hidden of ['subscriptions', 'payments', 'wallet', 'notes']) expect(tabs).not.toContain(label(hidden));
    expect(text()).toContain('Dr Layla Hassan');
    expect(text()).not.toContain('private-mail');
    expect(host!.querySelector('a[href^="tel:"], a[href^="mailto:"], a[href^="https://wa.me"]')).toBeNull();
    expect(host!.querySelector('[aria-haspopup="menu"]')).toBeNull(); // no Actions menu: nothing to suspend, grant, delete or reset
    expect(text()).not.toContain(i18n.t('console.userDetail.quota', { lng: lang }));
  });

  it('the Technical tab lists the devices with their app build, the sync figures and the latest problem reports', async () => {
    await i18n.changeLanguage(lang);
    asDeveloper();
    usersDetail.mockResolvedValue(detail());
    usersTechnical.mockResolvedValue(technical());
    await show('/admin/users/u1?tab=technical', <UserDetail />, '/admin/users/:id');
    expect(usersTechnical).toHaveBeenCalledWith('u1');
    expect(text()).toContain('a1b2c3');
    expect(text()).toContain('Chrome 141');
    expect(text()).toContain(i18n.t('console.userDetail.technical.syncTitle', { lng: lang }));
    const link = host!.querySelector<HTMLAnchorElement>('a[href="/admin/issues?g=sync.slow.send"]');
    expect(link).not.toBeNull();
    expect(text()).toContain('It is slow');
  });

  it('support (contact and money allowed) keeps the full page with every tab', async () => {
    await i18n.changeLanguage(lang);
    asSupport();
    const full = detail();
    full.profile = { ...full.profile, email: 'layla@private-mail.example', phone: '+201055566677' };
    usersDetail.mockResolvedValue(full);
    await show('/admin/users/u1', <UserDetail />, '/admin/users/:id');
    const tabs = [...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim());
    const label = (k: string) => i18n.t(`console.userDetail.tab.${k}`, { lng: lang });
    expect(tabs).toEqual([label('overview'), label('activity'), label('subscriptions'), label('payments'), label('wallet'), label('cases'), label('devices'), label('notes')]);
    expect(text()).toContain('layla@private-mail.example');
    expect(host!.querySelector('a[href^="tel:"]')).not.toBeNull();
  });
});
