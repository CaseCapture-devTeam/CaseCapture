import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive, type DriveStatus } from '@/features/drive/store';
import { useEmailGate } from './emailGate';
import { useSyncStatus } from './engine';
import { QUIET_SYNCING_AFTER_MS, SyncIndicator } from './SyncIndicator';

let root: Root | null = null;
let host: HTMLElement | null = null;
type Props = React.ComponentProps<typeof SyncIndicator>;

interface World {
  online?: boolean;
  pending?: number;
  syncing?: boolean;
  /** Email gate blocked (the server refused to sync until the email is verified). */
  gate?: boolean;
  verified?: boolean;
  drive?: DriveStatus;
}
const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
/** Put the stores in a state; every field defaults to "all well". */
function world(w: World = {}) {
  useSession.setState({ licence: licence(!!w.drive), online: w.online ?? true, user: { id: 'u', name: 'Dr', email: 'a@b.c', role: 'dentist', emailVerified: w.verified ?? true } as never });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useSyncStatus.setState({ pending: w.pending ?? 0, syncing: w.syncing ?? false, lastSyncAt: null, lastError: null, nextRetryAt: null });
  useEmailGate.setState({ blocked: w.gate ?? false });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: w.drive ?? 'off', lastLookAt: Date.now() });
}
async function render(props: Props = { quiet: true }) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<SyncIndicator {...props} />));
}
const trigger = () => host!.querySelector<HTMLButtonElement>('button')!;
const status = () => host!.querySelector<HTMLElement>('[data-testid="sync-status"]');
const state = () => trigger().dataset.syncState;
const words = () => trigger().textContent;
async function openPopover() {
  await act(async () => {
    trigger().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
  });
  return document.body.querySelector<HTMLElement>('[role="menu"]');
}
const set = (patch: Partial<ReturnType<typeof useSyncStatus.getState>>) => act(() => useSyncStatus.setState(patch));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  world();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ ...DRIVE_IDLE });
  useEmailGate.setState({ blocked: false });
  useSyncStatus.setState({ pending: 0, syncing: false });
});

