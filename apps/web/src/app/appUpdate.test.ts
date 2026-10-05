import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app; here it just hands us the callbacks.
interface RegisterOpts {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onNeedReload?: () => void;
  onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
}
const h = vi.hoisted(() => ({ opts: null as null | RegisterOpts }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: RegisterOpts) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

import {
  BEHIND_CHECK_GAP_MS,
  CHECK_EVERY_MS,
  CHECK_GUARD_MS,
  CHECK_THROTTLE_MS,
  DOWNLOAD_TIMEOUT_MS,
  SNOOZE_MS,
  SWITCH_TIMEOUT_MS,
  canSnooze,
  noteServerBuild,
  pageActions,
  refreshApp,
  setCurrentPath,
  startAppUpdate,
  useAppUpdate,
} from './appUpdate';

class FakeWorker extends EventTarget {
  postMessage = vi.fn();
  constructor(public state: string = 'installed') {
    super();
  }
  setState(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}
class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  active: FakeWorker | null = new FakeWorker('activated');
  update = vi.fn().mockResolvedValue(undefined);
}
class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  registration: FakeRegistration | undefined;
  getRegistration = vi.fn(async () => this.registration);
}

let stop: () => void;
let reg: FakeRegistration;
let container: FakeContainer;
let reload: ReturnType<typeof vi.fn>;
let online = true;

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}
/** Start the updater as a page that is controlled by `reg.active` (the usual case) or not controlled at all. */
async function boot(controlled = true) {
  if (controlled) container.controller = reg.active;
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg as unknown as ServiceWorkerRegistration);
  await settle();
}
/** A new version finished downloading and waits. */
function newVersionWaiting() {
  const w = new FakeWorker('installed');
  reg.waiting = w;
  return w;
}
const state = () => useAppUpdate.getState();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  online = true;
  container = new FakeContainer();
  reg = new FakeRegistration();
  container.registration = reg;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  setVisibility('visible');
  h.opts = null;
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  useAppUpdate.setState({ ready: false, snoozedUntil: 0, behind: false, serverBuild: null, snoozedBehindFor: null, applying: false, problem: null });
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('app update: when the message shows', () => {
  it('registers with immediate:true, is quiet at first, and switches the helper reload off', async () => {
    await boot();
    expect(h.opts?.immediate).toBe(true);
    expect(typeof h.opts?.onNeedReload).toBe('function');
    expect(state()).toMatchObject({ ready: false, snoozedUntil: 0, applying: false, problem: null });
  });

  it('shows it when a version is really waiting', async () => {
    await boot();
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(state().ready).toBe(true);
  });

  it('does NOT show it when the browser reports a new version but nothing is waiting', async () => {
    await boot();
    h.opts!.onNeedRefresh!();
    expect(state().ready).toBe(false);
  });

  it('a version already waiting when the app starts shows it at once', async () => {
    newVersionWaiting();
    await boot();
    expect(state().ready).toBe(true);
  });

  it('hides it again when the waiting version is replaced by nothing (redundant)', async () => {
    await boot();
    reg.waiting = new FakeWorker('installed');
    h.opts!.onNeedRefresh!();
    expect(state().ready).toBe(true);
    reg.waiting = null;
    h.opts!.onNeedRefresh!();
    expect(state()).toMatchObject({ ready: false, snoozedUntil: 0 });
  });

  it('shows it when an update finishes downloading (updatefound -> installed)', async () => {
    await boot();
    const w = new FakeWorker('installing');
    reg.installing = w;
    reg.dispatchEvent(new Event('updatefound'));
    reg.installing = null;
    reg.waiting = w;
    w.setState('installed');
    expect(state().ready).toBe(true);
  });

  it('"Later" hides it for 10 minutes: a report of a waiting version inside that time does not bring it back', async () => {
    await boot();
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(state().snooze()).toBe(true);
    expect(state().snoozedUntil).toBe(Date.now() + SNOOZE_MS);
    h.opts!.onNeedRefresh!();
    expect(state().snoozedUntil).not.toBe(0);
    expect(state().ready).toBe(true);
  });

  it('after "Later" runs out, the message returns by itself (the timer)', async () => {
    await boot();
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    state().snooze();
    await vi.advanceTimersByTimeAsync(SNOOZE_MS - 1);
    expect(state().snoozedUntil).not.toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(state().snoozedUntil).toBe(0);
  });

  it('after "Later" runs out, a check that finds a waiting version shows it again too (a paused timer)', async () => {
    await boot();
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    state().snooze();
    // A phone that paused its timers: put the end time in the past by hand, then let the next check notice.
    useAppUpdate.setState({ snoozedUntil: Date.now() - 1 });
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(state().snoozedUntil).toBe(0);
  });

  it('when the waiting version goes away, an old "Later" does not hold back the next one', async () => {
    await boot();
    reg.waiting = new FakeWorker('installed');
    h.opts!.onNeedRefresh!();
    state().snooze();
    reg.waiting = null;
    h.opts!.onNeedRefresh!();
    expect(state()).toMatchObject({ ready: false, snoozedUntil: 0 });
  });

  it('a check that finds nothing new does not show the message', async () => {
    await boot();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(state().ready).toBe(false);
  });
});

