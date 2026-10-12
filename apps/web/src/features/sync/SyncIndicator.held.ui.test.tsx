import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from '@/features/drive/store';
import { SyncIndicator } from './SyncIndicator';

/** A newer copy of a case waits in Google Drive (the case is open here): the cloud is not a plain "all synced" until it has come in. */
let root: Root | null = null;
let host: HTMLElement | null = null;

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
function setup(status: DriveStatus, over: Partial<DriveState> = {}) {
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, lastLookAt: Date.now(), ...over });
}
async function render(props: { quiet?: boolean } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<SyncIndicator {...props} />));
}
async function openDetails() {
  const trigger = host!.querySelector('button')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ctrlKey: false }));
  });
  return document.body.querySelector('[role="status"]')?.textContent ?? '';
}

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

describe('SyncIndicator while a newer copy waits for the open case', () => {
  it('says "Update waiting" in the pill instead of "All synced", with the whole line and the held line in the details', async () => {
    setup('idle', { lastBackupAt: Date.now(), restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render();
    expect(host!.textContent).toContain('Update waiting');
    expect(host!.textContent).not.toContain('All synced');
    const details = await openDetails();
    expect(details).toContain('Waiting for a good moment to update the open case');
    expect(details).toContain('1 case has a newer copy in Google Drive. It comes in by itself when it is safe, or when you close it.');
  });

  it('is a plain "All synced" once nothing is held', async () => {
    setup('idle', { lastBackupAt: Date.now(), restoreHeld: 0 });
    await render();
    expect(host!.textContent).toContain('All synced');
    expect(host!.textContent).not.toContain('Update waiting');
  });

  it('the quiet phone form also stops being a plain cloud: it shows the words', async () => {
    setup('idle', { restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render({ quiet: true });
    expect(host!.querySelector('[data-sync-state]')!.getAttribute('data-sync-state')).toBe('waiting');
    expect(host!.querySelector('[data-testid="sync-status"]')!.textContent).toBe('Update waiting');
  });

  it('Arabic', async () => {
    await i18n.changeLanguage('ar');
    setup('idle', { restoreHeld: 2, restoreHeldIds: ['c1', 'c2'] });
    await render();
    expect(host!.textContent).toContain('تحديث بانتظارك');
    expect(await openDetails()).toContain(i18n.t('drive.restore.held', { count: 2 }));
  });

  it('a held copy with Drive not connected shows nothing special', async () => {
    setup('disconnected', { restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render();
    expect(host!.textContent).not.toContain('Update waiting');
  });
});
