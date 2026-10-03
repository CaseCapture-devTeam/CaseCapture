import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app; here it just hands us the callbacks and an updateSW spy.
interface RegisterOpts {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
}
const h = vi.hoisted(() => ({ opts: null as null | RegisterOpts, updateSW: null as unknown as ReturnType<typeof import('vitest').vi.fn> }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: RegisterOpts) => {
    h.opts = opts;
    return h.updateSW;
  }),
}));

import { CHECK_EVERY_MS, CHECK_THROTTLE_MS, refreshApp, startAppUpdate, useAppUpdate } from './appUpdate';

let stop: () => void;
let registration: { update: ReturnType<typeof vi.fn>; waiting: unknown };

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}
async function boot() {
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', registration as unknown as ServiceWorkerRegistration);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  setVisibility('visible');
  h.opts = null;
  h.updateSW = vi.fn().mockResolvedValue(undefined);
  registration = { update: vi.fn().mockResolvedValue(undefined), waiting: null };
  useAppUpdate.setState({ ready: false, dismissed: false });
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('app update: store', () => {
  it('registers with immediate:true and is not ready at first', async () => {
    await boot();
    expect(h.opts?.immediate).toBe(true);
    expect(useAppUpdate.getState()).toMatchObject({ ready: false, dismissed: false });
  });

  it('becomes ready when the browser reports a waiting version', async () => {
    await boot();
    h.opts!.onNeedRefresh!();
    expect(useAppUpdate.getState().ready).toBe(true);
  });

  it('dismiss hides it, and the next need-refresh shows it again', async () => {
    await boot();
    h.opts!.onNeedRefresh!();
    useAppUpdate.getState().dismiss();
    expect(useAppUpdate.getState()).toMatchObject({ ready: true, dismissed: true });
    h.opts!.onNeedRefresh!();
    expect(useAppUpdate.getState()).toMatchObject({ ready: true, dismissed: false });
  });

  it('after dismiss, a later check that finds a waiting version shows it again', async () => {
    await boot();
    h.opts!.onNeedRefresh!();
    useAppUpdate.getState().dismiss();
    registration.waiting = {};
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(useAppUpdate.getState().dismissed).toBe(false);
  });

  it('a check that finds nothing new does not show the message', async () => {
    await boot();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(useAppUpdate.getState().ready).toBe(false);
  });

  it('refreshApp calls updateSW(true) (activate and reload) and nothing reloads before that', async () => {
    await boot();
    h.opts!.onNeedRefresh!();
    expect(h.updateSW).not.toHaveBeenCalled();
    refreshApp();
    expect(h.updateSW).toHaveBeenCalledWith(true);
  });
});

describe('app update: when it checks', () => {
  it('checks once on start', async () => {
    await boot();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('two focus events within 5 minutes make one check; after 5 minutes another', async () => {
    await boot();
    registration.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(60 * 1000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(registration.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it('checks when the tab becomes visible, but not when it is hidden', async () => {
    await boot();
    registration.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(registration.update).not.toHaveBeenCalled();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('checks when the network comes back, but not while offline', async () => {
    await boot();
    registration.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(registration.update).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('checks every 30 minutes while the app stays open', async () => {
    await boot();
    registration.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(registration.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it('a failing check never throws and the next one still runs', async () => {
    await boot();
    registration.update.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(registration.update).toHaveBeenCalledTimes(3);
  });

  it('stop() removes the listeners and the timer', async () => {
    await boot();
    registration.update.mockClear();
    stop();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(registration.update).not.toHaveBeenCalled();
  });

  it('does nothing where there are no service workers', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    const s = startAppUpdate();
    expect(h.opts).toBeNull();
    s();
  });
});