describe('SyncIndicator, quiet form', () => {
  it('all synced: only the muted cloud icon, no words, and the state is still said for screen readers', async () => {
    await render();
    expect(state()).toBe('synced');
    expect(words()).toBe('');
    expect(trigger().querySelector('svg')).not.toBeNull();
    expect(trigger().getAttribute('aria-label')).toBe('Sync status: All synced');
    // Muted, not a pill: no fill behind it.
    const pill = trigger().firstElementChild!;
    expect(pill.className).toContain('text-ink-3');
    expect(pill.className).not.toMatch(/\bbg-/);
    expect(status()!.textContent).toBe('All synced');
  });

  it('the status line is a polite status, visually hidden, outside the button', async () => {
    await render();
    const s = status()!;
    expect(s.getAttribute('role')).toBe('status');
    expect(s.getAttribute('aria-live')).toBe('polite');
    expect(s.className).toContain('sr-only');
    expect(trigger().contains(s)).toBe(false);
  });

  it('offline: the word "Offline" in the warning colour', async () => {
    world({ online: false });
    await render();
    expect(state()).toBe('offline');
    expect(words()).toBe('Offline');
    expect(trigger().firstElementChild!.className).toContain('bg-warn-soft');
    expect(status()!.textContent).toBe('Offline');
  });

  it('waiting: "3 waiting"', async () => {
    world({ pending: 3 });
    await render();
    expect(state()).toBe('waiting');
    expect(words()).toBe('3 waiting');
    expect(status()!.textContent).toBe('3 waiting');
  });

  it('syncing shows no words for the first two seconds, then "Syncing…" (and says so)', async () => {
    vi.useFakeTimers();
    world({ syncing: true });
    await render();
    expect(QUIET_SYNCING_AFTER_MS).toBe(2000);
    expect(state()).toBe('synced');
    expect(words()).toBe('');
    await act(async () => vi.advanceTimersByTime(1000));
    expect(state()).toBe('synced');
    expect(words()).toBe('');
    expect(status()!.textContent).toBe('All synced');
    await act(async () => vi.advanceTimersByTime(999));
    expect(state()).toBe('synced');
    await act(async () => vi.advanceTimersByTime(1));
    expect(state()).toBe('syncing');
    expect(words()).toBe('Syncing…');
    expect(status()!.textContent).toBe('Syncing…');
    expect(trigger().querySelector('svg')!.getAttribute('class')).toContain('animate-spin');
  });

  it('a short sync never shows words, and no timer is left to flip it later', async () => {
    vi.useFakeTimers();
    world({ syncing: true });
    await render();
    await act(async () => vi.advanceTimersByTime(1500));
    set({ syncing: false });
    expect(state()).toBe('synced');
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(state()).toBe('synced');
    expect(words()).toBe('');
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // only the 30-second relative-time tick of the details
  });

  it('a second sync starts its own two seconds', async () => {
    vi.useFakeTimers();
    world({ syncing: true });
    await render();
    await act(async () => vi.advanceTimersByTime(2500));
    expect(state()).toBe('syncing');
    set({ syncing: false });
    expect(state()).toBe('synced');
    set({ syncing: true });
    expect(state()).toBe('synced');
    await act(async () => vi.advanceTimersByTime(2000));
    expect(state()).toBe('syncing');
  });

  it('while syncing for less than two seconds it shows what comes next (3 waiting)', async () => {
    vi.useFakeTimers();
    world({ syncing: true, pending: 3 });
    await render();
    expect(state()).toBe('waiting');
    await act(async () => vi.advanceTimersByTime(2000));
    expect(state()).toBe('syncing');
  });

  it('paused while syncing is on hold because the email is not verified, and not once it is verified', async () => {
    world({ gate: true, verified: false });
    await render();
    expect(state()).toBe('paused');
    expect(words()).toBe('Paused');
    expect(status()!.textContent).toBe('Paused');
    act(() => useSession.setState({ user: { id: 'u', name: 'Dr', email: 'a@b.c', role: 'dentist', emailVerified: true } as never }));
    expect(state()).toBe('synced');
    // A gate that is not blocked is not a pause either.
    act(() => {
      useSession.setState({ user: { id: 'u', name: 'Dr', email: 'a@b.c', role: 'dentist', emailVerified: false } as never });
      useEmailGate.setState({ blocked: false });
    });
    expect(state()).toBe('synced');
  });

  it('a Google Drive problem: "Backup issue", the warning dot, and the Drive line in the details', async () => {
    world({ drive: 'error_auth' });
    await render();
    expect(state()).toBe('backup');
    expect(words()).toBe('Backup issue');
    expect(host!.querySelector('[data-drive-warning]')).not.toBeNull();
    expect(trigger().getAttribute('aria-label')).toContain('please reconnect');
    const menu = await openPopover();
    expect(menu!.querySelector('[data-drive-line]')!.textContent).toMatch(/Google Drive/);
    expect(menu!.textContent).toContain('Your Google Drive backup needs attention');
  });

  it('Drive states that are not problems stay quiet: backing up, idle and not connected', async () => {
    for (const drive of ['idle', 'backing_up', 'disconnected'] as const) {
      act(() => root?.unmount());
      host?.remove();
      document.body.innerHTML = '';
      world({ drive });
      await render();
      expect(state(), drive).toBe('synced');
      expect(host!.querySelector('[data-drive-warning]'), drive).toBeNull();
    }
  });

  it('Drive paused while the browser says it is online means Google Drive cannot be reached: said, not "all synced"', async () => {
    world({ drive: 'paused_offline' });
    await render();
    expect(state()).toBe('backup');
    expect(status()!.textContent).toBe('Drive unreachable');
    // With the whole device offline, the plain "Offline" says it.
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = '';
    world({ drive: 'paused_offline', online: false });
    await render();
    expect(state()).toBe('offline');
  });

  it('a Drive problem on a device where Drive is not available is not shown', async () => {
    world({ drive: 'error_auth' });
    act(() => useSession.setState({ licence: licence(false) }));
    await render();
    expect(state()).toBe('synced');
    expect(host!.querySelector('[data-drive-warning]')).toBeNull();
  });

  it('the details open from the end edge when asked, and keep the Sync now button', async () => {
    world({ pending: 2 });
    await render({ quiet: true, align: 'end' });
    const menu = await openPopover();
    expect(menu!.getAttribute('data-align')).toBe('end');
    expect(menu!.textContent).toContain('2 items are waiting to be sent');
    expect([...menu!.querySelectorAll('button')].some((b) => b.textContent === 'Sync now')).toBe(true);
  });

  it('the details explain a pause', async () => {
    world({ gate: true, verified: false });
    await render();
    const menu = await openPopover();
    expect(menu!.textContent).toContain('Syncing is paused until you verify your email');
  });

  it('a change is announced: the status line follows the state', async () => {
    await render();
    expect(status()!.textContent).toBe('All synced');
    set({ pending: 4 });
    expect(status()!.textContent).toBe('4 waiting');
    act(() => useSession.setState({ online: false }));
    expect(status()!.textContent).toBe('Offline');
    act(() => useSession.setState({ online: true }));
    set({ pending: 0 });
    expect(status()!.textContent).toBe('All synced');
  });

  it('Arabic: the words and the status line are translated', async () => {
    await i18n.changeLanguage('ar');
    world({ gate: true, verified: false });
    await render();
    expect(words()).toBe(i18n.t('sync.paused'));
    expect(words()).toMatch(/[؀-ۿ]/);
    expect(status()!.textContent).toBe(i18n.t('sync.paused'));
    world({ drive: 'error_full' });
    act(() => root?.unmount());
    host?.remove();
    await render();
    expect(words()).toBe(i18n.t('sync.backupIssue'));
    expect(words()).toMatch(/[؀-ۿ]/);
  });
});

