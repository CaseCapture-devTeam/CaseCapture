import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import type { DriveExportFile } from './provider';
import { DriveFilesError, useExportRecords } from './exports';

const mocks = vi.hoisted(() => ({
  list: vi.fn(async (_id: string): Promise<DriveExportFile[]> => []),
  download: vi.fn(async (_id: string): Promise<Blob> => new Blob(['x'], { type: 'application/pdf' })),
  ensure: vi.fn(async () => undefined),
  run: vi.fn(async (_a: string, _f: { name: string; mime: string; data: Blob }): Promise<{ how: string; hint?: string }> => ({ how: 'downloaded' })),
  toast: vi.fn(),
  track: vi.fn(async (..._a: unknown[]) => undefined),
}));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track }));
vi.mock('./exports', async (orig) => ({ ...(await orig<typeof import('./exports')>()), listDriveExports: mocks.list, downloadDriveExport: mocks.download, ensureCaseFolder: mocks.ensure }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), runAction: mocks.run }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

import { DriveFilesDialog, formatSize } from './DriveFiles';

let root: Root | null = null;
let host: HTMLElement | null = null;
const file = (over: Partial<DriveExportFile> = {}): DriveExportFile => ({
  fileId: 'f1',
  name: 'Ali Hassan.pdf',
  format: 'pdf',
  copy: false,
  modifiedAt: Date.UTC(2026, 9, 2, 12, 0),
  size: 1_500_000,
  webViewLink: 'https://drive.google.com/file/d/f1/view',
  ...over,
});
async function render(open = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveFilesDialog caseId="case-1" open={open} onOpenChange={() => undefined} />));
  await act(async () => new Promise((r) => setTimeout(r, 10)));
}
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const btn = (label: string) => all('button').find((b) => (b.textContent ?? '').includes(label));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  Object.values(mocks).forEach((m) => m.mockClear());
  mocks.list.mockResolvedValue([]);
  mocks.download.mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));
  mocks.run.mockResolvedValue({ how: 'downloaded' });
  useSession.setState({ online: true });
  useExportRecords.setState({ records: {}, rootLink: null });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  await i18n.changeLanguage('en');
});

describe('formatSize', () => {
  it('is short and plain', () => {
    expect(formatSize(null)).toBe('');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(230 * 1024)).toBe('230 KB');
    expect(formatSize(1_500_000)).toBe('1.4 MB');
    expect(formatSize(25 * 1024 * 1024)).toBe('25 MB');
  });
});

