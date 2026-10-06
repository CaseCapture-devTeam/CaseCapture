import { Route, Routes } from 'react-router-dom';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage } from './testKit';
import { setTeamStore } from './useTeam';
import TeaserPage from './TeaserPage';

const h = harness();
const page = (
  <Routes>
    <Route path="/j/:inviteId" element={<TeaserPage />} />
  </Routes>
);
/** A visitor: nobody signed in, no licence card; only the public settings. */
const visitor = (teams: boolean | null) => {
  useSession.setState({ user: null, licence: null });
  useAppConfig.setState(teams === null ? { config: null, loaded: false } : { config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams } } as never, loaded: true });
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  plugSampleStore();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  await setLanguage('en');
});

describe('the invitation page for someone without an account', () => {
  it('says who invited them, the specialty and the photo count, and shows no patient detail', async () => {
    visitor(true);
    await h.mount(page, '/j/sample');
    expect(h.q('h1')!.textContent).toBe('Dr. Yousef invited you to follow a case');
    expect(h.body()).toContain('Endodontics');
    expect(h.body()).toContain('6 photos, locked until you sign in');
    expect(h.body()).toContain('Sample');
    expect(h.body()).toContain('No patient details are shown here.');
    expect(document.title).toBe('A case shared with you: CaseCapture');
    expect(document.head.querySelector('meta[name="robots"]')!.getAttribute('content')).toBe('noindex, nofollow');
  });

  it('shows blurred, locked placeholder tiles, never pictures', async () => {
    visitor(true);
    await h.mount(page, '/j/sample');
    const tiles = h.q('[data-teaser-tiles]')!;
    expect(tiles.getAttribute('aria-hidden')).toBe('true');
    expect(tiles.children).toHaveLength(6);
    expect([...tiles.children].every((t) => t.querySelector('.blur-md') && t.querySelector('svg.lucide-lock'))).toBe(true);
    expect(h.all('img')).toHaveLength(0);
  });

  it('offers Create your free account and Log in (a plain sign-up until the server knows the team source)', async () => {
    visitor(true);
    await h.mount(page, '/j/sample');
    expect(h.btn('Create your free account')!.getAttribute('href')).toBe('/register');
    expect(h.btn('Log in')!.getAttribute('href')).toBe('/login');
    expect(h.all('a').every((a) => !(a.getAttribute('href') ?? '').includes('src=team'))).toBe(true);
    expect(h.btn('Create your free account')!.className).toContain('h-12');
  });

  it('is "not available" when the team switch is off, exactly like a link nobody knows', async () => {
    visitor(false);
    await h.mount(page, '/j/sample');
    const off = h.q('main')!.textContent;
    expect(off).toBe('This link is not availableIt may have expired, or it is not open yet. Ask your colleague to send it again.');
    expect(h.all('a')).toHaveLength(0);
    expect(h.q('[data-teaser-tiles]')).toBeNull();
    await h.unmount();
    visitor(true);
    await h.mount(page, '/j/unknown-link');
    expect(h.q('main')!.textContent).toBe(off);
  });

  it('is "not available" when the public settings never say yes (an old cached answer without the key)', async () => {
    useSession.setState({ user: null, licence: null });
    useAppConfig.setState({ config: { globalFeatures: undefined } as never, loaded: true });
    await h.mount(page, '/j/sample');
    expect(h.q('main')!.textContent).toContain('This link is not available');
  });

  it('waits (a loading state) until the public settings are known', async () => {
    visitor(null);
    await h.mount(page, '/j/sample');
    expect(h.q('[role="status"]')!.textContent).toContain('Opening the invitation…');
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never, loaded: true });
    await flush();
    expect(h.q('h1')!.textContent).toContain('invited you');
  });

  it('says "not available" when the invitation cannot be read', async () => {
    visitor(true);
    setTeamStore({ ...plugSampleStore().store, previewInvite: () => Promise.reject(new Error('x')) } as never);
    await h.mount(page, '/j/sample');
    expect(h.q('main')!.textContent).toContain('This link is not available');
  });

  it('reads in Arabic, right to left', async () => {
    await setLanguage('ar');
    visitor(true);
    await h.mount(page, '/j/sample');
    expect(document.documentElement.dir).toBe('rtl');
    expect(h.q('h1')!.textContent).toBe('دعاك Dr. Yousef لمتابعة حالة');
    expect(h.body()).toContain('6 صور، مقفلة حتى تسجّل الدخول');
    expect(h.btn('أنشئ حسابك المجاني')).toBeDefined();
    expect(h.btn('تسجيل الدخول')).toBeDefined();
    expect(h.q('main')!.outerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });
});
