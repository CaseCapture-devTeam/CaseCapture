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
import { OFFER_KEY, type OfferState } from './offer';
import { DRIVE_IDLE, useDrive, type DriveStatus, type DriveSyncResult } from './store';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let finish: (() => void) | null = null;
const syncNow = vi.fn(async (): Promise<DriveSyncResult | undefined> => undefined);

function setDrive(status: DriveStatus, over: Partial<ReturnType<typeof useDrive.getState>> = {}) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status, email: 'dr@example.com', syncNow, ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveCard />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}
const text = () => host!.textContent ?? '';
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const syncButton = () => host!.querySelector<HTMLButtonElement>('[data-drive-sync-now]')!;
const radio = (label: string) => [...host!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === label)!;
const result = () => host!.querySelector('[data-drive-sync-result]')!;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-card-sync-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  syncNow.mockReset();
  syncNow.mockImplementation(async () => {
    const r: DriveSyncResult = { kind: 'up_to_date', at: Date.now() };
    useDrive.setState({ lastSync: r });
    return r;
  });
  vi.stubGlobal('open', vi.fn());
});
afterEach(async () => {
  finish?.();
  finish = null;
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Settings > Data: "Sync now"', () => {
  it('is there only when Drive is connected', async () => {
    setDrive('disconnected');
    await render();
    expect(host!.querySelector('[data-drive-sync-now]')).toBeNull();
    expect(text()).not.toContain('Keep my devices in step');
    await act(async () => root!.unmount());
    host!.remove();
    setDrive('idle');
    await render();
    expect(syncButton().textContent).toBe('Sync now');
    expect(text()).toContain('Keep my devices in step');
  });

  it('one tap runs one pass and says "Up to date"', async () => {
    setDrive('idle');
    await render();
    await act(async () => syncButton().click());
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(result().textContent).toBe('Up to date');
    expect(result().getAttribute('role')).toBe('status'); // announced to screen readers
  });

  it('says how many cases arrived (singular and plural)', async () => {
    setDrive('idle');
    syncNow.mockImplementation(async () => {
      const r: DriveSyncResult = { kind: 'arrived', count: 3, at: Date.now() };
      useDrive.setState({ lastSync: r });
      return r;
    });
    await render();
    await act(async () => syncButton().click());
    expect(result().textContent).toBe('3 cases arrived');
    await act(async () => useDrive.setState({ lastSync: { kind: 'arrived', count: 1, at: Date.now() } }));
    expect(result().textContent).toBe('1 case arrived');
  });

  it('is disabled while the pass runs (and shows it is working), then free again', async () => {
    setDrive('idle');
    syncNow.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ kind: 'up_to_date', at: Date.now() });
        }),
    );
    await render();
    await act(async () => syncButton().click());
    expect(syncButton().disabled).toBe(true);
    await act(async () => syncButton().click());
    expect(syncNow).toHaveBeenCalledTimes(1); // a second tap does nothing
    await act(async () => finish!());
    expect(syncButton().disabled).toBe(false);
  });

  it('is disabled while an automatic pass is running, and while offline', async () => {
    setDrive('backing_up');
    await render();
    expect(syncButton().disabled).toBe(true);
    await act(async () => root!.unmount());
    host!.remove();
    setDrive('restoring');
    await render();
    expect(syncButton().disabled).toBe(true);
    await act(async () => root!.unmount());
    host!.remove();
    setDrive('idle');
    useSession.setState({ online: false });
    await render();
    expect(syncButton().disabled).toBe(true);
  });

  it('a problem is told in plain words with "Try again" on the same button', async () => {
    setDrive('idle', { lastSync: { kind: 'error', reason: 'offline', at: Date.now() } });
    await render();
    expect(result().textContent).toBe('You are offline. Try again when the internet is back.');
    expect(syncButton().textContent).toBe('Try again');
    await act(async () => syncButton().click());
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(result().textContent).toBe('Up to date');
    expect(syncButton().textContent).toBe('Sync now');
  });

  it('every reason has its own plain sentence', async () => {
    const seen = new Set<string>();
    for (const reason of ['offline', 'auth', 'full', 'busy', 'server', 'some', 'unknown'] as const) {
      setDrive('idle', { lastSync: { kind: 'error', reason, at: Date.now() } });
      await render();
      const line = result().textContent ?? '';
      expect(line).not.toMatch(/drive\.sync/);
      expect(line.length).toBeGreaterThan(8);
      seen.add(line);
      await act(async () => root!.unmount());
      host!.remove();
    }
    expect(seen.size).toBe(7);
  });

  it('an old answer is not shown any more', async () => {
    setDrive('idle', { lastSync: { kind: 'up_to_date', at: Date.now() - 10 * 60_000 } });
    await render();
    expect(result().textContent).toBe('');
  });

  it('Arabic', async () => {
    await i18n.changeLanguage('ar');
    setDrive('idle', { lastSync: { kind: 'arrived', count: 2, at: Date.now() } });
    await render();
    expect(syncButton().textContent).toBe('زامن الآن');
    expect(result().textContent).toBe('وصلت حالتان');
    expect(text()).toContain('أبقِ أجهزتي متطابقة');
    expect(radio('عادي')).toBeDefined();
    expect(radio('أسرع')).toBeDefined();
  });
});