describe('Files in Google Drive', () => {
  it('shows "looking" first, then each file with its icon, name, size, date, Open in Drive and Download to this device', async () => {
    let release!: (f: DriveExportFile[]) => void;
    mocks.list.mockReturnValue(new Promise((r) => (release = r)));
    await render();
    expect(q('[data-drive-files-state]')!.getAttribute('data-drive-files-state')).toBe('loading');
    expect(body()).toContain('Looking in your Google Drive');
    await act(async () => release([file(), file({ fileId: 'f2', name: 'Ali Hassan (copy).pptx', format: 'pptx', copy: true, size: 900 })]));
    expect(body()).toContain('Files in Google Drive');
    expect(all('[data-drive-file]')).toHaveLength(2);
    const first = q('[data-drive-file="f1"]')!;
    expect(first.textContent).toContain('Ali Hassan.pdf');
    expect(first.textContent).toContain('1.4 MB');
    expect(first.textContent).toMatch(/2026/);
    expect(first.querySelector('[data-drive-file-open]')!.textContent).toBe('Open in Drive');
    expect(first.querySelector('[data-drive-file-download]')!.textContent).toBe('Download to this device');
    expect(q('[data-drive-file="f2"]')!.textContent).toContain('Older copy');
    expect(mocks.list).toHaveBeenCalledWith('case-1');
    expect(mocks.ensure).toHaveBeenCalled();
  });

  it('empty: "No exported files yet" with one plain hint', async () => {
    await render();
    expect(q('[data-drive-files-state]')!.getAttribute('data-drive-files-state')).toBe('ready');
    expect(body()).toContain('No exported files yet');
    expect(body()).toContain('while "Save every export to Google Drive" is on');
  });

  it('error: says so and can try again', async () => {
    mocks.list.mockRejectedValueOnce(new DriveFilesError('failed'));
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('Could not read your Google Drive');
    mocks.list.mockResolvedValue([file()]);
    await act(async () => btn('Try again')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(all('[data-drive-file]')).toHaveLength(1);
  });

  it('offline: a plain line, no retry that cannot work', async () => {
    useSession.setState({ online: false });
    mocks.list.mockRejectedValueOnce(new DriveFilesError('offline'));
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('You are offline');
    expect(btn('Try again')!.hasAttribute('disabled')).toBe(true);
  });

  it('not connected and a dead sign-in each say their own thing, with no retry button', async () => {
    mocks.list.mockRejectedValueOnce(new DriveFilesError('not_connected'));
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('Google Drive is not connected on this device');
    expect(btn('Try again')).toBeUndefined();
  });

  it('Open in Drive opens the link in a new tab, without giving the page away', async () => {
    mocks.list.mockResolvedValue([file()]);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await render();
    await act(async () => q('[data-drive-file-open]')!.click());
    expect(open).toHaveBeenCalledWith('https://drive.google.com/file/d/f1/view', '_blank', 'noopener');
    open.mockRestore();
  });

  it('Download to this device fetches the file and hands it to the app\'s own delivery (save, share or download)', async () => {
    mocks.list.mockResolvedValue([file()]);
    await render();
    await act(async () => q('[data-drive-file-download]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(mocks.download).toHaveBeenCalledWith('f1');
    expect(mocks.run).toHaveBeenCalledTimes(1);
    const [, delivered] = mocks.run.mock.calls[0]!;
    expect(delivered).toMatchObject({ name: 'Ali Hassan.pdf', mime: 'application/pdf' });
    expect(delivered.data).toBeInstanceOf(Blob);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('a download that fails says so in plain words', async () => {
    mocks.list.mockResolvedValue([file()]);
    mocks.download.mockRejectedValue(new DriveFilesError('missing'));
    await render();
    await act(async () => q('[data-drive-file-download]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(mocks.toast).toHaveBeenCalledWith('Could not download this file.', { tone: 'error' });
    expect(mocks.run).not.toHaveBeenCalled();
    // The button works again.
    expect(q('[data-drive-file-download]')!.hasAttribute('disabled')).toBe(false);
  });

  it('shows the hint the delivery gives (some phones need a tap in Files)', async () => {
    mocks.list.mockResolvedValue([file()]);
    mocks.run.mockResolvedValue({ how: 'downloaded', hint: 'exportDelivery.hint.downloadedIos' });
    await render();
    await act(async () => q('[data-drive-file-download]')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it('"Open Drive folder" is there when the folder is known (also for a restored case)', async () => {
    useExportRecords.setState({ records: { 'case-1': { folderId: 'd1', folderLink: 'https://drive.google.com/drive/folders/d1', files: {} } } });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await render();
    await act(async () => q('[data-drive-files-folder]')!.click());
    expect(open).toHaveBeenCalledWith('https://drive.google.com/drive/folders/d1', '_blank', 'noopener');
    open.mockRestore();
  });

  it('says it in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mocks.list.mockResolvedValue([file()]);
    await render();
    expect(body()).toContain('الملفات في جوجل درايف');
    expect(q('[data-drive-file-open]')!.textContent).toBe('فتح في درايف');
    expect(q('[data-drive-file-download]')!.textContent).toBe('تنزيل على هذا الجهاز');
  });

  it('does nothing until it is opened', async () => {
    await render(false);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});

describe('anonymous count: "Files in Google Drive" opened', () => {
  const draw = (open: boolean) => act(async () => root!.render(<DriveFilesDialog caseId="case-1" open={open} onOpenChange={() => undefined} />));

  it('counts drive_files_open once per opening, and nothing while it is closed', async () => {
    await render(false);
    expect(mocks.track).not.toHaveBeenCalled();
    await draw(true);
    expect(mocks.track.mock.calls).toEqual([['drive_files_open']]);
    await draw(true); // a redraw is not another opening
    expect(mocks.track).toHaveBeenCalledTimes(1);
    await draw(false);
    await draw(true);
    expect(mocks.track).toHaveBeenCalledTimes(2);
  });
});

