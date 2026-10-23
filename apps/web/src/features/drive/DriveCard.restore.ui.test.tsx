import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import type { RestoreSummary } from './engine';
import { DriveCard } from './DriveCard';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from './store';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  confirmDialog: vi.fn(async (_o: { title: string; body?: string }) => ({ ok: true, checked: false })),
  previews: { count: 0 },
}));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialogWithOption: mocks.confirmDialog }));
vi.mock('./fullPhotos', () => ({ countPendingPhotos: async () => mocks.previews.count }));

let root: Root | null = null;
let host: HTMLElement | null = null;
const connect = vi.fn(async () => undefined);
const backupNow = vi.fn(async () => undefined);
const disconnect = vi.fn(async () => undefined);
const summary = (over: Partial<RestoreSummary> = {}): RestoreSummary => ({
  restored: 0, added: 0, removed: 0, conflicts: 0, unreadable: 0, blocked: 0, held: [], heldConflict: [], heldQuiet: [], quiet: 0, offered: null, declined: false, libraryChanged: false, manual: true, ...over,
});
const restoreNow = vi.fn(async (): Promise<RestoreSummary | undefined> => summary());

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
function setDrive(status: DriveStatus, over: Partial<DriveState> = {}) {
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, email: 'dr@example.com', connect, backupNow, disconnect, restoreNow, ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
}
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const text = () => host!.textContent ?? '';
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;
const arabic = /[؀-ۿ]/;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  restoreNow.mockClear();
  restoreNow.mockImplementation(async () => summary());
  mocks.toast.mockClear();
  mocks.confirmDialog.mockClear();
  mocks.previews.count = 0;
});
afterEach(async () => {
  if (root) await unmount();
  await i18n.changeLanguage('en');
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('DriveCard: restore (English)', () => {
  it('connected: a "Restore from Google Drive" button next to Back up now, and when Drive was last checked', async () => {
    setDrive('idle', { lastBackupAt: Date.now() - 60_000, lastRestoreAt: Date.now() - 5 * 60_000 });
    await render();
    expect(button('Restore from Google Drive')).toBeDefined();
    expect(button('Back up now')).toBeDefined();
    expect(text()).toMatch(/Last checked .*5/);
  });

  it('not offered when Drive is disconnected or needs reconnecting', async () => {
    for (const status of ['disconnected', 'error_auth'] as const) {
      setDrive(status);
      await render();
      expect(button('Restore from Google Drive'), status).toBeUndefined();
      await unmount();
    }
  });

  it('pressing it runs the restore; "nothing new" is answered with one plain message', async () => {
    setDrive('idle');
    await render();
    await act(async () => button('Restore from Google Drive')!.click());
    expect(restoreNow).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith('Everything in your Google Drive is already on this device', { tone: 'ok' });
  });

  it('when cases arrived the restore itself says so (no second message from the button)', async () => {
    restoreNow.mockImplementation(async () => summary({ restored: 3 }));
    setDrive('idle');
    await render();
    await act(async () => button('Restore from Google Drive')!.click());
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('restoring: "Restoring 4 of 42…" with a progress bar at 4 of 42; both buttons wait', async () => {
    setDrive('restoring', { restore: { done: 4, total: 42 } });
    await render();
    expect(text()).toContain('Restoring 4 of 42…');
    const bar = host!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('4');
    expect(bar.getAttribute('aria-valuemax')).toBe('42');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('10%');
    expect(button('Restore from Google Drive')!.disabled).toBe(true);
    expect(button('Back up now')!.disabled).toBe(true);
  });

  it('restoring before the count is known: "Checking your Google Drive…" and an indeterminate bar', async () => {
    setDrive('restoring', { restore: null });
    await render();
    expect(text()).toContain('Checking your Google Drive…');
    expect(host!.querySelector('[role="progressbar"]')!.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('offline: both buttons are disabled', async () => {
    setDrive('paused_offline');
    useSession.setState({ online: false });
    await render();
    expect(button('Restore from Google Drive')!.disabled).toBe(true);
  });

  it('says how many case files could not be read, and how many wait for the editor to be closed', async () => {
    setDrive('idle', { restoreUnreadable: 2, restoreHeld: 1 });
    await render();
    expect(text()).toContain('2 cases in Google Drive could not be read and were skipped');
    expect(text()).toContain('1 case has a newer copy in Google Drive. It comes in by itself when it is safe, or when you close it.');
    await unmount();
    setDrive('idle', { restoreUnreadable: 1 });
    await render();
    expect(text()).toContain('1 case in Google Drive could not be read and was skipped');
  });

  it('disconnecting warns when photos are still small previews', async () => {
    mocks.previews.count = 3;
    setDrive('idle');
    await render();
    await act(async () => button('Disconnect')!.click());
    expect(mocks.confirmDialog.mock.calls[0]![0].body).toContain('3 photos are still small previews');
    mocks.confirmDialog.mockClear();
    mocks.previews.count = 0;
    await act(async () => button('Disconnect')!.click());
    expect(mocks.confirmDialog.mock.calls[0]![0].body).not.toContain('previews');
  });
});

describe('DriveCard: restore (Arabic)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });

  it('every restore text exists in Arabic and is what the card shows (no English left over)', async () => {
    const cases: [DriveStatus, Partial<DriveState>, string[]][] = [
      ['idle', { lastRestoreAt: Date.now() - 120_000, restoreUnreadable: 2, restoreHeld: 3 }, ['drive.restore.button', 'drive.restore.unreadable', 'drive.restore.held']],
      ['restoring', { restore: { done: 4, total: 42 } }, ['drive.restoringProgress']],
      ['restoring', { restore: null }, ['drive.restoreChecking']],
    ];
    for (const [status, over, keys] of cases) {
      setDrive(status, over);
      await render();
      for (const key of keys) {
        const expected = i18n.t(key, { done: 4, total: 42, count: key.endsWith('held') ? 3 : 2 });
        expect(expected, key).toMatch(arabic);
        expect(text(), `${status}:${key}`).toContain(expected);
      }
      await unmount();
    }
  });

  it('the Arabic plural forms exist for every count text', () => {
    for (const key of ['drive.restore.foundTitle', 'drive.restore.arrived', 'drive.restore.unreadable', 'drive.restore.held', 'drive.restore.disconnectPhotos', 'drive.photos.missing']) {
      for (const count of [0, 1, 2, 3, 11, 100]) {
        const t = i18n.t(key, { count });
        expect(t, `${key} ${count}`).toMatch(arabic);
        expect(t, `${key} ${count}`).not.toBe(key);
      }
    }
  });
});

describe('every English restore text has an Arabic one', () => {
  const strip = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');
  const keys = (o: unknown, prefix = ''): string[] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [strip(`${prefix}${k}`)]));
  it('the drive texts line up in both languages', () => {
    const en = new Set(keys(i18n.getResourceBundle('en', 'translation').drive));
    const ar = new Set(keys(i18n.getResourceBundle('ar', 'translation').drive));
    expect([...en].filter((k) => !ar.has(k))).toEqual([]);
    expect([...ar].filter((k) => !en.has(k))).toEqual([]);
  });
});
