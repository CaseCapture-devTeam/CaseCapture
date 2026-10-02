import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useExportRecords } from '@/features/drive/exports';
import { CaseMenu } from './CaseMenu';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

function setAvailable(on: boolean) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: on, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
}
async function openMenu() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><CaseMenu /></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  const trigger = host.querySelector('button')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
});
beforeEach(async () => {
  userId = `case-menu-drive-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useExportRecords.setState({ records: {}, rootLink: null });
  const c = makeCase('c1');
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], loading: false, missing: false });
  vi.stubGlobal('open', vi.fn());
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('case menu: Open Drive folder', () => {
  it('appears when the case was saved to Drive before, and opens the folder in a new tab', async () => {
    setAvailable(true);
    await db.kv.put({ key: 'drive.export.c1', value: { folderId: 'f1', folderLink: 'https://drive.example/folders/f1', files: {} } });
    await openMenu();
    const item = items().find((i) => i.textContent === 'Open Drive folder')!;
    expect(item).toBeDefined();
    await act(async () => item.click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(window.open).toHaveBeenCalledWith('https://drive.example/folders/f1', '_blank', 'noopener');
  });

  it('is not there for a case with no Drive folder', async () => {
    setAvailable(true);
    await openMenu();
    expect(items().length).toBeGreaterThan(0);
    expect(items().some((i) => i.textContent === 'Open Drive folder')).toBe(false);
  });

  it('is not there when Drive is not available, even if a folder was remembered', async () => {
    setAvailable(false);
    await db.kv.put({ key: 'drive.export.c1', value: { folderId: 'f1', folderLink: 'https://drive.example/folders/f1', files: {} } });
    await openMenu();
    expect(items().length).toBeGreaterThan(0);
    expect(items().some((i) => i.textContent === 'Open Drive folder')).toBe(false);
  });

  it('is translated in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setAvailable(true);
    await db.kv.put({ key: 'drive.export.c1', value: { folderId: 'f1', folderLink: 'https://drive.example/folders/f1', files: {} } });
    await openMenu();
    expect(items().some((i) => i.textContent === 'فتح مجلد درايف')).toBe(true);
  });
});
