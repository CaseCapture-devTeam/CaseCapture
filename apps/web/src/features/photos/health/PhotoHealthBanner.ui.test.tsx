import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppUpdate } from '@/app/appUpdate';

const h = vi.hoisted(() => ({ probe: vi.fn() }));
// The real "virtual:pwa-register" only exists in a built app.
vi.mock('virtual:pwa-register', () => ({ registerSW: vi.fn(() => vi.fn()) }));
vi.mock('./probe', async (orig) => ({ ...(await orig<typeof import('./probe')>()), probeDevice: h.probe }));
vi.mock('@/features/sync/caseEvents', () => ({ trackPhotoHealth: vi.fn() }));

import { PhotoHealthBanner } from './PhotoHealthBanner';
import { resetPhotoHealth, usePhotoHealth } from './store';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  h.probe.mockReset();
  resetPhotoHealth();
  useAppUpdate.setState({ ready: false, snoozedUntil: 0, autoUpdating: false });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  resetPhotoHealth();
  useSession.setState({ user: null } as never);
  await i18n.changeLanguage('en');
});

async function mount(path = '/cases') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <PhotoHealthBanner />
      </MemoryRouter>,
    );
  });
}
const status = () => document.body.querySelector<HTMLElement>('[data-photo-health-banner] [role="status"]');
const stick = () => act(async () => usePhotoHealth.setState({ state: 'stuck', since: Date.now() }));

describe('PhotoHealthBanner', () => {
  it('shows nothing while the pictures are fine, or not known yet', async () => {
    await mount();
    expect(status()).toBeNull();
    await act(async () => usePhotoHealth.setState({ state: 'ok' }));
    expect(status()).toBeNull();
  });

  it('says what happened, that nothing is lost, and what to do (English)', async () => {
    await mount();
    await stick();
    const bar = status()!;
    expect(bar.textContent).toContain('This device cannot open your pictures right now');
    expect(bar.textContent).toContain('Your cases and pictures are safe. Close CaseCapture completely and open it again. If the pictures are still missing, restart this device.');
    expect(bar.querySelector('svg')).not.toBeNull(); // an icon, never colour alone
    expect(bar.getAttribute('aria-live')).toBe('polite');
  });

  it('says the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount();
    await stick();
    const bar = status()!;
    expect(bar.textContent).toContain('لا يستطيع هذا الجهاز فتح صورك الآن');
    expect(bar.textContent).toContain('حالاتك وصورك بأمان');
    expect(bar.textContent).toContain('تحقق مرة أخرى');
  });

  it('cannot be dismissed: the only button is "Check again", at least 44px tall', async () => {
    await mount();
    await stick();
    const buttons = [...status()!.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Check again']);
    expect(buttons[0]!.className).toContain('min-h-11');
  });

  it('"Check again" runs a check now, shows a spinner while it runs, and the bar goes away when the pictures can be read', async () => {
    await mount();
    await stick();
    let finish: (v: string) => void = () => undefined;
    h.probe.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const button = status()!.querySelector('button')!;
    await act(async () => button.click());
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(status()!.querySelector('button')!.disabled).toBe(true);
    expect(status()!.querySelector('button')!.getAttribute('aria-busy')).toBe('true');
    expect(status()!.querySelector('button')!.textContent).toBe('Checking…');
    await act(async () => finish('ok'));
    expect(usePhotoHealth.getState().state).toBe('ok');
    // The bar leaves with a short exit animation.
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    expect(status()).toBeNull();
  });

  it('stays when the check still finds the device stuck', async () => {
    await mount();
    await stick();
    h.probe.mockResolvedValue('stuck');
    await act(async () => status()!.querySelector('button')!.click());
    expect(usePhotoHealth.getState().state).toBe('stuck');
    expect(status()).not.toBeNull();
  });

  it('shows the short "Refreshing" notice, without the button, while the app is about to reload', async () => {
    await mount();
    await stick();
    await act(async () => usePhotoHealth.setState({ refreshing: true }));
    expect(status()!.textContent).toBe('Refreshing to bring your pictures back…');
    expect(status()!.querySelector('button')).toBeNull();
  });

  it('is not shown on a patient page', async () => {
    await mount('/p/abc');
    await stick();
    expect(status()).toBeNull();
  });

  it('stands above the "new version" bar when both are showing', async () => {
    await mount();
    await stick();
    const wrapper = () => document.body.querySelector<HTMLElement>('[data-photo-health-banner]')!;
    expect(wrapper().className).not.toContain('9rem');
    await act(async () => useAppUpdate.setState({ ready: true }));
    expect(wrapper().className).toContain('9rem');
  });

  it('inside a case it stands above the Back / Next bar of phones and tablets, never on it', async () => {
    useSession.setState({ user: { id: 'u1' } } as never);
    await mount('/cases/abc123def456/photos');
    await stick();
    const cls = document.body.querySelector<HTMLElement>('[data-photo-health-banner]')!.className;
    expect(cls).toContain('bottom-[calc(64px+env(safe-area-inset-bottom)+12px)]');
    expect(cls).toContain('lg:bottom-6');
  });
});