describe('SyncIndicator, quiet form: which state wins', () => {
  const everything: World = { online: false, pending: 3, gate: true, verified: false, drive: 'error_auth', syncing: true };
  const wins = async (w: World, expected: string, wait = 0) => {
    vi.useFakeTimers();
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = '';
    world(w);
    await render();
    if (wait) await act(async () => vi.advanceTimersByTime(wait));
    expect(state(), JSON.stringify(w)).toBe(expected);
    vi.useRealTimers();
  };

  it('syncing (after two seconds) beats everything', async () => {
    await wins(everything, 'syncing', QUIET_SYNCING_AFTER_MS);
    await wins({ ...everything, syncing: true }, 'offline', 0); // not yet two seconds: the next one
  });

  it('then offline beats paused, waiting and a backup issue', async () => {
    await wins({ ...everything, syncing: false }, 'offline');
  });

  it('then paused beats waiting and a backup issue', async () => {
    await wins({ ...everything, syncing: false, online: true }, 'paused');
  });

  it('then waiting beats a backup issue', async () => {
    await wins({ ...everything, syncing: false, online: true, gate: false }, 'waiting');
  });

  it('then a backup issue beats synced', async () => {
    await wins({ ...everything, syncing: false, online: true, gate: false, pending: 0 }, 'backup');
    await wins({ online: true }, 'synced');
  });
});

describe('SyncIndicator, on the navy hero box', () => {
  const pill = () => trigger().firstElementChild as HTMLElement;

  it('synced is a muted white icon; busy states are light glass; attention states are dark glass with an amber ring and icon', async () => {
    await render({ quiet: true, tone: 'onDark' });
    expect(pill().className).toContain('text-white/75');

    act(() => root?.unmount());
    host?.remove();
    world({ pending: 2 });
    await render({ quiet: true, tone: 'onDark' });
    expect(pill().className).toContain('bg-white/15');
    expect(pill().className).toContain('text-white');

    for (const w of [{ online: false }, { gate: true, verified: false }, { drive: 'error_full' as const }]) {
      act(() => root?.unmount());
      host?.remove();
      world(w);
      await render({ quiet: true, tone: 'onDark' });
      expect(pill().className, JSON.stringify(w)).toContain('bg-rail/55');
      expect(pill().className, JSON.stringify(w)).toContain('ring-reward/80');
      expect(pill().className, JSON.stringify(w)).toContain('text-white');
      // The cream warning pill is only about 3.3:1 on the navy, so it is not used there.
      expect(pill().className, JSON.stringify(w)).not.toContain('bg-warn-soft');
      expect(pill().querySelector('svg')!.getAttribute('class')).toContain('text-reward');
    }
  });

  it('the Drive warning dot gets a navy border and an amber fill there', async () => {
    world({ drive: 'error_auth' });
    await render({ quiet: true, tone: 'onDark' });
    const dot = host!.querySelector('[data-drive-warning]')!;
    expect(dot.className).toContain('border-rail');
    expect(dot.className).toContain('bg-reward');
  });
});

describe('SyncIndicator, the forms it already had', () => {
  it('the default form still has its words and no extra status line', async () => {
    await render({});
    expect(words()).toBe('All synced');
    expect(status()).toBeNull();
    expect(trigger().dataset.syncState).toBeUndefined();
    act(() => root?.unmount());
    host?.remove();
    world({ pending: 3 });
    await render({});
    expect(words()).toBe('3 waiting');
  });

  it('the default form knows nothing of the pause (syncing, offline, then what is true), but it too never says "All synced" over a Drive problem', async () => {
    world({ gate: true, verified: false, drive: 'error_auth' });
    await render({});
    expect(words()).toBe('Backup issue');
    expect(host!.querySelector('[data-drive-warning]')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    world({ syncing: true, online: false });
    await render({});
    expect(words()).toBe('Syncing…'); // syncing shows at once, with no two-second wait
  });

  it('the icon-only form (narrow rail, editor bar) shows just the icon', async () => {
    world({ pending: 3 });
    await render({ iconOnly: true });
    expect(words()).toBe('');
    expect(trigger().firstElementChild!.className).toContain('size-8');
    expect(trigger().getAttribute('aria-label')).toContain('3 waiting');
  });

  it('the rail and surface tones are as before', async () => {
    world({ online: false });
    await render({ tone: 'rail' });
    expect(trigger().firstElementChild!.className).toContain('bg-warn-soft');
    act(() => root?.unmount());
    host?.remove();
    world({ pending: 1 });
    await render({ tone: 'rail' });
    expect(trigger().firstElementChild!.className).toContain('bg-rail-active');
    act(() => root?.unmount());
    host?.remove();
    await render({ tone: 'surface' });
    expect(trigger().firstElementChild!.className).toContain('bg-accent-soft');
  });
});
