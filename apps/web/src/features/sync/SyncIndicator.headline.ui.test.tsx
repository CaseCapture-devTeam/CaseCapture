import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { setDriveLook } from '@/features/drive/beat';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from '@/features/drive/store';
import { useEmailGate } from './emailGate';
import { useSyncStatus } from './engine';
import { SyncIndicator } from './SyncIndicator';

/** The first line of the panel: "All synced" only when it is true; otherwise what is true, in order of importance (see headline.ts). */
let root: Root | null = null;
let host: HTMLElement | null = null;

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
const MIN = 60_000;
function setup(status: DriveStatus, over: Partial<DriveState> = {}, usage: Partial<ReturnType<typeof useSyncStatus.getState>> = {}) {
  useSession.setState({ licence: licence(), online: true, user: { id: 'u', name: 'Dr', email: 'a@b.c', role: 'dentist', emailVerified: true } as never });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useEmailGate.setState({ blocked: false });
  useSyncStatus.setState({ pending: 0, syncing: false, lastSyncAt: null, lastError: null, nextRetryAt: null, ...usage });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, lastBackupAt: Date.now() - 2 * MIN, lastLookAt: Date.now() - MIN, ...over });
}
async function render(props: { quiet?: boolean } = {}, router = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      router ? (
        <MemoryRouter>
          <SyncIndicator {...props} />
        </MemoryRouter>
      ) : (
        <SyncIndicator {...props} />
      ),
    ),
  );
}
async function open() {
  await act(async () => {
    host!.querySelector('button')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ctrlKey: false }));
  });
}
async function reset() {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
}
/** The panel's first line and the sentence under it. */
const panel = () => {
  const box = document.body.querySelector('[role="menu"] [role="status"]')!;
  return { line: box.querySelector('.font-bold')!.textContent, body: box.querySelector('p')!.textContent };
};
const pill = () => host!.querySelector('button')!.textContent;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  setDriveLook(null);
  useDrive.setState({ ...DRIVE_IDLE });
  useSyncStatus.setState({ pending: 0, syncing: false, lastSyncAt: null, lastError: null, nextRetryAt: null });
});

