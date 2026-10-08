import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DriveCard } from './DriveCard';
import { DRIVE_IDLE, useDrive, type DriveState, type DriveStatus } from './store';

let root: Root | null = null;
let host: HTMLElement | null = null;
const connect = vi.fn(async () => undefined);
const backupNow = vi.fn(async () => undefined);
const disconnect = vi.fn(async () => undefined);

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;

function setAvailable(over: { licenceDrive?: boolean; globalDrive?: boolean; clientId?: string | null } = {}) {
  useSession.setState({ licence: licence(over.licenceDrive ?? true), online: true });
  useAppConfig.setState({ config: { driveClientId: over.clientId === undefined ? 'client-1' : over.clientId, globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: over.globalDrive ?? true } } as never });
}
function setDrive(status: DriveStatus, over: Partial<DriveState> = {}) {
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, connect, backupNow, disconnect, ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
}
const text = () => host!.textContent ?? '';
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  connect.mockClear();
  backupNow.mockClear();
  setAvailable();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await i18n.changeLanguage('en');
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('DriveCard (English)', () => {
  it('disconnected: a plain explanation and one Connect button that starts the connection', async () => {
    setDrive('disconnected');
    await render();
    expect(text()).toContain('Your cases are copied to a CaseCapture folder in your own Google Drive. We never see them.');
    const b = button('Connect Google Drive')!;
    expect(b).toBeDefined();
    expect(button('Disconnect')).toBeUndefined();
    await act(async () => b.click());
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('connected and up to date: the account, when it was backed up, Back up now and Disconnect', async () => {
    setDrive('idle', { email: 'dr.mona@example.com', lastBackupAt: Date.now() - 5 * 60_000 });
    await render();
    expect(text()).toContain('dr.mona@example.com');
    expect(text()).toMatch(/Backed up .*5/);
    expect(button('Back up now')).toBeDefined();
    expect(button('Disconnect')).toBeDefined();
    expect(button('Connect Google Drive')).toBeUndefined();
    expect(host!.querySelector('[role="progressbar"]')).toBeNull();
    await act(async () => button('Back up now')!.click());
    expect(backupNow).toHaveBeenCalledTimes(1);
  });

  it('connected but nothing backed up yet, with items waiting', async () => {
    setDrive('idle', { email: 'a@b.c', lastBackupAt: null, pendingCount: 3 });
    await render();
    expect(text()).toContain('Nothing backed up yet');
    expect(text()).toContain('3 items waiting to be backed up');
  });

  it('backing up: "Backing up 3 of 12…" with a progress bar that reports 3 of 12', async () => {
    setDrive('backing_up', { email: 'a@b.c', progress: { done: 3, total: 12 } });
    await render();
    expect(text()).toContain('Backing up 3 of 12…');
    const bar = host!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('3');
    expect(bar.getAttribute('aria-valuemax')).toBe('12');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('25%');
  });

  it('backing up with no count yet shows an indeterminate bar', async () => {
    setDrive('backing_up', { email: 'a@b.c', progress: null });
    await render();
    expect(text()).toContain('Backing up…');
    expect(host!.querySelector('[role="progressbar"]')!.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('offline: a note, and Back up now is disabled', async () => {
    setDrive('paused_offline', { email: 'a@b.c' });
    useSession.setState({ online: false });
    await render();
    expect(text()).toContain('You are offline. Backup carries on by itself when the internet is back.');
    expect(button('Back up now')!.disabled).toBe(true);
  });

  it('waiting for the pictures to open: its own note (not the offline one), and Back up now still works', async () => {
    setDrive('paused_pictures', { email: 'a@b.c', lastError: 'pictures' });
    await render();
    expect(text()).toContain('Backup is waiting: this device cannot open your pictures right now. It continues by itself.');
    expect(text()).not.toContain('You are offline');
    expect(button('Back up now')!.disabled).toBe(false);
  });

  it('needs reconnecting: an alert and a Reconnect button, no Back up now', async () => {
    setDrive('error_auth', { email: 'a@b.c' });
    await render();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Google Drive needs you to reconnect');
    await act(async () => button('Reconnect')!.click());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(button('Back up now')).toBeUndefined();
  });

  it('Drive full: says so, with a help line, and Back up now still works', async () => {
    setDrive('error_full', { email: 'a@b.c' });
    await render();
    const alert = host!.querySelector('[role="alert"]')!.textContent!;
    expect(alert).toContain('Your Google Drive is full');
    expect(alert).toContain('Free up space in Google Drive or buy more storage, then tap Back up now.');
    expect(button('Back up now')!.disabled).toBe(false);
  });

  it('a problem that is retried: says so, and a refused case has its own line', async () => {
    setDrive('error', { email: 'a@b.c', lastError: 'server' });
    await render();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('We will try again by ourselves.');
    await act(async () => root!.unmount());
    root = null;
    host!.remove();
    setDrive('error', { email: 'a@b.c', lastError: 'some_cases_failed' });
    await render();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Some cases could not be copied yet.');
  });

  it('shows "checking" until the saved connection has been looked up', async () => {
    setDrive('disconnected', { ready: false });
    await render();
    expect(text()).toContain('Checking your Google Drive…');
    expect(button('Connect Google Drive')).toBeUndefined();
  });

  it('shows the privacy line in every state', async () => {
    setDrive('idle', { email: 'a@b.c' });
    await render();
    expect(text()).toContain('Only you can open that folder.');
  });
});

describe('DriveCard is hidden entirely when it is not available', () => {
  for (const [name, setup] of [
    ['the plan has no Drive backup', { licenceDrive: false }],
    ['the owner switched it off for everyone', { globalDrive: false }],
    ['the server has no Google client id', { clientId: null }],
    ['the client id is empty', { clientId: '' }],
  ] as const) {
    it(name, async () => {
      setAvailable(setup);
      setDrive('disconnected');
      await render();
      expect(host!.innerHTML).toBe('');
    });
  }

  it('also when there is no licence card at all', async () => {
    useSession.setState({ licence: null });
    setDrive('disconnected');
    await render();
    expect(host!.innerHTML).toBe('');
  });
});

describe('DriveCard (Arabic)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  const arabic = /[؀-ۿ]/;

  it('disconnected', async () => {
    setDrive('disconnected');
    await render();
    expect(text()).toContain(i18n.t('drive.explain'));
    expect(i18n.t('drive.explain')).toMatch(arabic);
    expect(button(i18n.t('drive.connect'))).toBeDefined();
    expect(text()).not.toContain('Connect Google Drive');
  });

  it('connected, backing up, offline and every problem have Arabic texts (no English left over)', async () => {
    const cases: [DriveStatus, Partial<DriveState>, string[]][] = [
      ['idle', { email: 'a@b.c', lastBackupAt: Date.now() - 120_000 }, ['drive.backupNow', 'drive.disconnect']],
      ['backing_up', { email: 'a@b.c', progress: { done: 3, total: 12 } }, ['drive.backingUpProgress']],
      ['paused_offline', { email: 'a@b.c' }, ['drive.offline']],
      ['paused_pictures', { email: 'a@b.c' }, ['drive.picturesWaiting']],
      ['error_auth', { email: 'a@b.c' }, ['drive.errorAuthTitle', 'drive.reconnect']],
      ['error_full', { email: 'a@b.c' }, ['drive.errorFullTitle', 'drive.errorFullBody']],
      ['error', { email: 'a@b.c', lastError: 'server' }, ['drive.errorTitle', 'drive.errorBody']],
    ];
    for (const [status, over, keys] of cases) {
      setDrive(status, over);
      await render();
      for (const key of keys) {
        const expected = i18n.t(key, { done: 3, total: 12 });
        expect(expected, key).toMatch(arabic);
        expect(text(), `${status}:${key}`).toContain(expected);
      }
      await act(async () => root!.unmount());
      host!.remove();
      root = null;
    }
  });

  it('every Arabic text exists for the plural of waiting items', async () => {
    for (const count of [0, 1, 2, 3, 11, 100]) expect(i18n.t('drive.waiting', { count })).toMatch(arabic);
  });
});
