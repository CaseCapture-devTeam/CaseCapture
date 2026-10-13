import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import type { OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { quiet } from '@/test/quiet';
import { DriveFileButton, DriveFileStatus, DriveSaveSection, useDriveExport } from './ExportToDrive';
import { setExportSource, takeStashedExports, useExportRecords } from './exports';
import { FakeDrive, makeCase, pic } from './fakeDrive';
import { QuotaExceeded } from './provider';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(async () => true), toast: vi.fn(), connect: vi.fn(async () => undefined), authorise: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: mocks.confirm, toast: mocks.toast }));
// Saving must never reach the charging code: if it did, these would be called.
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));

const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf', html: 'text/html' } as const;
const file = (format: OutputFormat, size = 2_000_000): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: MIME[format], data: pic(size, MIME[format]) });
const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
const theCase = () => makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali Hassan', fileNo: '12' } });

function Harness({ files }: { files: GeneratedFile[] }) {
  const d = useDriveExport();
  const c = theCase();
  return (
    <div>
      <ul>
        {files.map((f) => (
          <li key={f.format} data-file={f.format}>
            <span>{f.name}</span>
            <DriveFileStatus c={c} file={f} drive={d} />
            <DriveFileButton c={c} file={f} drive={d} onSaved={() => undefined} />
          </li>
        ))}
      </ul>
      <DriveSaveSection c={c} files={files} drive={d} onSaved={() => undefined} />
    </div>
  );
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;
let openSpy: ReturnType<typeof vi.fn>;

function setUp(status: DriveStatus, over: { available?: boolean; ready?: boolean; online?: boolean } = {}) {
  online = over.online ?? true;
  useSession.setState({ licence: licence(over.available ?? true), online });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: over.ready ?? true, status, connect: mocks.connect });
}
async function render(files: GeneratedFile[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness files={files} />));
}
const text = () => host!.textContent ?? '';
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label) || b.getAttribute('aria-label')?.includes(label)) as HTMLButtonElement | undefined;
// at least `ms`, and on while the fake Drive or the page is still changing (a busy machine is slower)
const settle = (ms = 20) => act(async () => void (await quiet(() => `${drive?.calls.length}|${host?.textContent?.length}`, { min: ms, calm: 20 })));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-export-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  setExportSource({ provider: drive, db, isOnline: () => online });
  useExportRecords.setState({ records: {}, rootLink: null });
  mocks.confirm.mockClear();
  mocks.confirm.mockResolvedValue(true);
  mocks.connect.mockClear();
  mocks.authorise.mockClear();
  openSpy = vi.fn();
  vi.stubGlobal('open', openSpy);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  setExportSource(null);
  vi.unstubAllGlobals();
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('when Drive is not there for this dentist', () => {
  it('not available (plan, switch or client id): nothing at all, not even the per-file icon', async () => {
    setUp('idle', { available: false });
    await render([file('pdf')]);
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
    expect(button('Google Drive')).toBeUndefined();
  });

  it('still checking, or switched off: nothing', async () => {
    setUp('idle', { ready: false });
    await render([file('pdf')]);
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setUp('off');
    await render([file('pdf')]);
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
  });
});

describe('not connected yet', () => {
  it('says "Connect Google Drive to save"; asks first, keeps the files, and then starts the connection', async () => {
    setUp('disconnected');
    await render([file('pptx'), file('pdf')]);
    expect(button('Connect Google Drive to save')).toBeDefined();
    expect(button('Save to Google Drive')).toBeUndefined();
    expect(host!.querySelector('[data-file="pdf"] button')).toBeNull(); // no per-file icon until connected
    await act(async () => button('Connect Google Drive to save')!.click());
    await settle();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    const dialog = (mocks.confirm.mock.calls as unknown[][])[0]![0] as { title: string; body: string };
    expect(dialog.body).toContain('Your files are kept on this device');
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect((await takeStashedExports('c1'))?.map((f) => f.format)).toEqual(['pptx', 'pdf']);
  });

  it('if the dentist says no, nothing is started and nothing is kept', async () => {
    setUp('disconnected');
    mocks.confirm.mockResolvedValue(false);
    await render([file('pdf')]);
    await act(async () => button('Connect Google Drive to save')!.click());
    await settle();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(await takeStashedExports('c1')).toBeNull();
  });

  it('a sign-in that stopped working says "Reconnect Google Drive to save"', async () => {
    setUp('error_auth');
    await render([file('pdf')]);
    expect(button('Reconnect Google Drive to save')).toBeDefined();
  });
});

