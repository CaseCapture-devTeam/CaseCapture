import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus, type DriveSyncResult } from '@/features/drive/store';
import { SyncIndicator } from './SyncIndicator';

let root: Root | null = null;
let host: HTMLElement | null = null;
let finish: (() => void) | null = null;
const syncNow = vi.fn(async (): Promise<DriveSyncResult | undefined> => undefined);

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
function setup(status: DriveStatus, over: Partial<DriveState> = {}, available = true) {
  useSession.setState({ licence: licence(available), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, syncNow, lastLookAt: Date.now(), ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<SyncIndicator />));
  const trigger = host.querySelector('button')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ctrlKey: false }));
  });
}
const syncButton = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"] , button')].find((b) => (b.textContent ?? '').trim() === 'Sync now' || (b.textContent ?? '').trim() === 'Try again') as HTMLButtonElement | undefined;
const popover = () => document.body.querySelector('[role="menu"]')?.textContent ?? '';
const result = () => document.body.querySelector('[data-drive-sync-result]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  syncNow.mockReset();
  syncNow.mockImplementation(async () => {
    const r: DriveSyncResult = { kind: 'arrived', count: 3, at: Date.now() };
    useDrive.setState({ lastSync: r });
    return r;
  });
});
afterEach(async () => {
  finish?.();
  finish = null;
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('the sync status popover and Google Drive', () => {
  it('with Drive connected, "Sync now" also runs one full Drive pass and shows how it ended', async () => {
    setup('idle', { lastBackupAt: Date.now() - 60_000 });
    await render();
    await act(async () => syncButton()!.click());
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(result()?.textContent).toBe('3 cases arrived');
    expect(popover()).toContain('All synced');
  });

  it('without a Drive connection (or without Drive at all) the button does not touch Drive and no Drive result shows', async () => {
    setup('disconnected');
    await render();
    await act(async () => syncButton()!.click());
    expect(syncNow).not.toHaveBeenCalled();
    expect(result()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    setup('idle', {}, false);
    await render();
    await act(async () => syncButton()!.click());
    expect(syncNow).not.toHaveBeenCalled();
  });

  it('is disabled and shows it is working while a Drive pass runs', async () => {
    setup('idle');
    syncNow.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ kind: 'up_to_date', at: Date.now() });
        }),
    );
    await render();
    await act(async () => syncButton()!.click());
    expect(syncButton()!.disabled).toBe(true);
    await act(async () => finish!());
    expect(syncButton()!.disabled).toBe(false);
  });

  it('is disabled while an automatic Drive pass is running', async () => {
    setup('backing_up', { progress: { done: 1, total: 4 } });
    await render();
    expect(syncButton()!.disabled).toBe(true);
  });

  it('a problem is told in plain words and the button offers "Try again"', async () => {
    setup('idle', { lastSync: { kind: 'error', reason: 'busy', at: Date.now() } });
    await render();
    expect(result()?.textContent).toBe('Google asked us to slow down. Try again in a minute.');
    expect(syncButton()!.textContent).toBe('Try again');
    await act(async () => syncButton()!.click());
    expect(syncNow).toHaveBeenCalledTimes(1);
  });

  it('Arabic', async () => {
    await i18n.changeLanguage('ar');
    setup('idle', { lastSync: { kind: 'up_to_date', at: Date.now() } });
    await render();
    expect(result()?.textContent).toBe('كل شيء محدّث');
  });
});
