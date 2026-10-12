import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive } from '@/features/drive/store';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import SyncDetailsPage from '@/features/sync/SyncDetailsPage';
import { syncDetailsText } from '@/features/sync/syncDetails';
import { useSyncStatus } from '@/features/sync/engine';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { resetLive, useLive } from './store';

/** The live line in the sync panel (one small line under "Last synced") and on the Sync details screen (a block of rows), in English and Arabic. */
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const NOW = new Date('2026-01-01T10:00:00Z').getTime();

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } }) as unknown as LicenceClaims;
function world() {
  useSession.setState({ licence: licence(), online: true, user: { id: 'u', name: 'Dr', email: 'a@b.c', role: 'dentist', emailVerified: true } as never });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useSyncStatus.setState({ pending: 0, syncing: false, lastSyncAt: NOW - 120_000, lastError: null, nextRetryAt: null });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'off' });
}
async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
async function openPanel() {
  await mount(<SyncIndicator quiet />);
  const trigger = host!.querySelector<HTMLButtonElement>('button')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
  });
  return document.body.querySelector<HTMLElement>('[role="menu"]')!;
}
const liveLine = (menu: HTMLElement) => menu.querySelector<HTMLElement>('[data-live-line]');
const setLive = (patch: Partial<ReturnType<typeof useLive.getState>>) => act(() => useLive.setState(patch));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `live-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  world();
  resetLive();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ ...DRIVE_IDLE });
  resetLive();
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the sync panel', () => {
  it('says "Live: connected" while the line is open, under "Last synced"', async () => {
    useLive.setState({ state: 'open', since: NOW, lastMessageAt: NOW, tries: 0 });
    const menu = await openPanel();
    const line = liveLine(menu)!;
    expect(line.textContent).toBe('Live: connected');
    expect(line.dataset.liveLine).toBe('open');
    // under "Last synced"
    const text = menu.textContent!;
    expect(text.indexOf('Last synced')).toBeGreaterThan(-1);
    expect(text.indexOf('Last synced')).toBeLessThan(text.indexOf('Live: connected'));
  });

  it('follows the line: reconnecting while it is down or opening, off when it is not running', async () => {
    useLive.setState({ state: 'retry', since: NOW, tries: 2 });
    const menu = await openPanel();
    expect(liveLine(menu)!.textContent).toBe('Live: reconnecting…');
    await setLive({ state: 'connecting' });
    expect(liveLine(menu)!.textContent).toBe('Live: reconnecting…');
    await setLive({ state: 'off' });
    expect(liveLine(menu)!.textContent).toBe('Live: off');
    await setLive({ state: 'open' });
    expect(liveLine(menu)!.textContent).toBe('Live: connected');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    useLive.setState({ state: 'open', since: NOW });
    const menu = await openPanel();
    expect(liveLine(menu)!.textContent).toBe('مباشر: متصل');
    await setLive({ state: 'retry' });
    expect(liveLine(menu)!.textContent).toBe('مباشر: جارٍ إعادة الاتصال…');
    await setLive({ state: 'off' });
    expect(liveLine(menu)!.textContent).toBe('مباشر: متوقف');
  });
});

describe('the Sync details screen', () => {
  const render = async () => {
    await mount(
      <MemoryRouter>
        <SyncDetailsPage />
      </MemoryRouter>,
    );
    await act(async () => new Promise((r) => setTimeout(r, 60)));
  };
  const rows = () => [...host!.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === i18n.t('live.title'));

  it('has a "Live line" block with the state, since when, the last message, the tries and the last close code', async () => {
    useLive.setState({ state: 'retry', since: Date.now() - 5 * 60_000, lastMessageAt: Date.now() - 9 * 60_000, tries: 3, lastClose: { code: 4001, at: Date.now() - 60_000 } });
    await render();
    const block = rows()!;
    expect(block).toBeTruthy();
    const t = block.textContent!;
    expect(t).toContain('Live line');
    expect(t).toContain('State');
    expect(t).toContain('Reconnecting…');
    expect(t).toContain('In this state since');
    expect(t).toContain('Last message from the server');
    expect(t).toContain('Tries since it last connected');
    expect(t).toContain('3');
    expect(t).toContain('Last close code');
    expect(t).toContain('4001');
  });

  it('says so plainly when nothing has happened yet', async () => {
    await render();
    const t = rows()!.textContent!;
    expect(t).toContain('Off');
    expect(t).toContain('Never');
    expect(t).toContain('None yet');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    useLive.setState({ state: 'open', since: Date.now(), lastMessageAt: Date.now(), tries: 0, lastClose: { code: 1006, at: Date.now() } });
    await render();
    const t = rows()!.textContent!;
    expect(t).toContain('الخط المباشر');
    expect(t).toContain('متصل');
    expect(t).toContain('آخر رمز إغلاق');
    expect(t).toContain('1006');
  });
});

describe('"Copy details"', () => {
  it('carries the live line when the caller has it, and nothing about it when not', () => {
    const base = {
      now: NOW,
      origin: 'https://x.test',
      build: null,
      online: true,
      visible: true,
      drive: { available: false, status: 'off' as const, email: null, lastError: null, lastBackupAt: null, lastLookAt: null, lastRestoreAt: null, lock: 'free' as const },
      unsentCaseIds: [],
      unsentPhotos: 0,
      heldCaseIds: [],
      usagePending: 0,
      usageLastError: null,
      passes: [],
    };
    expect(syncDetailsText(base)).not.toContain('Live line');
    const text = syncDetailsText({ ...base, live: { state: 'retry', since: NOW - 1000, lastMessageAt: null, tries: 2, lastClose: { code: 4001, at: NOW - 500 } } });
    expect(text).toContain('Live line');
    expect(text).toContain('State: retry');
    expect(text).toContain('Last close code: 4001');
    expect(text).toContain('tries since it last connected: 2');
  });
});
