import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DeviceCheckSection } from './DeviceCheckSection';
import { DeviceCheckBanner } from './DeviceCheckBanner';
import { evaluate, type DeviceFacts } from './check';
import { useDeviceCheck } from './store';

const ANDROID = 'Mozilla/5.0 (Linux; Android 12; K) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36';
const facts = (over: Partial<DeviceFacts> = {}): DeviceFacts => ({
  persisted: false, persistAsked: false, usedBytes: 200 * 1024 * 1024, quotaBytes: 20 * 1024 ** 3, notification: 'denied', pushSupport: 'ok', installed: false, ua: ANDROID, model: '',
  ours: { ms: null }, google: { ms: 5000 }, storageTest: null, ...over,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('en');
  // The screen asks the device again when it opens; here the answer is fixed.
  useDeviceCheck.setState({ lines: evaluate(facts()), at: 1, running: false, run: vi.fn(async () => undefined), protect: vi.fn(async () => true) });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});
async function mount(node: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
}

describe('Sync details: This device', () => {
  it('shows each line with its status, the reason and the exact steps for a warning, in English and Arabic', async () => {
    await mount(<DeviceCheckSection />);
    const rows = [...host!.querySelectorAll('[data-device-line]')].map((r) => [r.getAttribute('data-device-line'), r.getAttribute('data-status')]);
    expect(rows).toEqual(expect.arrayContaining([['persistent', 'warn'], ['installed', 'warn'], ['network', 'warn'], ['notifications', 'warn']]));
    const persistent = host!.querySelector('[data-device-line="persistent"]')!;
    expect(persistent.textContent).toContain('has not promised to keep your saved cases');
    expect(persistent.querySelectorAll('ol li').length).toBeGreaterThanOrEqual(3);
    expect(host!.querySelector('[data-device-line="network"]')!.textContent).toContain('dns.google');
    // Every action is at least 44 px high.
    for (const b of host!.querySelectorAll('button')) expect(b.className).toMatch(/h-11|size-11|min-h-11/);

    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(host!.querySelector('[data-device-line="persistent"]')!.textContent).toContain('لم يعد المتصفح');
    expect(host!.querySelector('[data-device-line="network"]')!.textContent).toContain('dns.google');
  });

  it('"Ask the browser to protect my cases" asks, and says what the browser answered', async () => {
    await mount(<DeviceCheckSection />);
    const button = host!.querySelector<HTMLButtonElement>('[data-device-protect]')!;
    await act(async () => button.click());
    expect(useDeviceCheck.getState().protect).toHaveBeenCalledTimes(1);
    expect(host!.querySelector('[data-device-protect-answer]')?.getAttribute('data-device-protect-answer')).toBe('yes');
  });

  it('"Test the connection" asks for the network measurement; "Check again" does not', async () => {
    await mount(<DeviceCheckSection />);
    const run = useDeviceCheck.getState().run as ReturnType<typeof vi.fn>;
    run.mockClear();
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-device-check-run]')!.click());
    expect(run).toHaveBeenLastCalledWith();
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-device-check-network]')!.click());
    expect(run).toHaveBeenLastCalledWith({ network: true });
  });
});

describe('Home banner', () => {
  it('shows for a warning about the cases, leads to Sync details, and a close silences it (also after a reload)', async () => {
    await mount(<DeviceCheckBanner />);
    const banner = host!.querySelector('[data-device-banner]')!;
    expect(banner.textContent).toContain('Protect the cases on this device');
    expect(banner.textContent).toContain('has not promised to keep your saved cases');
    expect(host!.querySelector('[data-device-banner-open]')!.getAttribute('href')).toBe('/settings/sync');
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-device-banner-later]')!.click());
    expect(host!.querySelector('[data-device-banner]')).toBeNull();

    act(() => root!.unmount());
    host!.remove();
    await mount(<DeviceCheckBanner />);
    expect(host!.querySelector('[data-device-banner]')).toBeNull();
  });

  it('stays away when the only warnings are about speed, notifications or the connection', async () => {
    useDeviceCheck.setState({ lines: evaluate(facts({ persisted: true })) });
    await mount(<DeviceCheckBanner />);
    expect(host!.querySelector('[data-device-banner]')).toBeNull();
  });
});