describe('app update: Refresh', () => {
  it('with a waiting version: sends SKIP_WAITING to it and reloads once when the browser hands the page over', async () => {
    await boot();
    const w = newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(reload).not.toHaveBeenCalled();

    const done = refreshApp();
    await done;
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(state().applying).toBe(true);
    expect(reload).not.toHaveBeenCalled();

    container.dispatchEvent(new Event('controllerchange'));
    container.dispatchEvent(new Event('controllerchange'));
    await vi.advanceTimersByTimeAsync(SWITCH_TIMEOUT_MS * 2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a double tap sends one message and reloads once', async () => {
    await boot();
    const w = newVersionWaiting();
    const a = refreshApp();
    const b = refreshApp();
    await Promise.all([a, b]);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    container.dispatchEvent(new Event('controllerchange'));
    await vi.advanceTimersByTimeAsync(SWITCH_TIMEOUT_MS * 2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('with nothing waiting: checks the server, and when the version has downloaded switches it on and reloads', async () => {
    await boot();
    reg.update.mockClear();
    const next = new FakeWorker('installed');
    reg.update.mockImplementation(async () => {
      reg.waiting = next;
    });
    await refreshApp();
    expect(reg.update).toHaveBeenCalledTimes(1);
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('with nothing waiting and a download still running: waits for it, then switches it on', async () => {
    await boot();
    const next = new FakeWorker('installing');
    reg.update.mockImplementation(async () => {
      reg.installing = next;
    });
    const run = refreshApp();
    await settle();
    expect(next.postMessage).not.toHaveBeenCalled();
    reg.installing = null;
    reg.waiting = next;
    next.setState('installed');
    await run;
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('with nothing new anywhere: just reloads (the newest is what is already there)', async () => {
    await boot();
    await refreshApp();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('timeout fallback: if the browser never hands the page over, it reloads anyway after a few seconds', async () => {
    await boot();
    const w = newVersionWaiting();
    await refreshApp();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SWITCH_TIMEOUT_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a page opened without any worker (hard reload): the switched-on version is offered, and Refresh reloads straight onto it', async () => {
    await boot(false);
    const w = new FakeWorker('installing');
    reg.installing = w;
    reg.dispatchEvent(new Event('updatefound'));
    // With no page to wait for, the new version switches itself on and never "waits".
    reg.installing = null;
    const old = reg.active;
    reg.active = w;
    w.setState('activated');
    expect(old).not.toBe(w);
    expect(state().ready).toBe(true);
    reg.update.mockClear();
    await refreshApp();
    expect(reg.update).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offline with nothing downloaded: says so, does not reload, and can be tried again', async () => {
    await boot();
    online = false;
    useAppUpdate.setState({ ready: true });
    await refreshApp();
    expect(state()).toMatchObject({ applying: false, problem: 'offline' });
    expect(reg.update).toHaveBeenCalledTimes(1); // only the check on start
    expect(reload).not.toHaveBeenCalled();
    online = true;
    await refreshApp();
    expect(state().problem).toBeNull();
  });

  it('offline but the new version is already downloaded: still switches it on (no internet needed)', async () => {
    await boot();
    online = false;
    const w = newVersionWaiting();
    await refreshApp();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(state().problem).toBeNull();
  });

  it('a failing server check says "offline" or "failed" and never throws', async () => {
    await boot();
    reg.update.mockRejectedValueOnce(new Error('boom'));
    await expect(refreshApp()).resolves.toBeUndefined();
    expect(state()).toMatchObject({ applying: false, problem: 'failed' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('a download that never finishes ends with a message, not a frozen button', async () => {
    await boot();
    const next = new FakeWorker('installing');
    reg.update.mockImplementation(async () => {
      reg.installing = next;
    });
    const run = refreshApp();
    await vi.advanceTimersByTimeAsync(DOWNLOAD_TIMEOUT_MS + 1);
    await run;
    expect(state()).toMatchObject({ applying: false, problem: 'failed' });
  });

  it('a waiting version that has already gone redundant when Refresh is tapped just reloads', async () => {
    await boot();
    const w = newVersionWaiting();
    w.postMessage.mockImplementation(() => {
      throw new Error('InvalidStateError');
    });
    await refreshApp();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('app update: several windows', () => {
  it('another window switched the new version on: this page is old, so the message shows, and nothing reloads by itself', async () => {
    await boot();
    container.dispatchEvent(new Event('controllerchange'));
    expect(state().ready).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    await refreshApp();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('the helper reload-on-takeover is a no-op (it would reload every window at once)', async () => {
    await boot();
    h.opts!.onNeedReload!();
    expect(reload).not.toHaveBeenCalled();
  });

  it('the very first install claiming a page that had no worker is not an update', async () => {
    reg.active = null;
    await boot(false);
    container.dispatchEvent(new Event('controllerchange'));
    expect(state().ready).toBe(false);
  });
});

describe('app update: when it checks', () => {
  it('checks once on start', async () => {
    await boot();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('two focus events within 30 seconds make one check; after 30 seconds another', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(10 * 1000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('checks when the tab becomes visible, but not when it is hidden', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('checks when the network comes back, but not while offline', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    online = false;
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
    online = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('checks every 5 minutes while the app stays open', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(reg.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('a failing check never throws and the next one still runs', async () => {
    await boot();
    reg.update.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(reg.update).toHaveBeenCalledTimes(3);
  });

  it('stop() removes the listeners and the timer', async () => {
    await boot();
    reg.update.mockClear();
    stop();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    window.dispatchEvent(new Event('focus'));
    container.dispatchEvent(new Event('controllerchange'));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
    expect(state().ready).toBe(false);
  });

  it('does nothing where there are no service workers', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    const s = startAppUpdate();
    expect(h.opts).toBeNull();
    s();
  });
});

describe('app update: looking sooner and more often', () => {
  it('the numbers: 30 seconds between checks, every 5 minutes, a short burst guard, 10 minutes of Later', () => {
    expect(CHECK_THROTTLE_MS).toBe(30 * 1000);
    expect(CHECK_EVERY_MS).toBe(5 * 60 * 1000);
    expect(CHECK_GUARD_MS).toBe(5 * 1000);
    expect(BEHIND_CHECK_GAP_MS).toBe(20 * 1000);
    expect(SNOOZE_MS).toBe(10 * 60 * 1000);
  });

  it('a check that FAILED does not use up the throttle: the next event (after the short guard) checks again', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    reg.update.mockRejectedValueOnce(new Error('offline'));
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    // Inside the 5-second guard: still one (a burst of events does not fire parallel checks).
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    // After it: the failed check cost nothing, so this one goes out although 30 seconds have not passed.
    await vi.advanceTimersByTimeAsync(CHECK_GUARD_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('a check that worked does use the throttle', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    await settle();
    await vi.advanceTimersByTimeAsync(CHECK_GUARD_MS + 1000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('a burst of focus + visible + online makes one check', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('every route change checks (not only Home), at most once per 30 seconds', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    setCurrentPath('/cases');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(10 * 1000);
    setCurrentPath('/settings');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1); // too soon
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    setCurrentPath('/cases/abc123def456/photos');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('leaving every page (null) does not check', async () => {
    await boot();
    setCurrentPath('/cases');
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    setCurrentPath(null);
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
  });
});

describe('app update: the server says we are behind (noteServerBuild)', () => {
  it('in development (no build id, or "dev") it does nothing at all', async () => {
    await boot();
    reg.update.mockClear();
    noteServerBuild('b2');
    vi.stubEnv('VITE_BUILD_ID', 'dev');
    noteServerBuild('b2');
    await settle();
    expect(state().behind).toBe(false);
    expect(reg.update).not.toHaveBeenCalled();
  });

  it('an empty, missing or "dev" answer from the server is ignored', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    reg.update.mockClear();
    for (const v of [undefined, null, '', 'dev']) noteServerBuild(v);
    await settle();
    expect(state()).toMatchObject({ behind: false, serverBuild: null });
    expect(reg.update).not.toHaveBeenCalled();
  });

  it('the same build clears "behind"', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    noteServerBuild('b2');
    expect(state().behind).toBe(true);
    noteServerBuild('b1');
    expect(state()).toMatchObject({ behind: false, serverBuild: null });
  });

  it('a different build sets "behind" and checks at once, ignoring the 30-second throttle', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    expect(reg.update).toHaveBeenCalledTimes(1); // the check on start, a moment ago
    newVersionWaiting();
    reg.update.mockClear();
    noteServerBuild('b2');
    await settle();
    expect(state()).toMatchObject({ behind: true, serverBuild: 'b2' });
    expect(reg.update).toHaveBeenCalledTimes(1);
    expect(state().ready).toBe(true);
  });

  it('about the same build it checks once, then again only after 20 seconds (the poll calls every 20 s)', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    reg.update.mockClear();
    noteServerBuild('b2');
    noteServerBuild('b2');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(BEHIND_CHECK_GAP_MS - 1000);
    noteServerBuild('b2');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    noteServerBuild('b2');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('a build newer still is a new reason to check at once', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    reg.update.mockClear();
    noteServerBuild('b2');
    await settle();
    noteServerBuild('b3');
    await settle();
    expect(state().serverBuild).toBe('b3');
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('when the updater has not started it only remembers (no check, no error)', () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    expect(() => noteServerBuild('b2')).not.toThrow();
    expect(state().behind).toBe(true);
  });

  it('while behind, "Later" works once per build; the next build gets one again', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await boot();
    reg.waiting = new FakeWorker('installed');
    h.opts!.onNeedRefresh!();
    noteServerBuild('b2');
    expect(canSnooze(state())).toBe(true);
    expect(state().snooze()).toBe(true);
    await vi.advanceTimersByTimeAsync(SNOOZE_MS + 1);
    expect(state().snoozedUntil).toBe(0);
    expect(canSnooze(state())).toBe(false);
    expect(state().snooze()).toBe(false);
    expect(state().snoozedUntil).toBe(0);
    noteServerBuild('b3');
    expect(canSnooze(state())).toBe(true);
  });

  it('when not behind, "Later" can be used again and again', async () => {
    await boot();
    expect(state().snooze()).toBe(true);
    await vi.advanceTimersByTimeAsync(SNOOZE_MS + 1);
    expect(state().snooze()).toBe(true);
  });
});
