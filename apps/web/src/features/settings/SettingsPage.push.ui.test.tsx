import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { setTeams } from '@/features/team/testKit';
import { usePush } from '@/features/push/store';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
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
  it('sits next to "E-mail me about shared cases" while the team switch is on, with the sound switch directly under it', async () => {
    await mount(true);
    const email = host!.querySelector('[data-testid="settings-team-emails"]')!;
    const push = host!.querySelector('[data-testid="settings-push"]')!;
    const sound = host!.querySelector('[data-testid="settings-notify-sound"]')!;
    expect(email).not.toBeNull();
    expect(push).not.toBeNull();
    expect(email.nextElementSibling).toBe(push);
    expect(push.nextElementSibling).toBe(sound);
    expect(push.textContent).toContain('Notifications on this phone');
  });

  it('is there for EVERY dentist, also while the team switch is off (notifications are not only about team cases), and the e-mail switch is not', async () => {
    await mount(false);
    const push = host!.querySelector('[data-testid="settings-push"]')!;
    expect(push).not.toBeNull();
    expect(host!.querySelector('[data-testid="settings-team-emails"]')).toBeNull();
    expect(push.nextElementSibling).toBe(host!.querySelector('[data-testid="settings-notify-sound"]'));
    expect(push.textContent).toContain('your team, our support and your account');
    expect(push.textContent).toContain('A notification never contains patient details.');
  });
});

describe('Settings > Profile: sound for notifications', () => {
  beforeEach(() => useSettings.setState({ ...DEFAULT_SETTINGS }));
  afterEach(() => useSettings.setState({ ...DEFAULT_SETTINGS }));

  it('is a switch (on by default) with the hint about the phone own sound, directly under the notifications row', async () => {
    await mount(false);
    const row = host!.querySelector('[data-testid="settings-notify-sound"]')!;
    const toggle = row.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(row.textContent).toContain('Sound for notifications');
    expect(row.textContent).toContain('Plays a short sound when CaseCapture is open. When it is closed, your phone uses its own notification sound.');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(host!.querySelector('[data-testid="settings-push"]')!.nextElementSibling).toBe(row);
  });

  it('turns the chime off and on, as the synced preference notifySound', async () => {
    await mount(false);
    const toggle = () => host!.querySelector('[data-testid="settings-notify-sound"] button[role="switch"]') as HTMLButtonElement;
    await act(async () => toggle().click());
    expect(useSettings.getState().notifySound).toBe(false);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle().click());
    expect(useSettings.getState().notifySound).toBe(true);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await mount(false);
    const row = host!.querySelector('[data-testid="settings-notify-sound"]')!;
    expect(row.textContent).toContain('صوت للإشعارات');
    expect(row.textContent).toContain('يُشغّل صوتًا قصيرًا عندما يكون CaseCapture مفتوحًا');
    await i18n.changeLanguage('en');
  });
});
