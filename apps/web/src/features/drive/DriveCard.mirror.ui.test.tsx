import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DriveCard } from './DriveCard';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  confirm: vi.fn(async (_o: { title: string; option?: { label: string } }) => ({ ok: true, checked: false })),
}));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialogWithOption: mocks.confirm }));
vi.mock('./fullPhotos', () => ({ countPendingPhotos: async () => 0 }));

let root: Root | null = null;
let host: HTMLElement | null = null;
const disconnect = vi.fn(async (_o?: { forgetAccount?: boolean }) => undefined);

function setUp(status: DriveStatus, usesDrive: boolean) {
  useSession.setState({
    licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims,
    online: true,
    user: { id: 'u1', driveConnectedAt: usesDrive ? '2026-10-01T00:00:00.000Z' : null, driveAccountHint: usesDrive ? 'cases@example.com' : null } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, email: 'cases@example.com', disconnect });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
}
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  disconnect.mockClear();
  mocks.confirm.mockClear();
  mocks.confirm.mockResolvedValue({ ok: true, checked: false });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('DriveCard: disconnecting when the account backs up to Drive', () => {
  it('offers "Also stop asking on my other devices" (in English and Arabic)', async () => {
    setUp('idle', true);
    await render();
    await act(async () => button('Disconnect')!.click());
    expect(mocks.confirm.mock.calls[0]![0].option).toEqual({ label: 'Also stop asking on my other devices' });
    await i18n.changeLanguage('ar');
    mocks.confirm.mockClear();
    await act(async () => button('فصل الربط')!.click());
    expect(mocks.confirm.mock.calls[0]![0].option).toEqual({ label: 'ولا تسألني أيضًا على أجهزتي الأخرى' });
  });

  it('a plain disconnect (box left unticked) leaves the account alone', async () => {
    setUp('idle', true);
    await render();
    await act(async () => button('Disconnect')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(disconnect).toHaveBeenCalledWith({ forgetAccount: false });
  });

  it('with the box ticked the account stops telling the other devices', async () => {
    mocks.confirm.mockResolvedValue({ ok: true, checked: true });
    setUp('idle', true);
    await render();
    await act(async () => button('Disconnect')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(disconnect).toHaveBeenCalledWith({ forgetAccount: true });
  });

  it('cancelling disconnects nothing', async () => {
    mocks.confirm.mockResolvedValue({ ok: false, checked: false });
    setUp('idle', true);
    await render();
    await act(async () => button('Disconnect')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('an account that does not use Drive (nothing to stop) gets no extra choice', async () => {
    setUp('idle', false);
    await render();
    await act(async () => button('Disconnect')!.click());
    expect(mocks.confirm.mock.calls[0]![0].option).toBeUndefined();
  });
});
