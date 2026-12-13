import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { dropAllKept } from '@/features/export/kept';
import { releaseAll } from '@/features/export/deliver';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

/** "Share a link" on the export page: under the finished files once the case is exported, and opened once by `?share=1` (the Library menu). */

const mocks = vi.hoisted(() => ({ generateFiles: vi.fn(), authorise: vi.fn(), snapshot: vi.fn(), build: vi.fn(), listShares: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/cases/repo', async (orig) => ({ ...(await orig<typeof import('@/features/cases/repo')>()), snapshot: (...a: unknown[]) => mocks.snapshot(...a) }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/features/share/build', () => ({ buildShareHtml: mocks.build }));
vi.mock('@/features/share/api', async (orig) => ({ ...(await orig<typeof import('@/features/share/api')>()), listShares: mocks.listShares }));
vi.setConfig({ testTimeout: 20000 });

const gen = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: `application/x-${format}`, data: pic(3000, `application/x-${format}`) });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let search = '';

async function seed(exportedAt: number | null) {
  const c = makeCase('c1', 5000, { exportedAt, patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pptx', 'pdf'] } });
  await db.cases.put(c);
  await db.photos.bulkPut([makePhoto('c1', 0)]);
  useEditor.setState({ c, photos: await db.photos.toArray(), loading: false, missing: false });
}
function Probe() {
  search = useLocation().search;
  return null;
}
async function render(entry = '/cases/c1/export') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[entry]}>
        <Probe />
        <ExportStep />
      </MemoryRouter>,
    ),
  );
  await settle(60);
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const shareButton = () => host!.querySelector<HTMLButtonElement>('[data-testid="share-link-button"]');
const dialog = () => document.body.querySelector('[role="dialog"]');
const features = (htmlExport: boolean) => {
  useSession.setState({ licence: { features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true }, globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, htmlExport } } as unknown as LicenceClaims, online: true });
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-share-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [gen('pptx'), gen('pdf')], errors: [] }));
  mocks.authorise.mockReset();
  mocks.authorise.mockImplementation(async () => ({ ok: true as const, charge: null }));
  mocks.snapshot.mockReset();
  mocks.snapshot.mockImplementation(async () => undefined);
  mocks.build.mockReset();
  mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 1000, hasFacePhotos: false }));
  mocks.listShares.mockReset();
  mocks.listShares.mockImplementation(async () => ({ shares: [], active: 0, max: 5 }));
  features(true);
  useAppConfig.setState({ config: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  search = '';
  URL.createObjectURL = vi.fn(() => `blob:x-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  releaseAll();
  await dropAllKept();
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the Share a link button under the finished files', () => {
  it('appears once the case is exported, and opens the dialog', async () => {
    await seed(null);
    await render();
    await act(async () => generate().click());
    await settle(200);
    expect(host!.querySelector('[data-testid="export-results"]')).not.toBeNull();
    expect(useEditor.getState().c!.exportedAt).toBeTruthy();
    expect(shareButton()!.textContent).toBe('Share a link');
    expect(dialog()).toBeNull();
    await act(async () => shareButton()!.click());
    await settle();
    expect(dialog()!.textContent).toContain('Share a link');
  });

  it('is not there when the owner switched the web-page export off', async () => {
    features(false);
    await seed(null);
    await render();
    await act(async () => generate().click());
    await settle(200);
    expect(host!.querySelector('[data-testid="export-results"]')).not.toBeNull();
    expect(shareButton()).toBeNull();
  });
});

describe('?share=1', () => {
  it('opens the dialog once on arrival for an exported case, then cleans the address', async () => {
    await seed(4000);
    await render('/cases/c1/export?share=1');
    expect(dialog()!.textContent).toContain('Anyone with the link can open this case in a browser.');
    expect(search).toBe('');
    // Closed by the dentist, it does not come back by itself.
    await act(async () => document.body.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    await settle(300);
    expect(dialog()).toBeNull();
    expect(search).toBe('');
  });

  it('keeps the other parts of the address', async () => {
    await seed(4000);
    await render('/cases/c1/export?share=1&x=2');
    expect(search).toBe('?x=2');
  });

  it('opens the dialog for a case that was never exported too (its first link counts as its export), over the normal export page', async () => {
    await seed(null);
    await render('/cases/c1/export?share=1');
    expect(dialog()!.textContent).toContain('Anyone with the link can open this case in a browser.');
    expect(search).toBe('');
    // The page behind it is the ordinary export step: the Generate button, no finished files, nothing marked as exported.
    expect(generate()).toBeTruthy();
    expect(host!.querySelector('[data-testid="export-results"]')).toBeNull();
    expect(useEditor.getState().c!.exportedAt).toBeNull();
  });

  it('does not open for a case in the trash, or when the owner switched the web-page export off (the address is still cleaned)', async () => {
    features(false);
    await seed(null);
    await render('/cases/c1/export?share=1');
    expect(dialog()).toBeNull();
    expect(search).toBe('');
  });

  it('does not open without it', async () => {
    await seed(4000);
    await render('/cases/c1/export');
    expect(dialog()).toBeNull();
  });
});
