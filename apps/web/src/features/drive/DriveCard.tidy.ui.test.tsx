import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { DriveCard } from './DriveCard';
import { DRIVE_IDLE, useDrive, type DriveState } from './store';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

function setDrive(patch: Partial<DriveState>) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'backing_up', email: 'dr@example.com', ...patch });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}
const text = () => host!.textContent ?? '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-card-tidy-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('DriveCard: tidying an older Drive folder', () => {
  it('says "Tidying your Drive folder… 12 of 40" with a progress bar that follows it', async () => {
    setDrive({ tidy: { done: 12, total: 40 }, progress: { done: 1, total: 3 } });
    await render();
    expect(text()).toContain('Tidying your Drive folder… 12 of 40');
    expect(text()).not.toContain('Backing up 1 of 3');
    const bar = host!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Tidying your Drive folder');
    expect(bar.getAttribute('aria-valuenow')).toBe('12');
    expect(bar.getAttribute('aria-valuemax')).toBe('40');
    expect(host!.querySelector('[role="alert"]')).toBeNull(); // never an error for the tidy-up
  });

  it('is gone as soon as the tidy-up is (the ordinary backup line comes back)', async () => {
    setDrive({ tidy: null, progress: { done: 1, total: 3 } });
    await render();
    expect(text()).toContain('Backing up 1 of 3');
    expect(text()).not.toContain('Tidying');
  });

  it('is translated in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setDrive({ tidy: { done: 5, total: 9 } });
    await render();
    expect(text()).toContain('جارٍ ترتيب مجلدك في درايف… 5 من 9');
  });
});