describe('connected', () => {
  it('shows a Save button and a Drive icon on each file, and a note about the web page', async () => {
    setUp('idle');
    await render([file('pptx'), file('html')]);
    expect(button('Save to Google Drive')).toBeDefined();
    expect(host!.querySelector('[data-file="pptx"] button[aria-label="Save Ali_CaseCapture.pptx to Google Drive"]')).not.toBeNull();
    expect(text()).toContain('does not run it as a live page');
    expect(button('More ways to save')).toBeUndefined(); // nothing in Drive yet: no "keep both"
  });

  it('shows progress ("Uploading 2 of 2… 64%") with a Cancel button while saving, then "Saved to Google Drive" and Open folder', async () => {
    setUp('idle');
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const real = drive.saveExport.bind(drive);
    vi.spyOn(drive, 'saveExport').mockImplementation(async (req) => {
      if (req.format === 'pdf') {
        req.onProgress?.(64, 100);
        await hold;
      }
      return real(req);
    });
    await render([file('pptx'), file('pdf')]);
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(text()).toContain('Uploading 2 of 2… 64%');
    expect(host!.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('82'); // one file done + 64% of the second
    expect(button('Cancel')).toBeDefined();
    expect(host!.querySelector('[data-file="pptx"] [data-drive-file-status]')!.textContent).toMatch(/Saved/);
    expect(host!.querySelector('[data-file="pdf"] [data-drive-file-status]')!.textContent).toContain('Uploading 2 of 2… 64%');
    expect(button('Save to Google Drive')).toBeUndefined();

    await act(async () => release());
    await settle();
    expect(text()).toContain('Saved to Google Drive');
    expect(host!.querySelector('[role="progressbar"]')).toBeNull();
    expect(host!.querySelector('[data-file="pdf"] [data-drive-file-status]')!.textContent).toMatch(/Saved just now/);
    await act(async () => button('Open folder')!.click());
    expect(openSpy).toHaveBeenCalledWith('https://drive.example/folders/xdir-1', '_blank', 'noopener');
    expect(drive.exportFolders.get('c1')!.files).toHaveLength(2);
  });

  it('Cancel stops the save and says the files are still here', async () => {
    setUp('idle');
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const real = drive.saveExport.bind(drive);
    vi.spyOn(drive, 'saveExport').mockImplementation(async (req) => {
      await hold;
      return real(req);
    });
    await render([file('pdf')]);
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    await act(async () => button('Cancel')!.click());
    await act(async () => release());
    await settle();
    expect(text()).toContain('Saving was cancelled');
    expect(button('Save to Google Drive')).toBeDefined();
    expect(drive.exportFolders.get('c1')?.files ?? []).toHaveLength(0);
  });

  it('Drive full: a clear reason and Try again, which then works', async () => {
    setUp('idle');
    drive.fail('saveExport', () => new QuotaExceeded('full'), 1);
    await render([file('pdf')]);
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Your Google Drive is full');
    expect(host!.querySelector('[data-file="pdf"] [data-drive-file-status]')!.textContent).toContain('Your Google Drive is full');
    await act(async () => button('Try again')!.click());
    await settle();
    expect(text()).toContain('Saved to Google Drive');
    expect(host!.querySelector('[role="alert"]')).toBeNull();
  });

  it('a Drive icon saves just that file', async () => {
    setUp('idle');
    await render([file('pptx'), file('pdf')]);
    await act(async () => (host!.querySelector('[data-file="pdf"] button[aria-label^="Save"]') as HTMLButtonElement).click());
    await settle();
    expect(drive.exportFolders.get('c1')!.files.map((f) => f.format)).toEqual(['pdf']);
    expect(text()).not.toContain('Saved to Google Drive'); // not everything is saved yet
    expect(host!.querySelector('[data-file="pdf"] [data-drive-file-status]')!.textContent).toMatch(/Saved/);
  });

  it('offline: the buttons are disabled, with a hint', async () => {
    setUp('paused_offline', { online: false });
    await render([file('pdf')]);
    expect(button('Save to Google Drive')!.disabled).toBe(true);
    expect(host!.querySelector('[data-file="pdf"] button[aria-label^="Save"]')!.hasAttribute('disabled')).toBe(true);
    expect(text()).toContain('You are offline. You can save to Google Drive when the internet is back.');
  });

  it('a file already in Drive says so, and the "More ways to save" menu (keep both) appears', async () => {
    setUp('idle');
    useExportRecords.setState({ records: { c1: { folderId: 'f', folderLink: 'https://drive.example/folders/f', files: { pdf: { fileId: 'x', name: 'Ali_CaseCapture.pdf', savedAt: Date.now() - 5 * 60_000, link: null } } } } });
    await render([file('pdf'), file('pptx')]);
    expect(host!.querySelector('[data-file="pdf"] [data-drive-file-status]')!.textContent).toMatch(/In Google Drive since 5 min ago. Saving replaces it./);
    expect(host!.querySelector('[data-file="pptx"] [data-drive-file-status]')).toBeNull();
    expect(button('More ways to save')).toBeDefined();
    // The main button replaces by default.
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(drive.exportFolders.get('c1')!.files.map((f) => f.format).sort()).toEqual(['pdf', 'pptx']);
  });

  it('saving never touches the charging code, and never calls the network itself', async () => {
    setUp('idle');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await render([file('pptx'), file('pdf'), file('html')]);
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(text()).toContain('Saved to Google Drive');
    expect(mocks.authorise).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    // Saving again (a re-save) is not an export either.
    expect(await db.outbox.where('type').equals('case_exported').count()).toBe(0);
    expect(await db.outbox.where('type').equals('case_counted').count()).toBe(0);
  });

  it('queues exactly one usage event per save, with the feature word and the specialty only', async () => {
    setUp('idle');
    await render([file('pptx'), file('pdf')]);
    await act(async () => button('Save to Google Drive')!.click());
    await settle(60);
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toEqual({ feature: 'drive_export_save', specialty: 'endo' });
  });
});

describe('Arabic', () => {
  it('is translated, and the layout flips', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    try {
      setUp('idle');
      await render([file('html')]);
      expect(button('حفظ في جوجل درايف')).toBeDefined();
      expect(text()).toContain('لا يشغّلها كصفحة حيّة');
      await act(async () => button('حفظ في جوجل درايف')!.click());
      await settle();
      expect(text()).toContain('تم الحفظ في جوجل درايف');
      expect(button('فتح المجلد')).toBeDefined();
    } finally {
      document.documentElement.dir = 'ltr';
    }
  });

  it('not connected and offline texts exist in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setUp('disconnected');
    await render([file('pdf')]);
    expect(button('اربط جوجل درايف للحفظ')).toBeDefined();
    await act(async () => root!.unmount());
    host!.remove();
    setUp('paused_offline', { online: false });
    await render([file('pdf')]);
    expect(text()).toContain('أنت غير متصل بالإنترنت');
  });
});
