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

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track }));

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
  track.mockClear();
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

describe('DriveCard: which files are saved automatically', () => {
  const group = () => host!.querySelector<HTMLFieldSetElement>('fieldset[data-drive-export-kinds]');
  const boxes = () => [...host!.querySelectorAll<HTMLInputElement>('fieldset[data-drive-export-kinds] input[type="checkbox"]')];
  const box = (v: string) => boxes().find((b) => b.value === v)!;
  const wait = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

  it('sits right under the switch, as a labelled group of three ticked boxes named like the export screen', async () => {
    setDrive('idle');
    await render();
    const g = group()!;
    expect(g).not.toBeNull();
    expect(g.querySelector('legend')!.textContent).toBe('Which files to save');
    expect(boxes().map((b) => b.value)).toEqual(['pptx', 'pdf', 'html']);
    expect(boxes().every((b) => b.checked)).toBe(true);
    expect([...g.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['PowerPoint', 'PDF', 'Interactive web page']);
    // Directly after the switch's row, before the explaining hint.
    const switchRow = toggle().closest('label')!;
    expect(switchRow.nextElementSibling).toBe(g);
    // The group is described by its hint (what is not affected).
    const hint = host!.querySelector('#' + g.getAttribute('aria-describedby'))!;
    expect(hint.textContent).toContain('Your cases and photos are backed up as usual');
  });

  it('each box is a real checkbox with its own 44 px row, reachable from the keyboard', async () => {
    setDrive('idle');
    await render();
    for (const b of boxes()) {
      expect(b.tabIndex).toBeGreaterThanOrEqual(0);
      expect(b.disabled).toBe(false);
      expect(b.closest('label')!.className).toContain('min-h-11');
    }
    // A real checkbox toggles with Space/click and is labelled by its row.
    box('pdf').focus();
    expect(document.activeElement).toBe(box('pdf'));
  });

  it('is shown only while the switch is on, and only where the switch is shown', async () => {
    setDrive('idle');
    await render();
    await act(async () => toggle().click());
    expect(group()).toBeNull();
    await act(async () => toggle().click());
    expect(group()).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setDrive('disconnected');
    await render();
    expect(toggle()).toBeNull();
    expect(group()).toBeNull();
  });

  it('unticking one kind keeps the switch on, is saved on the device and does not touch the other kinds', async () => {
    setDrive('idle');
    await render();
    await act(async () => box('pdf').click());
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'html']);
    expect(useSettings.getState().driveSaveExports).toBe(true);
    expect(boxes().map((b) => b.checked)).toEqual([true, false, true]);
    await wait();
    expect(((await db.kv.get('settings'))?.value as { driveExportFormats?: string[] }).driveExportFormats).toEqual(['pptx', 'html']);
    await act(async () => box('pdf').click());
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'pdf', 'html']);
  });

  it('unticking the last kind turns the switch off, hides the group and ticks all three again for next time', async () => {
    setDrive('idle');
    useSettings.setState({ driveExportFormats: ['html'] });
    await render();
    expect(boxes().map((b) => b.checked)).toEqual([false, false, true]);
    await act(async () => box('html').click());
    expect(useSettings.getState().driveSaveExports).toBe(false);
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'pdf', 'html']);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(group()).toBeNull();
    await wait();
    expect(((await db.kv.get('settings'))?.value as { driveSaveExports?: boolean; driveExportFormats?: string[] })).toMatchObject({ driveSaveExports: false, driveExportFormats: ['pptx', 'pdf', 'html'] });
    // Switching it on again never gives "on, but nothing".
    await act(async () => toggle().click());
    expect(useSettings.getState().driveSaveExports).toBe(true);
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true]);
  });

  it('a settings object with no choice stored (older app) shows all three ticked', async () => {
    setDrive('idle');
    useSettings.setState({ driveExportFormats: undefined as never });
    await render();
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true]);
  });

  it('is translated in Arabic and uses only logical (start/end) spacing', async () => {
    await i18n.changeLanguage('ar');
    setDrive('idle');
    await render();
    const g = group()!;
    expect(g.querySelector('legend')!.textContent).toBe('الملفات التي تُحفظ');
    expect([...g.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['باوربوينت', 'PDF', 'صفحة ويب تفاعلية']);
    expect(text()).toContain('إلغاء تحديد الأنواع الثلاثة يوقف الحفظ التلقائي');
    // Logical spacing only: no left/right classes in the group.
    expect(g.outerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right|text-left|text-right)-/);
  });
});

describe('DriveCard: anonymous count of a changed file type', () => {
  it('counts drive_export_formats once for each tick that changes, and not for the switch or a plain render', async () => {
    setDrive('idle');
    await render();
    expect(track).not.toHaveBeenCalled();
    const pdf = host!.querySelector<HTMLInputElement>('fieldset[data-drive-export-kinds] input[value="pdf"]')!;
    await act(async () => pdf.click());
    expect(track.mock.calls).toEqual([['drive_export_formats']]);
    await act(async () => pdf.click());
    expect(track).toHaveBeenCalledTimes(2);
    await act(async () => host!.querySelector<HTMLButtonElement>('button[role="switch"]')!.click());
    expect(track).toHaveBeenCalledTimes(2);
  });
});

