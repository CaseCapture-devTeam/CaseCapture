import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import SettingsPage from './SettingsPage';

const h = vi.hoisted(() => ({ exportBackup: vi.fn(), toast: vi.fn(), download: vi.fn() }));
vi.mock('@/features/auth/AccountTab', () => ({ AccountTab: () => <p>account</p> }));
vi.mock('@/features/support/SupportCard', () => ({ SupportCard: () => <p>support</p> }));
vi.mock('@/features/drive/DriveCard', () => ({ DriveCard: () => <p>drive</p> }));
vi.mock('@/storage/backup', async (orig) => ({ ...(await orig<typeof import('@/storage/backup')>()), exportBackup: h.exportBackup }));
vi.mock('@/features/appconfig/store', async (orig) => ({ ...(await orig<typeof import('@/features/appconfig/store')>()), useGlobalFeatures: () => ({ ocr: true, webExport: true, templates: true, backup: true, driveBackup: true, teams: true }) as never }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: h.toast }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), downloadBlob: h.download }));

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  h.exportBackup.mockReset();
  h.toast.mockReset();
  h.download.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function backUp() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/settings/data']}>
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const button = [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('settings.backup'));
  await act(async () => void button!.click());
  await act(async () => new Promise((r) => setTimeout(r, 20)));
}

describe('the .ccbackup export when pictures cannot be opened', () => {
  it('says why in plain words (English and Arabic), downloads nothing, and does not show the raw error', async () => {
    h.exportBackup.mockRejectedValue(new PicturesUnreadableError(['p1']));
    await backUp();
    expect(h.toast).toHaveBeenCalledWith('Pictures cannot be opened on this device right now, so the backup file was not made. Close CaseCapture and open it again, then try again.', { tone: 'error' });
    expect(h.download).not.toHaveBeenCalled();

    await i18n.changeLanguage('ar');
    h.toast.mockReset();
    act(() => root?.unmount());
    host?.remove();
    await backUp();
    expect(h.toast).toHaveBeenCalledWith(i18n.t('photoHealth.backupBlocked'), { tone: 'error' });
    expect(i18n.t('photoHealth.backupBlocked')).toMatch(/[؀-ۿ]/);
  });
});
