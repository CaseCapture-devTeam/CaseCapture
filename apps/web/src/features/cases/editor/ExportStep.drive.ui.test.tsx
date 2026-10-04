import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { setExportSource, stashExports, useExportRecords } from '@/features/drive/exports';
import { FakeDrive, makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { DRIVE_IDLE, useDrive, type DriveStatus } from '@/features/drive/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

const mocks = vi.hoisted(() => ({
  files: [] as GeneratedFile[],
  generateFiles: vi.fn(),
  authorise: vi.fn(async () => ({ ok: true as const, charge: null })),
  toast: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));

const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf' } as const;
const gen = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: MIME[format], data: pic(3000, MIME[format]) });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;

async function seed() {
  const c = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pptx', 'pdf'] } });
  await db.cases.put(c);
  await db.photos.bulkPut([makePhoto('c1', 0)]);
  useEditor.setState({ c, photos: await db.photos.toArray(), loading: false, missing: false });
}
function setDrive(status: DriveStatus | null) {
  const available = status !== null;
  useSession.setState({
    licence: { features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: available, templates: true } } as unknown as LicenceClaims,
    online: true,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: status ?? 'off' });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const text = () => host!.textContent ?? '';
const generateNow = async () => {
  await act(async () => generate().click());
  await settle(120);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-drive-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  setExportSource({ provider: drive, db, isOnline: () => true });
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [gen('pptx'), gen('pdf')], errors: [] }));
  mocks.authorise.mockClear();
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  useExportRecords.setState({ records: {}, rootLink: null });
  vi.stubGlobal('open', vi.fn());
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  setExportSource(null);
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [] });
  useDrive.setState({ ...DRIVE_IDLE });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Save to Google Drive in the export step', () => {
  it('with automatic saving switched off, one tap after Generate saves the files; the charge code is not touched again and no export is counted', async () => {
    await seed();
    setDrive('idle');
    useSettings.setState({ driveSaveExports: false });
    await render();
    await generateNow();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Your files are ready');
    const chargeCallsAfterGenerate = mocks.authorise.mock.calls.length;
    expect(button('Save to Google Drive')).toBeDefined();
    expect(drive.count('saveExport')).toBe(0); // switched off: nothing is saved by itself

    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(text()).toContain('Saved to Google Drive');
    expect(drive.exportFolders.get('c1')!.name).toBe('Ali');
    expect(drive.exportFolders.get('c1')!.files.map((f) => f.name).sort()).toEqual(['Ali.pdf', 'Ali.pptx']); // "<Patient name>.<ext>"
    expect(text()).toContain('Saved in Google Drive: CaseCapture › Endodontics › Ali');
    expect(mocks.authorise.mock.calls.length).toBe(chargeCallsAfterGenerate);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1); // saving never builds anything again
    // The usage event for the save carries the feature word and the specialty.
    const saves = (await db.outbox.where('type').equals('feature_used').toArray()).filter((r) => (r.data as { feature: string }).feature === 'drive_export_save');
    expect(saves).toHaveLength(1);
    expect(saves[0]!.data).toEqual({ feature: 'drive_export_save', specialty: 'endo' });
    // The dentist took the file out of the app: the checklist's last step.
    expect(useEditor.getState().c?.sharedAt).toBeTruthy();
  });

  it('automatic saving is ON by default: saving starts right after Generate, and the download buttons are there at once', async () => {
    await seed();
    setDrive('idle');
    expect(useSettings.getState().driveSaveExports).toBe(true);
    await render();
    await generateNow();
    expect(drive.exportFolders.get('c1')!.files).toHaveLength(2);
    expect(text()).toContain('Saved to Google Drive');
    expect(host!.querySelectorAll('button[data-primary-action="download"]').length).toBe(2);
    expect(drive.count('saveExport')).toBe(2);
    // Generating again re-saves over the same files (a new version), it does not pile up copies.
    await generateNow();
    expect(drive.exportFolders.get('c1')!.files).toHaveLength(2);
    expect(drive.exportFolders.get('c1')!.files.every((f) => f.revisions === 2)).toBe(true);
  });

  it('automatic saving does nothing when Drive is not connected (and the files are still offered for download)', async () => {
    await seed();
    setDrive('disconnected');
    setExportSource(null);
    useSettings.setState({ driveSaveExports: true });
    await render();
    await generateNow();
    expect(text()).toContain('Your files are ready');
    expect(button('Connect Google Drive to save')).toBeDefined();
    expect(drive.count('saveExport')).toBe(0);
    expect(host!.querySelectorAll('button[data-primary-action="download"]').length).toBe(2);
  });

  it('when Drive is not available for this dentist the card has no Drive controls at all', async () => {
    await seed();
    setDrive(null);
    await render();
    await generateNow();
    expect(text()).toContain('Your files are ready');
    expect(host!.querySelector('[data-drive-save]')).toBeNull();
    expect(text()).not.toMatch(/Google Drive/);
  });

  it('files kept while the dentist connected Drive come back, ready to save', async () => {
    await seed();
    setDrive('idle');
    await stashExports('c1', [gen('pptx'), gen('pdf')]);
    await render();
    await settle();
    expect(text()).toContain('Your files are ready');
    expect(text()).toContain('Your files are still here, ready to save to Google Drive');
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(text()).toContain('Saved to Google Drive');
    expect(mocks.authorise).not.toHaveBeenCalled();
  });

  it('a case with a Drive folder from before shows "Open Drive folder" even before generating', async () => {
    await seed();
    setDrive('idle');
    await db.kv.put({ key: 'drive.export.c1', value: { folderId: 'f1', folderLink: 'https://drive.example/folders/f1', files: {} } });
    await render();
    await settle();
    await act(async () => button('Open Drive folder')!.click());
    expect(window.open).toHaveBeenCalledWith('https://drive.example/folders/f1', '_blank', 'noopener');
  });

  it('a case restored from Drive (no folder remembered here) gets "Open Drive folder" once Drive has looked it up, next to "Files in Drive"', async () => {
    await seed();
    setDrive('idle');
    const drive = new FakeDrive();
    drive.exportFolders.set('c1', { id: 'xdir-5', caseId: 'c1', name: 'Ali', files: [] });
    setExportSource({ provider: drive, db, isOnline: () => true });
    await render();
    await settle();
    await settle();
    expect(button('Files in Drive')).toBeDefined();
    await act(async () => button('Open Drive folder')!.click());
    expect(window.open).toHaveBeenCalledWith('https://drive.google.com/drive/folders/xdir-5', '_blank', 'noopener');
    expect((await db.cases.get('c1'))!.driveFolderId).toBe('xdir-5');
  });

  it('"Files in Drive" opens the list of the case files in Google Drive', async () => {
    await seed();
    setDrive('idle');
    const drive = new FakeDrive();
    setExportSource({ provider: drive, db, isOnline: () => true });
    await render();
    await settle();
    await act(async () => button('Files in Drive')!.click());
    await settle();
    expect(document.body.textContent).toContain('No exported files yet');
    expect(drive.count('listExports:c1')).toBe(1);
  });

  it('has no "Files in Drive" while Drive is not connected on this device', async () => {
    await seed();
    setDrive('disconnected');
    await render();
    await settle();
    expect(button('Files in Drive')).toBeUndefined();
  });
});
