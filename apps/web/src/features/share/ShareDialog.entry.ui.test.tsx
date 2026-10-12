import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import type { GeneratedFile } from '@/features/export/generate';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ build: vi.fn(), listShares: vi.fn(), listSharesForCase: vi.fn(async () => []) }));
vi.mock('./build', () => ({ buildShareHtml: mocks.build }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), listShares: mocks.listShares, listSharesForCase: mocks.listSharesForCase }));

import { ExportResults } from '@/features/cases/editor/ExportResults';
import { CaseMenu } from '@/features/cases/editor/CaseMenu';
import { CaseCard, type CaseActions } from '@/features/cases/CaseCard';
import { useCaseActions } from '@/features/cases/useCaseActions';

vi.setConfig({ testTimeout: 20000 });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let where = '';

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
  await settle();
}
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const shareItem = () => items().find((i) => i.textContent === 'Share a link');
async function openMenu() {
  const trigger = host!.querySelector<HTMLElement>('button[aria-label="More"]')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}
function setFeatures(htmlExport: boolean) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true }, globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, htmlExport } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: null });
}
const file: GeneratedFile = { format: 'pdf', name: 'Ali_CaseCapture.pdf', mime: 'application/pdf', data: new Blob(['x'.repeat(2000)], { type: 'application/pdf' }) };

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
  userId = `share-entry-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  mocks.build.mockReset();
  mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 1000, hasFacePhotos: false }));
  mocks.listShares.mockReset();
  mocks.listShares.mockImplementation(async () => ({ shares: [], active: 0, max: 5 }));
  setFeatures(true);
  where = '';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('"Share a link" under the finished files', () => {
  it('is there only when the host offers it, and a tap asks for the dialog', async () => {
    await mount(<ExportResults files={[file]} />);
    expect(host!.querySelector('[data-testid="share-link-button"]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    const onShareLink = vi.fn();
    await mount(<ExportResults files={[file]} onShareLink={onShareLink} />);
    const button = host!.querySelector<HTMLButtonElement>('[data-testid="share-link-button"]')!;
    expect(button.textContent).toBe('Share a link');
    expect(button.querySelector('svg')).not.toBeNull();
    await act(async () => button.click());
    expect(onShareLink).toHaveBeenCalledTimes(1);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await mount(<ExportResults files={[file]} onShareLink={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-link-button"]')!.textContent).toBe('مشاركة رابط');
  });
});

describe('the editor menu', () => {
  async function seed(over: Partial<CaseRecord>) {
    const c = makeCase('c1', 5000, over);
    await db.cases.put(c);
    useEditor.setState({ c, photos: [], loading: false, missing: false });
  }

  it('offers "Share a link" for an exported case, and it opens the dialog', async () => {
    await seed({ exportedAt: 4000 });
    await mount(<CaseMenu />);
    await openMenu();
    expect(shareItem()).toBeDefined();
    await act(async () => shareItem()!.click());
    await settle(60);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('Anyone with the link can open this case in a browser.');
  });

  it('offers it for a case that was never exported too (its first link counts as its export), and it opens the dialog', async () => {
    await seed({ exportedAt: null });
    await mount(<CaseMenu />);
    await openMenu();
    expect(shareItem()).toBeDefined();
    await act(async () => shareItem()!.click());
    await settle(60);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('Anyone with the link can open this case in a browser.');
  });

  it('does not offer it for a case in the trash', async () => {
    await seed({ exportedAt: 4000, deletedAt: 4500 });
    await mount(<CaseMenu />);
    await openMenu();
    expect(items().length).toBeGreaterThan(0);
    expect(shareItem()).toBeUndefined();
  });

  it('does not offer it when the owner switched the web-page export off', async () => {
    setFeatures(false);
    await seed({ exportedAt: 4000 });
    await mount(<CaseMenu />);
    await openMenu();
    expect(items().length).toBeGreaterThan(0);
    expect(shareItem()).toBeUndefined();
  });
});

describe('the Library card menu', () => {
  const actions = (): CaseActions => ({ duplicate: vi.fn(), template: vi.fn(), trash: vi.fn(), share: vi.fn() });

  it('offers "Share a link" for an exported case and calls the share action with the case', async () => {
    const c = makeCase('c1', 5000, { exportedAt: 4000 });
    const a = actions();
    await mount(<CaseCard c={c} actions={a} />);
    await openMenu();
    expect(shareItem()).toBeDefined();
    await act(async () => shareItem()!.click());
    await settle();
    expect(a.share).toHaveBeenCalledWith(c);
  });

  it('offers it for a case never exported too, and calls the share action with it', async () => {
    const c = makeCase('c1', 5000, { exportedAt: null });
    const a = actions();
    await mount(<CaseCard c={c} actions={a} />);
    await openMenu();
    expect(shareItem()).toBeDefined();
    await act(async () => shareItem()!.click());
    await settle();
    expect(a.share).toHaveBeenCalledWith(c);
  });

  it('does not offer it with the export switched off, nor for a case in the trash', async () => {
    await mount(<CaseCard c={makeCase('c1', 5000, { exportedAt: 4000, deletedAt: 4500 })} actions={actions()} />);
    await openMenu();
    expect(items().length).toBeGreaterThan(0);
    expect(shareItem()).toBeUndefined();
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    root = host = null;
    setFeatures(false);
    await mount(<CaseCard c={makeCase('c1', 5000, { exportedAt: 4000 })} actions={actions()} />);
    await openMenu();
    expect(shareItem()).toBeUndefined();
  });

  it('the real action goes to the export page of that case with ?share=1', async () => {
    function Probe() {
      const loc = useLocation();
      where = loc.pathname + loc.search;
      const a = useCaseActions();
      return (
        <button type="button" data-go onClick={() => a.share?.(makeCase('case-9'))}>
          go
        </button>
      );
    }
    await mount(<Probe />);
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-go]')!.click());
    expect(where).toBe('/cases/case-9/export?share=1');
  });
});
