import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from '@/features/drive/store';
import { SyncIndicator } from './SyncIndicator';

let root: Root | null = null;
let host: HTMLElement | null = null;

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
function setup(status: DriveStatus, over: Partial<DriveState> = {}, available = true) {
  useSession.setState({ licence: licence(available), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, lastLookAt: Date.now(), ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<SyncIndicator />));
}
async function openPopover() {
  const trigger = host!.querySelector('button')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ctrlKey: false }));
  });
  return document.body.querySelector('[data-drive-line]');
}
const dot = () => host!.querySelector('[data-drive-warning]');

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
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('SyncIndicator and Google Drive', () => {
  it('shows the Drive state as a second line in the details, without a warning dot while all is well', async () => {
    setup('idle', { lastBackupAt: Date.now() - 5 * 60_000 });
    await render();
    expect(dot()).toBeNull();
    const line = await openPopover();
    expect(line?.textContent).toMatch(/^Google Drive: backed up .*5/);
  });

  it('describes backing up with its progress', async () => {
    setup('backing_up', { progress: { done: 3, total: 12 } });
    await render();
    expect((await openPopover())?.textContent).toBe('Google Drive: backing up 3 of 12');
  });

  it('describes restoring with its progress, and "checking" before the count is known; Arabic too', async () => {
    setup('restoring', { restore: { done: 4, total: 42 } });
    await render();
    expect((await openPopover())?.textContent).toBe('Google Drive: restoring 4 of 42');
    expect(dot()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    setup('restoring', { restore: null });
    await render();
    expect((await openPopover())?.textContent).toBe('Google Drive: checking for your cases…');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await i18n.changeLanguage('ar');
    setup('restoring', { restore: { done: 4, total: 42 } });
    await render();
    expect((await openPopover())?.textContent).toBe(i18n.t('drive.indicatorRestoringProgress', { done: 4, total: 42 }));
    expect(i18n.t('drive.indicatorRestoringProgress', { done: 4, total: 42 })).toMatch(/[؀-ۿ]/);
  });

  it('a warning dot appears for each problem state, and the button name mentions it', async () => {
    for (const [status, text] of [['error_auth', 'please reconnect'], ['error_full', 'full'], ['error', 'problem']] as const) {
      setup(status);
      await render();
      expect(dot(), status).not.toBeNull();
      expect(host!.querySelector('button')!.getAttribute('aria-label'), status).toContain(text);
      await act(async () => root!.unmount());
      host!.remove();
      document.body.innerHTML = '';
    }
  });

  it('an offline pause is shown as a line but is not a warning dot', async () => {
    setup('paused_offline');
    await render();
    expect(dot()).toBeNull();
    expect((await openPopover())?.textContent).toBe('Google Drive: paused until you are online');
  });

  it('waiting for the pictures to open is shown as its own line, not as an offline pause and not as a warning dot', async () => {
    setup('paused_pictures');
    await render();
    expect(dot()).toBeNull();
    expect((await openPopover())?.textContent).toBe('Google Drive: waiting for your pictures to open');
  });

  it('shows nothing about Drive when it is not connected, off, or not available', async () => {
    for (const [status, available] of [['disconnected', true], ['off', true], ['error_auth', false]] as const) {
      setup(status, {}, available);
      await render();
      expect(dot(), `${status}/${available}`).toBeNull();
      expect(await openPopover()).toBeNull();
      await act(async () => root!.unmount());
      host!.remove();
      document.body.innerHTML = '';
    }
  });

  it('is translated', async () => {
    await i18n.changeLanguage('ar');
    setup('error_full');
    await render();
    expect(host!.querySelector('button')!.getAttribute('aria-label')).toContain(i18n.t('drive.indicatorFull'));
    expect(i18n.t('drive.indicatorFull')).toMatch(/[؀-ۿ]/);
  });
});

describe('SyncIndicator while cases are brought in from Google Drive', () => {
  const pill = () => host!.querySelector('button')!;
  const label = () => pill().querySelector('span')!.textContent;

  it('counts as syncing, with its own words and the progress', async () => {
    setup('restoring', { restore: { done: 3, total: 12 } });
    await render();
    expect(label()).toBe('Bringing your cases 3/12');
    expect(pill().getAttribute('aria-label')).toContain('Bringing your cases 3/12');
    // The popover line that already existed stays.
    expect((await openPopover())?.textContent).toBe('Google Drive: restoring 3 of 12');
  });

  it('says "Bringing your cases…" before the total is known, and right after coming back from Google (before the engine reports)', async () => {
    setup('restoring', { restore: null });
    await render();
    expect(label()).toBe('Bringing your cases…');
    await act(async () => useDrive.setState({ status: 'idle', restore: null, restoreWanted: true }));
    expect(label()).toBe('Bringing your cases…');
    await act(async () => useDrive.setState({ restoreWanted: false }));
    expect(label()).toBe('All synced');
  });

  it('says it in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setup('restoring', { restore: { done: 3, total: 12 } });
    await render();
    expect(label()).toBe('جارٍ جلب حالاتك 3/12');
  });

  it('is not shown where Drive is not available, and a plain backup pass is still "Syncing"-free', async () => {
    setup('restoring', { restore: { done: 3, total: 12 }, restoreWanted: true }, false);
    await render();
    expect(label()).toBe('All synced');
    await act(async () => root!.unmount());
    host!.remove();
    setup('backing_up', { progress: { done: 1, total: 4 } });
    await render();
    expect(label()).toBe('All synced');
  });
});
