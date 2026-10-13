import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { setExportSource, useExportRecords } from '@/features/drive/exports';
import { FakeDrive, makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { DRIVE_IDLE, useDrive, type DriveStatus } from '@/features/drive/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { quiet } from '@/test/quiet';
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
// The closing QR code of the slide preview is not what this file is about (and loading the code library would only slow the screen it watches).
vi.mock('@/features/export/useClosingQr', () => ({ useClosingQr: () => null }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));

const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf', html: 'text/html' } as const;
const gen = (format: OutputFormat): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: MIME[format], data: pic(3000, MIME[format]) });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;

async function seed() {
  const c = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pptx', 'pdf', 'html'] } });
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
  // the old fixed 120 ms is the least it waits; while the page or the fake Drive is still changing, it waits on (a busy machine is slower)
  await act(async () => void (await quiet(() => `${drive.calls.length}|${text().length}`, { min: 120 })));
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


const ALL: OutputFormat[] = ['pptx', 'pdf', 'html'];
const NAME: Record<OutputFormat, string> = { pptx: 'PowerPoint', pdf: 'PDF', html: 'Interactive web page' };
/** What the export step makes this time. */
const makes = (formats: OutputFormat[]) => mocks.generateFiles.mockImplementation(async () => ({ files: formats.map(gen), errors: [] }));
/** The kinds the fake Drive received, in order. */
const uploaded = () => drive.calls.filter((c) => c.startsWith('saveExport:')).map((c) => c.split('/')[1]);
const inDrive = () => (drive.exportFolders.get('c1')?.files ?? []).map((f) => f.format).sort();
const note = () => host!.querySelector('[data-drive-left-out]');
const phrase = (kinds: OutputFormat[]) => kinds.map((f) => NAME[f]).join(', ').replace(/, ([^,]*)$/, ' and $1');

describe('Automatic save to Google Drive: only the kinds ticked in Settings', () => {
  const picks: OutputFormat[][] = [['pptx'], ['pdf'], ['html'], ['pptx', 'pdf'], ['pptx', 'html'], ['pdf', 'html'], ALL];
  for (const picked of picks) {
    it(`ticked ${picked.join('+')}: only those of the three files made are uploaded; all three are still offered`, async () => {
      await seed();
      setDrive('idle');
      makes(ALL);
      useSettings.setState({ driveExportFormats: picked });
      await render();
      await generateNow();
      expect([...uploaded()].sort()).toEqual([...picked].sort());
      expect(inDrive()).toEqual([...picked].sort());
      // Every file is made and can be downloaded or shared, ticked or not.
      expect(host!.querySelectorAll('li[data-file]').length).toBe(3);
      const left = ALL.filter((f) => !picked.includes(f));
      if (left.length === 0) {
        expect(text()).toContain('Saved to Google Drive');
        expect(text()).not.toContain('Saved to Google Drive:');
        expect(note()).toBeNull();
      } else {
        expect(text()).toContain(`Saved to Google Drive: ${phrase(picked)}`);
        expect(note()!.textContent).toContain(`Not saved to Google Drive, as you chose: ${phrase(left)}.`);
      }
    });
  }

  it('the wording names the kinds that were saved and links the quiet line to Settings > Data', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(uploaded()).toEqual(['pdf']);
    expect(text()).toContain('Saved to Google Drive: PDF');
    expect(note()!.textContent).toBe('Not saved to Google Drive, as you chose: PowerPoint.Change this');
    const link = note()!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/settings/data');
    expect(link.className).toContain('min-h-11');
    // The per-file lines tell the truth too: the PDF is saved, the PowerPoint file has no Drive line.
    expect(host!.querySelector('li[data-file="pdf"] [data-drive-file-status="saved"]')).not.toBeNull();
    expect(host!.querySelector('li[data-file="pptx"] [data-drive-file-status]')).toBeNull();
    // Download is untouched for both.
    expect(host!.querySelectorAll('button[data-primary-action="download"]').length).toBe(2);
  });

  it('no file made is of a ticked kind: nothing is uploaded and the screen shows no saving or saved state, only the quiet line', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    useSettings.setState({ driveExportFormats: ['html'] });
    await render();
    await generateNow();
    expect(text()).toContain('Your files are ready');
    expect(drive.count('saveExport')).toBe(0);
    expect(drive.exportFolders.size).toBe(0);
    expect(text()).not.toMatch(/Saved to Google Drive/);
    expect(text()).not.toMatch(/Uploading|Waiting to upload/);
    expect(host!.querySelector('[data-drive-file-status]')).toBeNull();
    expect(host!.querySelector('[role="progressbar"]')).toBeNull();
    expect(note()!.textContent).toContain('Not saved to Google Drive, as you chose: PowerPoint and PDF.');
    // The by-hand button is still offered, and nothing counts as shared by an upload that never happened.
    expect(button('Save to Google Drive')).toBeDefined();
    expect(useEditor.getState().c?.sharedAt).toBeFalsy();
    expect(host!.querySelectorAll('button[data-primary-action="download"]').length).toBe(2);
  });

  it('a file of an unticked kind that is already in Drive from an earlier export is left exactly as it was', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    // An earlier export saved both (the default choice).
    await render();
    await generateNow();
    expect(inDrive()).toEqual(['pdf', 'pptx']);
    const folder = drive.exportFolders.get('c1')!;
    const pptxBefore = { ...folder.files.find((f) => f.format === 'pptx')! };
    const callsBefore = drive.calls.length;
    // Now PowerPoint is unticked and the case is exported again.
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await generateNow();
    const newCalls = drive.calls.slice(callsBefore);
    expect(newCalls.filter((c) => c.startsWith('saveExport:'))).toEqual(['saveExport:c1/pdf']);
    expect(newCalls.some((c) => /delete|trash|rename|markDeleted/i.test(c))).toBe(false);
    const pptx = folder.files.find((f) => f.format === 'pptx')!;
    expect(pptx).toMatchObject({ id: pptxBefore.id, name: pptxBefore.name, revisions: pptxBefore.revisions, modifiedAt: pptxBefore.modifiedAt });
    expect(folder.files).toHaveLength(2);
    expect(folder.files.find((f) => f.format === 'pdf')!.revisions).toBe(2);
    // The old PowerPoint is still known on this device.
    expect(useExportRecords.getState().records['c1']?.files.pptx).toBeDefined();
  });

  it('with the switch off nothing is uploaded and no "not saved" line appears, whatever is ticked', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    useSettings.setState({ driveSaveExports: false, driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(drive.count('saveExport')).toBe(0);
    expect(note()).toBeNull();
  });

  it('with Drive offline there is no automatic save and so no "not saved" line', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    setExportSource({ provider: drive, db, isOnline: () => false });
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(drive.count('saveExport')).toBe(0);
    expect(note()).toBeNull();
  });

  it('the by-hand "Save to Google Drive" button still sends every file, and then the quiet line goes away', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf', 'html']);
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(uploaded()).toEqual(['pdf']);
    await act(async () => button('Save to Google Drive')!.click());
    await settle();
    expect(inDrive()).toEqual(['html', 'pdf', 'pptx']);
    expect(note()).toBeNull();
    expect(text()).toContain('Saved to Google Drive');
    expect(text()).not.toContain('Saved to Google Drive:');
  });

  it('the small Drive button on one file of an unticked kind saves just that file, and its kind leaves the quiet line', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf', 'html']);
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(note()!.textContent).toContain('PowerPoint and Interactive web page');
    const saveOne = host!.querySelector<HTMLButtonElement>('li[data-file="pptx"] button[aria-label="Save Ali_CaseCapture.pptx to Google Drive"]')!;
    await act(async () => saveOne.click());
    await settle();
    expect(inDrive()).toEqual(['pdf', 'pptx']);
    expect(note()!.textContent).toContain('Not saved to Google Drive, as you chose: Interactive web page.');
  });

  it('generating again starts clean: the line follows the new files, and a changed choice applies', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf']);
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(note()!.textContent).toContain('PowerPoint');
    useSettings.setState({ driveExportFormats: ['pptx', 'pdf', 'html'] });
    await generateNow();
    expect(note()).toBeNull();
    expect(inDrive()).toEqual(['pdf', 'pptx']);
  });

  it('a settings object from before the choice existed uploads everything, as it always did', async () => {
    await seed();
    setDrive('idle');
    makes(['pptx', 'pdf', 'html']);
    useSettings.setState({ driveExportFormats: undefined as never });
    await render();
    await generateNow();
    expect(inDrive()).toEqual(['html', 'pdf', 'pptx']);
    expect(note()).toBeNull();
  });

  it('is worded in Arabic', async () => {
    await seed();
    setDrive('idle');
    await i18n.changeLanguage('ar');
    makes(['pptx', 'pdf']);
    useSettings.setState({ driveExportFormats: ['pdf'] });
    await render();
    await generateNow();
    expect(text()).toContain('تم الحفظ في جوجل درايف: PDF');
    expect(note()!.textContent).toContain('لم تُحفظ في جوجل درايف بحسب اختيارك: باوربوينت.');
    expect(note()!.textContent).toContain('تغيير هذا الاختيار');
  });
});
