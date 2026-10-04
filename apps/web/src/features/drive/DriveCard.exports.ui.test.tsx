import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { DriveCard } from './DriveCard';
import { KV } from './bookkeeping';
import { useExportRecords } from './exports';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

function setDrive(status: DriveStatus) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, email: 'dr@example.com' });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}
const text = () => host!.textContent ?? '';
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;
const toggle = () => host!.querySelector<HTMLButtonElement>('button[role="switch"]')!;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-card-exports-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  useExportRecords.setState({ records: {}, rootLink: null });
  vi.stubGlobal('open', vi.fn());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('DriveCard: saving exported files', () => {
  it('explains the two things Drive does, connected or not', async () => {
    for (const status of ['disconnected', 'idle'] as const) {
      setDrive(status);
      await render();
      expect(text()).toContain('it backs up your cases automatically, and it keeps the files you export for each patient in that patient');
      expect(text()).toContain('CaseCapture › specialty › patient');
      await act(async () => root!.unmount());
      host!.remove();
    }
  });

  it('connected: "Save every export to Google Drive automatically" is ON by default, and a switch-off is kept', async () => {
    setDrive('idle');
    await render();
    expect(text()).toContain('Save every export to Google Drive automatically');
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(useSettings.getState().driveSaveExports).toBe(false);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(((await db.kv.get('settings'))?.value as { driveSaveExports?: boolean; driveExportsDefaultApplied?: boolean })).toMatchObject({ driveSaveExports: false, driveExportsDefaultApplied: true });
    await act(async () => toggle().click());
    expect(useSettings.getState().driveSaveExports).toBe(true);
  });

  it('not connected: no switch (there is nothing to save to yet)', async () => {
    setDrive('disconnected');
    await render();
    expect(toggle()).toBeNull();
  });

  it('"Open my CaseCapture folder" appears once the folder is known, and opens it in a new tab', async () => {
    setDrive('idle');
    await render();
    expect(button('Open my CaseCapture folder')).toBeUndefined();
    await act(async () => root!.unmount());
    host!.remove();
    await db.kv.put({ key: KV.exportsRoot, value: { id: 'r1', link: 'https://drive.google.com/drive/folders/r1' } });
    await render();
    await act(async () => button('Open my CaseCapture folder')!.click());
    expect(window.open).toHaveBeenCalledWith('https://drive.google.com/drive/folders/r1', '_blank', 'noopener');
  });

  it('is translated in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setDrive('idle');
    await db.kv.put({ key: KV.exportsRoot, value: { id: 'r1', link: 'https://drive.google.com/drive/folders/r1' } });
    await render();
    expect(text()).toContain('احفظ كل ملف مصدَّر في جوجل درايف تلقائيًا');
    expect(text()).toContain('فتح مجلد CaseCapture الخاص بي');
    expect(text()).toContain('يقدّم جوجل درايف أمرين');
    expect(text()).toContain('CaseCapture › التخصص › المريض');
  });
});