describe('the headline of the sync panel', () => {
  it('"All synced" when nothing is waiting, the last pass was fine and the last look at Drive is recent', async () => {
    setup('idle');
    await render();
    await open();
    expect(panel().line).toBe('All synced');
    expect(pill()).toBe('All synced');
  });

  it('"Not sent yet: N cases" when cases wait to go to Google Drive (and "1 case" for one)', async () => {
    setup('idle', { pendingCount: 3, pendingTextCount: 3 });
    await render();
    await open();
    expect(panel().line).toBe('Not sent yet: 3 cases');
    expect(pill()).toBe('Not sent: 3');
    expect(panel().body).toContain('safe on this device');
    await act(async () => useDrive.setState({ pendingCount: 1, pendingTextCount: 1 }));
    expect(panel().line).toBe('Not sent yet: 1 case');
  });

  it('never "All synced" while only pictures wait, and says the text is already in Google Drive', async () => {
    setup('idle', { pendingCount: 1, pendingTextCount: 0 });
    await render();
    await open();
    expect(panel().line).toBe('Not sent yet: 1 case');
    expect(pill()).not.toBe('All synced');
    expect(panel().body).toContain('text of your cases is already saved in Google Drive');
  });

  it('says why: this device cannot open its pictures (slow storage)', async () => {
    setup('paused_pictures', { pendingCount: 1, pendingTextCount: 1, lastError: 'pictures' });
    await render();
    await open();
    expect(panel().line).toBe('Not sent yet: 1 case');
    expect(panel().body).toContain('its storage is slow');
  });

  it('"Cannot reach Google Drive (timed out)" after a time-out', async () => {
    setup('error', { lastError: 'timeout' });
    await render();
    await open();
    expect(panel().line).toBe('Cannot reach Google Drive (timed out)');
    expect(pill()).toBe('Drive not answering');
    // the Drive line under it says it too
    expect(document.body.querySelector('[data-drive-line]')!.textContent).toBe('Google Drive: not answering (timed out), trying again');
    expect(host!.querySelector('[data-drive-warning]')).not.toBeNull();
  });

  it('"Cannot reach Google Drive" when Drive is paused although the device is online', async () => {
    setup('paused_offline', { lastError: 'offline' });
    await render();
    await open();
    expect(panel().line).toBe('Cannot reach Google Drive');
  });

  it('"Cannot reach our server" when our own server did not answer the sign-in renewal, or the usage counts cannot be sent', async () => {
    setup('error', { lastError: 'our_server_timeout' });
    await render();
    await open();
    expect(panel().line).toBe('Cannot reach our server');
    expect(document.body.querySelector('[data-drive-line]')!.textContent).toBe('Our server: not answering, trying again');
    await reset();
    setup('idle', {}, { pending: 2, lastError: 'Network unavailable' });
    await render();
    await open();
    expect(panel().line).toBe('Cannot reach our server');
  });

  it('"Another tab is syncing" when this tab stepped aside or "Sync now" could not get the lock', async () => {
    setup('idle', { lastError: 'busy_elsewhere' });
    await render();
    await open();
    expect(panel().line).toBe('Another tab is syncing');
    expect(pill()).toBe('Other tab syncing');
    await act(async () => useDrive.setState({ status: 'error' }));
    expect(panel().line).toBe('Another tab is syncing');
  });

  it('"Waiting for a good moment to update the open case" while a newer copy waits for the editor', async () => {
    setup('idle', { restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render();
    await open();
    expect(panel().line).toBe('Waiting for a good moment to update the open case');
    expect(pill()).toBe('Update waiting');
  });

  it('"Last checked 25 min ago" when the last look at Drive is older than 10 minutes', async () => {
    setup('idle', { lastLookAt: Date.now() - 25 * MIN });
    await render();
    await open();
    expect(panel().line).toBe('Last checked 25 min ago');
    expect(pill()).toBe('Not checked lately');
    expect(panel().body).toContain('Tap Sync now');
  });

  it('"Not checked yet" when there has been no look at all; the persisted time of the last restore counts as a look', async () => {
    setup('idle', { lastLookAt: null, lastRestoreAt: null });
    await render();
    await open();
    expect(panel().line).toBe('Not checked yet');
    await act(async () => useDrive.setState({ lastRestoreAt: Date.now() - 2 * MIN }));
    expect(panel().line).toBe('All synced');
  });

  it('an old look is not a problem while the tab is hidden', async () => {
    setup('idle', { lastLookAt: Date.now() - 25 * MIN });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await render();
      await open();
      expect(panel().line).toBe('All synced');
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });

  it('opening the panel on a stale headline asks for a quiet look at Drive (and not when all is fine)', async () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    setup('idle', { lastLookAt: Date.now() - 25 * MIN });
    await render();
    await open();
    expect(look).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledWith({ ifOlderThanMs: 30_000, why: 'panel' });
    look.mockClear();
    await reset();
    setup('idle');
    await render();
    await open();
    expect(look).not.toHaveBeenCalled();
  });

  it('keeps the lines it had (backed up N ago, last synced) and the Sync now button, and adds a Details link to the Sync details screen', async () => {
    setup('idle');
    await render({}, true);
    await open();
    const menu = document.body.querySelector('[role="menu"]')!;
    expect(menu.textContent).toContain('Google Drive: backed up 2 min ago');
    expect(menu.textContent).toContain('Not synced yet');
    expect([...menu.querySelectorAll('button')].some((b) => b.textContent === 'Sync now')).toBe(true);
    const link = [...menu.querySelectorAll('a')].find((a) => a.textContent === 'Details')!;
    expect(link.getAttribute('href')).toBe('/settings/sync');
  });

  it('the Details link is a plain link where there is no router (it never crashes)', async () => {
    setup('idle');
    await render();
    await open();
    expect(document.body.querySelector('[role="menu"] a')!.getAttribute('href')).toBe('/settings/sync');
  });

  it('Arabic: every headline has its words, and the plural of "cases"', async () => {
    await i18n.changeLanguage('ar');
    const lines: [DriveStatus, Partial<DriveState>, string][] = [
      ['idle', { pendingCount: 2 }, 'لم تُرسل بعد: حالتان'],
      ['idle', { pendingCount: 1 }, 'لم تُرسل بعد: حالة واحدة'],
      ['idle', { pendingCount: 5 }, 'لم تُرسل بعد: 5 حالات'],
      ['idle', { pendingCount: 11 }, 'لم تُرسل بعد: 11 حالة'],
      ['error', { lastError: 'timeout' }, 'تعذّر الوصول إلى جوجل درايف (انتهت المهلة)'],
      ['error', { lastError: 'our_server_timeout' }, 'تعذّر الوصول إلى خادمنا'],
      ['idle', { lastError: 'busy_elsewhere' }, 'تبويب آخر يقوم بالمزامنة'],
      ['idle', { restoreHeld: 1, restoreHeldIds: ['c'] }, 'بانتظار لحظة مناسبة لتحديث الحالة المفتوحة'],
    ];
    for (const [status, over, expected] of lines) {
      await reset();
      setup(status, over);
      await render();
      await open();
      expect(panel().line, expected).toBe(expected);
    }
  });
});
