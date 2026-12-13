import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app.
vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

const calls = vi.hoisted(() => ({ order: [] as string[], healthAfter: undefined as Promise<void> | undefined, tinyAfter: undefined as Promise<void> | undefined }));
vi.mock('@/features/drive/lifecycle', async (orig) => ({ ...(await orig<object>()), startDrive: () => void calls.order.push('drive'), stopDrive: () => undefined }));
vi.mock('@/features/photos/health/start', async (orig) => ({
  ...(await orig<object>()),
  startPhotoHealth: (o?: { after?: Promise<void> }) => {
    calls.order.push('health');
    calls.healthAfter = o?.after;
  },
  stopPhotoHealth: () => undefined,
}));
vi.mock('@/features/photos/tinyFill', async (orig) => ({
  ...(await orig<object>()),
  startTinyFill: (after?: Promise<void>) => {
    calls.order.push('tiny');
    calls.tinyAfter = after;
  },
  stopTinyFill: () => undefined,
}));
vi.mock('@/features/sync/engine', async (orig) => ({ ...(await orig<object>()), startSync: () => void calls.order.push('sync'), stopSync: () => undefined }));
vi.mock('@/features/billing/lifecycle', async (orig) => ({ ...(await orig<object>()), startBilling: () => void calls.order.push('billing'), stopBilling: () => undefined }));
vi.mock('@/features/prefs/sync', async (orig) => ({ ...(await orig<object>()), startPrefs: () => undefined, stopPrefs: () => undefined }));
vi.mock('@/features/live/line', async (orig) => ({ ...(await orig<object>()), startLive: () => void calls.order.push('live'), stopLive: () => undefined }));
vi.mock('@/features/pulse/start', async (orig) => ({ ...(await orig<object>()), startPulse: () => void calls.order.push('pulse'), stopPulse: () => undefined }));
vi.mock('@/features/push/start', async (orig) => ({ ...(await orig<object>()), startPush: () => void calls.order.push('push'), stopPush: () => undefined }));
vi.mock('@/features/team/lifecycle', async (orig) => ({ ...(await orig<object>()), startTeam: () => void calls.order.push('team'), stopTeam: () => undefined }));
vi.mock('@/features/library/sync', async (orig) => ({ ...(await orig<object>()), startLibrarySync: () => void calls.order.push('library'), stopLibrarySync: () => undefined }));
vi.mock('@/features/content/store', async (orig) => ({ ...(await orig<object>()), startContentRefresh: () => undefined, stopContentRefresh: () => undefined }));
vi.mock('@/features/cases/repo', async (orig) => ({ ...(await orig<object>()), purgeTrash: async () => undefined }));
vi.mock('./followTabs', () => ({ followOtherTabs: () => () => undefined }));

import { useSession } from '@/features/auth/session';
import { useDrive } from '@/features/drive/store';
import type { PassReport } from '@/features/drive/passReport';
import { CALM_START_MAX_MS, afterFirstDrivePass, stopCalmStart } from './calmStart';
import { loadUserState, resetUserState } from './userState';

const pass = (outcome: PassReport['outcome']): PassReport => ({ id: 1, outcome }) as unknown as PassReport;

beforeEach(() => {
  calls.order.length = 0;
  calls.healthAfter = undefined;
  calls.tinyAfter = undefined;
  useDrive.setState({ passes: [] });
});
afterEach(() => {
  vi.useRealTimers();
  stopCalmStart();
  useDrive.setState({ passes: [] });
  useSession.setState({ status: 'signedOut', user: null });
});

describe('afterFirstDrivePass', () => {
  it('resolves when the first Drive pass of the session has ended', async () => {
    let done = false;
    void afterFirstDrivePass().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    useDrive.setState({ passes: [pass('running')] });
    await Promise.resolve();
    expect(done).toBe(false); // a pass that is still running is not an ended one
    useDrive.setState({ passes: [pass('ok')] });
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it('resolves at once when a pass has already ended, and after 20 seconds at the latest when none does', async () => {
    useDrive.setState({ passes: [pass('offline')] });
    await expect(afterFirstDrivePass()).resolves.toBeUndefined();

    useDrive.setState({ passes: [] });
    vi.useFakeTimers();
    let done = false;
    void afterFirstDrivePass().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(CALM_START_MAX_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toBe(true);
    expect(CALM_START_MAX_MS).toBe(20_000);
  });
});

describe('the start of a signed-in session', () => {
  it('starts Drive first; picture health and the thumbnail filler are told to wait for the first Drive pass', async () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr', email: 'a@b.c' } } as never);
    loadUserState();
    expect(calls.order[0]).toBe('drive');
    expect(calls.order.indexOf('drive')).toBeLessThan(calls.order.indexOf('health'));
    expect(calls.order.indexOf('drive')).toBeLessThan(calls.order.indexOf('tiny'));
    expect(calls.order.indexOf('drive')).toBeLessThan(calls.order.indexOf('sync'));

    // The same gate is handed to both, and it opens when the first pass ends.
    expect(calls.healthAfter).toBeInstanceOf(Promise);
    expect(calls.tinyAfter).toBe(calls.healthAfter);
    let open = false;
    void calls.healthAfter!.then(() => (open = true));
    await Promise.resolve();
    expect(open).toBe(false);
    useDrive.setState({ passes: [pass('ok')] });
    await Promise.resolve();
    await Promise.resolve();
    expect(open).toBe(true);
    resetUserState();
  });
});