describe('Settings > Data: "Keep my devices in step"', () => {
  it('Standard is chosen by default, with honest words about what each choice does', async () => {
    setDrive('idle');
    await render();
    expect(radio('Standard').getAttribute('aria-checked')).toBe('true');
    expect(radio('Faster').getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain('Changes appear on your other device when it next checks. Faster uses a little more data and battery.');
    expect(host!.querySelector('[data-drive-mode-hint="standard"]')!.textContent).toBe('Standard checks when the app opens, then about every 5 minutes while it stays open, and at once when your other device saves a change.');
  });

  it('Faster is saved with the other settings of the dentist (so it follows them), and Standard puts it back', async () => {
    setDrive('idle');
    await render();
    await act(async () => radio('Faster').click());
    expect(useSettings.getState().driveSyncMode).toBe('faster');
    expect(radio('Faster').getAttribute('aria-checked')).toBe('true');
    expect(host!.querySelector('[data-drive-mode-hint="faster"]')!.textContent).toContain('about every minute');
    expect(host!.querySelector('[data-drive-mode-hint="faster"]')!.textContent).toContain('pauses on mobile data or Data Saver');
    expect(((await db.kv.get('settings'))?.value as { driveSyncMode?: string }).driveSyncMode).toBe('faster');
    await act(async () => radio('Standard').click());
    expect(useSettings.getState().driveSyncMode).toBe('standard');
    expect(((await db.kv.get('settings'))?.value as { driveSyncMode?: string }).driveSyncMode).toBe('standard');
  });

  it('a saved "faster" shows as chosen; an unknown value counts as Standard', async () => {
    setDrive('idle');
    useSettings.setState({ driveSyncMode: 'faster' });
    await render();
    expect(radio('Faster').getAttribute('aria-checked')).toBe('true');
    await act(async () => root!.unmount());
    host!.remove();
    useSettings.setState({ driveSyncMode: 'turbo' as never });
    await render();
    expect(radio('Standard').getAttribute('aria-checked')).toBe('true');
  });

  it('shows "Last checked" once Drive has been looked at', async () => {
    setDrive('idle', { lastRestoreAt: Date.now() - 2 * 60_000 });
    await render();
    expect(text()).toMatch(/Last checked .*2/);
  });

  it('the choices are big enough to touch (44px on a touch screen) and form a labelled group', async () => {
    setDrive('idle');
    await render();
    const group = host!.querySelector('[data-drive-devices] [role="group"]')!;
    expect(group.getAttribute('aria-labelledby')).toBe('drive-mode-title');
    expect(radio('Faster').className).toMatch(/min-h-11/);
  });

  it('opening the card (Settings > Data) brings back offers that had stopped for good', async () => {
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 3, lastDismissedAt: 1, welcomeAt: 1, mirrorAt: null } satisfies OfferState });
    setDrive('disconnected');
    await render();
    await vi.waitFor(async () => expect(((await db.kv.get(OFFER_KEY))!.value as OfferState).dismissals).toBe(0));
  });

  it('"Back up now" and "Restore from Google Drive" are still there, under "More options"', async () => {
    setDrive('idle');
    await render();
    // (was a native <details>; it is the shared SectionFold now, closed, with its buttons kept in the page)
    const more = host!.querySelector('[data-drive-more]')!;
    expect(more.querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('false');
    expect(more.textContent).toContain('More options');
    expect(button('Back up now')).toBeDefined();
    expect(button('Restore from Google Drive')).toBeDefined();
    expect(more.contains(button('Back up now')!)).toBe(true);
    expect(button('Disconnect')).toBeDefined();
  });
});
