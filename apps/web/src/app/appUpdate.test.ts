import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app; here it just hands us the callbacks.
interface RegisterOpts {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onNeedReload?: () => void;
  onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
}
const h = vi.hoisted(() => ({ opts: null as null | RegisterOpts, live: vi.fn() }));
// "Which build is live?" (/version.json) is answered by the test.
const reported = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/features/issues/reporting', () => ({ reportUpdateFailed: reported.update }));
vi.mock('./liveBuild', () => ({ fetchLiveBuild: h.live, OPEN_CHECK_MS: 1500, POLL_CHECK_MS: 6000 }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: RegisterOpts) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

import { onBeforeUpdate, resetBeforeUpdate } from './beforeUpdate';
import { beginBusy, resetBusy } from './busy';
import { INTERRUPTED_KEY } from './interruptedJobs';
import {
  BEHIND_CHECK_GAP_MS,
  BEHIND_RETRIES,
  CHECK_EVERY_MS,
  CHECK_GUARD_MS,
  CHECK_THROTTLE_MS,
  DOWNLOAD_TIMEOUT_MS,
  FORCE_GAP_MS,
  FORCE_KEY,
  FORCE_RETRY_GAP_MS,
  RELOAD_WATCHDOG_MS,
  SWITCH_TIMEOUT_MS,
  forceUpdate,
  isFramed,
  isSafeToAutoUpdate,
  noteChunkTrouble,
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
/** The page's own build id lives in index.html (the cc-build meta tag). */
function setBuildId(id: string | null) {
  document.querySelector('meta[name="cc-build"]')?.remove();
  if (id === null) return;
  const meta = document.createElement('meta');
  meta.name = 'cc-build';
  meta.content = id;
  document.head.appendChild(meta);
}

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
  h.live.mockReset().mockResolvedValue(null);
  window.sessionStorage.clear();
  resetBeforeUpdate();
  resetBusy();
  window.history.pushState({}, '', '/cases/abc123def456/photos');
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  useAppUpdate.setState({ ready: false, behind: false, serverBuild: null, applying: false, problem: null, chunkTrouble: false });
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setBuildId(null);
  Reflect.deleteProperty(window, '__ccLoaderStart');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('app update: when the message shows', () => {
  it('registers with immediate:true, is quiet at first, and switches the helper reload off', async () => {
    await boot();
    expect(h.opts?.immediate).toBe(true);
    expect(typeof h.opts?.onNeedReload).toBe('function');
    expect(state()).toMatchObject({ ready: false, applying: false, problem: null });
  });

  it('shows it when a version is really waiting', async () => {
    await boot();
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(state().ready).toBe(true);
  });

  it('the very first install (no other worker running yet) is not an update, even for the moment it is "waiting"', async () => {
    reg.active = null;
    await boot(false);
    newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(state().ready).toBe(false);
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
    expect(state()).toMatchObject({ ready: false });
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

  it('checks every 2 minutes while the app stays open and in front', async () => {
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
  it('the numbers: 30 seconds between checks, every 2 minutes, a short burst guard.', () => {
    expect(CHECK_THROTTLE_MS).toBe(30 * 1000);
    expect(CHECK_EVERY_MS).toBe(2 * 60 * 1000);
    expect(CHECK_GUARD_MS).toBe(5 * 1000);
    expect(BEHIND_CHECK_GAP_MS).toBe(20 * 1000);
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
    h.live.mockClear();
    noteServerBuild('b2');
    setBuildId('dev');
    noteServerBuild('b2');
    await settle();
    expect(state().behind).toBe(false);
    expect(h.live).not.toHaveBeenCalled();
  });

  it('an empty, missing or "dev" answer from the server is ignored', async () => {
    setBuildId('b1');
    await boot();
    h.live.mockClear();
    for (const v of [undefined, null, '', 'dev']) noteServerBuild(v);
    await settle();
    expect(state()).toMatchObject({ behind: false, serverBuild: null });
    expect(h.live).not.toHaveBeenCalled();
  });

  it('the same build clears "behind"', async () => {
    setBuildId('b1');
    await boot();
    noteServerBuild('b2');
    expect(state().behind).toBe(true);
    noteServerBuild('b1');
    expect(state()).toMatchObject({ behind: false, serverBuild: null });
  });

  it('when the updater has not started it only remembers (no check, no error)', () => {
    setBuildId('b1');
    expect(() => noteServerBuild('b2')).not.toThrow();
    expect(state().behind).toBe(true);
    expect(h.live).not.toHaveBeenCalled();
  });

  it('about the same build it confirms once, then again only after 20 seconds (the poll calls every 20 s)', async () => {
    setBuildId('b1');
    await boot();
    h.live.mockClear();
    h.live.mockResolvedValue('b1');
    noteServerBuild('b2');
    noteServerBuild('b2');
    await settle();
    expect(h.live).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(BEHIND_CHECK_GAP_MS - 1000);
    noteServerBuild('b2');
    await settle();
    expect(h.live).toHaveBeenCalledTimes(1);
  });
});

describe('forced update: a newer build is published while the app is open', () => {
  /** What `/version.json` answers from now on. */
  function liveIs(id: string | null) {
    h.live.mockResolvedValue(id);
  }
  async function bootOn(buildId = 'b1') {
    setBuildId(buildId);
    await boot();
    h.live.mockClear();
    reload.mockClear();
  }

  it('confirms with version.json, shows the "Updating" screen, puts everything away, switches the new version on and reloads at once', async () => {
    const order: string[] = [];
    (window as unknown as { __ccLoaderStart: () => boolean }).__ccLoaderStart = () => (order.push('screen'), true);
    onBeforeUpdate('test', () => void order.push('flush'));
    await bootOn();
    const w = newVersionWaiting();
    w.postMessage.mockImplementation(() => order.push('switch'));
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    expect(order).toEqual(['screen', 'flush', 'switch']);
    expect(state()).toMatchObject({ behind: true, serverBuild: 'b2', applying: true });
    // the browser hands the page over to the new version: the reload follows at once
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    // where the dentist was is written down for the page that comes back
    expect(window.sessionStorage.getItem('cc.updatePlace')).toContain('/cases/abc123def456/photos');
  });

  it('it does not wait for a calm moment: typing, a dialog, a running export and a held-down finger change nothing', async () => {
    await bootOn();
    newVersionWaiting();
    const input = document.createElement('input');
    input.value = 'half a sentence';
    document.body.append(input);
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    document.dispatchEvent(new Event('pointerdown'));
    beginBusy('export');
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    expect(state().applying).toBe(true);
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    input.remove();
    dialog.remove();
  });

  it('the typing field behind the screen is let go of before the save, so nothing more is typed in between', async () => {
    await bootOn();
    newVersionWaiting();
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    expect(document.activeElement).toBe(input);
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    expect(document.activeElement).not.toBe(input);
    input.remove();
  });

  it('a long video or export that is still running is written down, so the page that comes back can say so', async () => {
    await bootOn();
    newVersionWaiting();
    beginBusy('video');
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    const note = JSON.parse(window.sessionStorage.getItem(INTERRUPTED_KEY)!);
    expect(note.kinds).toEqual(['video']);
    expect(note.path).toBe('/cases/abc123def456/photos');
  });

  it('nothing is written down when no long job runs', async () => {
    await bootOn();
    newVersionWaiting();
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    expect(window.sessionStorage.getItem(INTERRUPTED_KEY)).toBeNull();
  });

  it('the save is waited for, but never longer than 3 seconds', async () => {
    onBeforeUpdate('slow', () => new Promise<void>(() => undefined));
    await bootOn();
    const w = newVersionWaiting();
    liveIs('b2');
    noteServerBuild('b2');
    await vi.advanceTimersByTimeAsync(2900);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a part that fails to save does not stop the update', async () => {
    onBeforeUpdate('broken', () => {
      throw new Error('disk full');
    });
    await bootOn();
    const w = newVersionWaiting();
    liveIs('b2');
    noteServerBuild('b2');
    await settle();
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('the Worker is announced before the new files are live: no update yet, it looks again every 20 seconds (9 times at most)', async () => {
    await bootOn();
    // (the page is in the background, so the 2-minute check does not add its own questions to the count)
    setVisibility('hidden');
    const w = newVersionWaiting();
    liveIs('b1');
    noteServerBuild('b2');
    await settle();
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(h.live).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= BEHIND_RETRIES; i++) {
      await vi.advanceTimersByTimeAsync(BEHIND_CHECK_GAP_MS);
      expect(h.live).toHaveBeenCalledTimes(1 + i);
    }
    await vi.advanceTimersByTimeAsync(BEHIND_CHECK_GAP_MS * 3);
    expect(h.live).toHaveBeenCalledTimes(1 + BEHIND_RETRIES);
    expect(w.postMessage).not.toHaveBeenCalled();
  });

  it('...and when the new files go live on a later look, the update goes in then', async () => {
    await bootOn();
    const w = newVersionWaiting();
    liveIs('b1');
    noteServerBuild('b2');
    await settle();
    liveIs('b2');
    await vi.advanceTimersByTimeAsync(BEHIND_CHECK_GAP_MS);
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('version.json cannot be read: the service worker is asked instead, and a version that downloaded is switched on', async () => {
    await bootOn();
    liveIs(null);
    reg.update.mockImplementationOnce(async () => {
      newVersionWaiting();
    });
    noteServerBuild('b2');
    await settle();
    expect(reg.update).toHaveBeenCalled();
    expect(reg.waiting!.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a check (focus, every 2 minutes...) that finds another build live forces the update too', async () => {
    await bootOn();
    const w = newVersionWaiting();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    liveIs('b2');
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a check that finds the same build live does nothing', async () => {
    await bootOn();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    liveIs('b1');
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(state().applying).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a version that finishes downloading while the app is open is switched on at once', async () => {
    setBuildId('b1');
    await boot();
    liveIs('b2');
    const w = newVersionWaiting();
    h.opts!.onNeedRefresh!();
    await settle();
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('...unless this page already IS the live build (it came from the network while the worker caught up)', async () => {
    setBuildId('b1');
    await boot();
    liveIs('b1');
    const w = newVersionWaiting();
    h.opts!.onNeedRefresh!();
    await settle();
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('another window switched the new version on: this page is old, so it reloads onto it at once', async () => {
    await boot();
    reload.mockClear();
    container.dispatchEvent(new Event('controllerchange'));
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a part of the app that is gone from the server (an old page after a deploy) forces the update', async () => {
    await boot();
    const w = newVersionWaiting();
    noteChunkTrouble();
    await settle();
    expect(state().chunkTrouble).toBe(true);
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });
});

describe('a page inside a frame (the link for another app in another company system)', () => {
  it('is never reloaded by an update, on any address and for any reason, even when the worker changes under it', async () => {
    vi.spyOn(pageActions, 'framed').mockReturnValue(true);
    expect(isFramed()).toBe(true);
    setBuildId('b1'); // (the address is an ordinary page of the app: only the frame decides)
    await boot();
    const w = newVersionWaiting();
    h.live.mockResolvedValue('b2');
    noteServerBuild('b2');
    h.opts!.onNeedRefresh!();
    noteChunkTrouble();
    await expect(forceUpdate('live', 'b2')).resolves.toBe('skipped');
    await expect(forceUpdate('open', 'b2')).resolves.toBe('skipped');
    await expect(forceUpdate('chunk')).resolves.toBe('skipped');
    container.dispatchEvent(new Event('controllerchange'));
    await vi.advanceTimersByTimeAsync(SWITCH_TIMEOUT_MS * 2);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById('cc-boot')).toBeNull();
    expect(window.sessionStorage.getItem(FORCE_KEY)).toBeNull();
  });

  it('never reloads by itself for the silent update or the picture repair either (it is never a safe moment)', () => {
    vi.spyOn(pageActions, 'framed').mockReturnValue(true);
    expect(isSafeToAutoUpdate()).toBe(false);
    expect(isSafeToAutoUpdate({ allowHidden: true })).toBe(false);
    vi.spyOn(pageActions, 'framed').mockReturnValue(false);
    expect(isSafeToAutoUpdate()).toBe(true);
  });

  it('a read of the top window that the browser refuses (a page of another site above) counts as a frame', () => {
    vi.spyOn(pageActions, 'framed').mockRestore();
    const real = Object.getOwnPropertyDescriptor(window, 'top');
    try {
      Object.defineProperty(window, 'top', {
        configurable: true,
        get: () => {
          throw new DOMException('cross-origin', 'SecurityError');
        },
      });
      expect(isFramed()).toBe(true);
    } finally {
      if (real) Object.defineProperty(window, 'top', real);
      else Reflect.deleteProperty(window, 'top');
    }
  });
});

describe('forced update: link pages and the loop guard', () => {
  it.each(['/s/AbCdEfGh', '/p/AbCdEfGhIjKlMnOp', '/j/inv123', '/e/abc', '/dr/maya'])('%s is never reloaded, however newer the build', async (path) => {
    window.history.pushState({}, '', path);
    setBuildId('b1');
    await boot();
    const w = newVersionWaiting();
    h.live.mockResolvedValue('b2');
    noteServerBuild('b2');
    h.opts!.onNeedRefresh!();
    noteChunkTrouble();
    await expect(forceUpdate('live', 'b2')).resolves.toBe('skipped');
    await settle();
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById('cc-boot')).toBeNull();
  });

  it('a page that comes back still older than the build does not try again for the same build (one forced reload per build per tab)', async () => {
    setBuildId('b1');
    await boot();
    const w = newVersionWaiting();
    h.live.mockResolvedValue('b2');
    noteServerBuild('b2');
    await settle();
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.sessionStorage.getItem(FORCE_KEY)!)).toMatchObject({ build: 'b2', pending: true });
    // the "new" page: same tab (sessionStorage stays), still the old files, the same live build
    stop();
    reload.mockClear();
    reg.waiting = null;
    await boot();
    h.live.mockResolvedValue('b2');
    await expect(forceUpdate('live', 'b2')).resolves.toBe('skipped');
    expect(reload).not.toHaveBeenCalled();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a build newer still gets its own try', async () => {
    setBuildId('b1');
    await boot();
    const w = newVersionWaiting();
    h.live.mockResolvedValue('b2');
    noteServerBuild('b2');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    stop();
    reg.waiting = null;
    await boot();
    const w2 = newVersionWaiting();
    h.live.mockResolvedValue('b3');
    void forceUpdate('live', 'b3');
    await settle();
    expect(w2.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a build we cannot name is tried once a minute at most', async () => {
    await boot();
    window.sessionStorage.setItem(FORCE_KEY, JSON.stringify({ build: 'unknown', at: Date.now(), pending: false }));
    await expect(forceUpdate('chunk')).resolves.toBe('skipped');
    await vi.advanceTimersByTimeAsync(FORCE_GAP_MS);
    const w = newVersionWaiting();
    void forceUpdate('chunk');
    await settle();
    expect(w.postMessage).toHaveBeenCalled();
  });

  it('a page that comes back with a version STILL waiting stops forcing on that page load', async () => {
    window.sessionStorage.setItem(FORCE_KEY, JSON.stringify({ build: 'b2', at: Date.now(), pending: true }));
    setBuildId('b1');
    const w = newVersionWaiting();
    container.controller = reg.active;
    stop = startAppUpdate();
    h.opts!.onRegisteredSW!('/sw.js', reg as unknown as ServiceWorkerRegistration);
    await settle();
    expect(w.postMessage).not.toHaveBeenCalled();
    await expect(forceUpdate('live', 'b3')).resolves.toBe('skipped');
  });

  it('a page that comes back on the new version clears the "pending" mark', async () => {
    window.sessionStorage.setItem(FORCE_KEY, JSON.stringify({ build: 'b2', at: Date.now(), pending: true }));
    setBuildId('b2');
    await boot();
    expect(JSON.parse(window.sessionStorage.getItem(FORCE_KEY)!).pending).toBe(false);
  });
});

describe('forced update: when it cannot be done', () => {
  it('offline with nothing downloaded: the screen goes away, the app carries on as it was, the problem is kept, and a later try goes through', async () => {
    const hidden = vi.fn();
    (window as unknown as { __ccLoaderStart: () => boolean }).__ccLoaderStart = () => {
      (window as unknown as { __ccLoader: { set: () => void; fail: () => void } }).__ccLoader = { set: () => undefined, fail: hidden };
      return true;
    };
    setBuildId('b1');
    await boot();
    online = false;
    reload.mockClear();
    const out = forceUpdate('live', 'b2');
    await settle();
    await expect(out).resolves.toBe('failed');
    expect(state()).toMatchObject({ problem: 'offline', applying: false });
    expect(reload).not.toHaveBeenCalled();
    expect(hidden).toHaveBeenCalled();
    expect(window.sessionStorage.getItem(FORCE_KEY)).toBeNull();
    // too soon: not tried again
    online = true;
    await expect(forceUpdate('live', 'b2')).resolves.toBe('failed');
    await vi.advanceTimersByTimeAsync(FORCE_RETRY_GAP_MS);
    const w = newVersionWaiting();
    void forceUpdate('live', 'b2');
    await settle();
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a forced update that failed or never finished is a problem report; having no internet is not', async () => {
    reported.update.mockClear();
    setBuildId('b1');
    await boot();
    online = false;
    const offline = forceUpdate('live', 'b2');
    await settle();
    await expect(offline).resolves.toBe('failed');
    expect(reported.update).not.toHaveBeenCalled();
    online = true;
    await vi.advanceTimersByTimeAsync(FORCE_RETRY_GAP_MS);
    newVersionWaiting();
    const out = forceUpdate('live', 'b2');
    await vi.advanceTimersByTimeAsync(RELOAD_WATCHDOG_MS + 1500);
    await expect(out).resolves.toBe('failed');
    expect(reported.update).toHaveBeenCalledTimes(1);
    expect(reported.update).toHaveBeenCalledWith({ online: true, waiting: expect.any(Boolean) });
  });

  it('a long job that was written down for the reload is taken back when the update did not happen', async () => {
    setBuildId('b1');
    await boot();
    beginBusy('export');
    online = false;
    const out = forceUpdate('live', 'b2');
    await settle();
    await expect(out).resolves.toBe('failed');
    expect(window.sessionStorage.getItem(INTERRUPTED_KEY)).toBeNull();
  });

  it('the new version was told to take over but the page is still here after 10 seconds: it counts as failed, the screen goes away', async () => {
    setBuildId('b1');
    await boot();
    newVersionWaiting();
    const out = forceUpdate('live', 'b2');
    let done = false;
    void out.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(RELOAD_WATCHDOG_MS - 1000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(out).resolves.toBe('failed');
    expect(state().applying).toBe(false);
  });

  it('two triggers at once make one update', async () => {
    setBuildId('b1');
    await boot();
    const w = newVersionWaiting();
    h.live.mockResolvedValue('b2');
    noteServerBuild('b2');
    void forceUpdate('live', 'b2');
    void forceUpdate('poll', 'b2');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });
});
