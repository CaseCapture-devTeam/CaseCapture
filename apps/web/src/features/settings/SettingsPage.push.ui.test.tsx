import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { setTeams } from '@/features/team/testKit';
import { usePush } from '@/features/push/store';
import SettingsPage from './SettingsPage';

vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account section</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));
vi.mock('@/features/push/api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // the page reads the width to choose its layout; a wide screen needs no more than this
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  usePush.setState({ state: 'off', checked: true });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useAppConfig.setState({ config: null, loaded: false });
  useSession.setState({ licence: null, user: null });
  usePush.getState().reset();
});

async function mount(teams: boolean) {
  setTeams(teams);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/settings/profile']}>
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 30)));
}

describe('Settings > Profile: notifications on this phone', () => {
  it('sits next to "E-mail me about shared cases" while the team switch is on', async () => {
    await mount(true);
    const email = host!.querySelector('[data-testid="settings-team-emails"]')!;
    const push = host!.querySelector('[data-testid="settings-push"]')!;
    expect(email).not.toBeNull();
    expect(push).not.toBeNull();
    expect(email.nextElementSibling).toBe(push);
    expect(push.textContent).toContain('Notifications on this phone');
  });

  it('is not there while the team switch is off', async () => {
    await mount(false);
    expect(host!.querySelector('[data-testid="settings-push"]')).toBeNull();
  });
});
