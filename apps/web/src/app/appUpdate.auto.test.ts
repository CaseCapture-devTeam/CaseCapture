import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app; here it just hands us the callbacks.
interface RegisterOpts {
  onNeedRefresh?: () => void;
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
  AUTO_RECHECK_MS,
  AUTO_RELOAD_GAP_MS,
  AUTO_RELOAD_KEY,
  AWAY_PAUSE_MS,
  CHECK_THROTTLE_MS,
  FALLBACK_MS,
  PAUSE_WINDOW_MS,
  PLACE_KEY,
  PLACE_MAX_AGE_MS,
  POINTER_STALE_MS,
  TYPING_QUIET_MS,
  applyNowIfSafe,
  isCalmPage,
  isLinkPage,
  noteChunkTrouble,
  pageActions,
  rememberPlace,
  setCurrentPath,
  startAppUpdate,
  takeRememberedPlace,
  useAppUpdate,
} from './appUpdate';
import { useDrive } from '@/features/drive/store';
import { beginBusy, resetBusy } from './busy';
import { useEditor } from './stores';

class FakeWorker extends EventTarget {
  postMessage = vi.fn();
  constructor(public state: string = 'installed') {
    super();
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

let stop: (() => void) | undefined;
let reg: FakeRegistration;
let container: FakeContainer;
let reload: ReturnType<typeof vi.fn>;
let online = true;
let extras: HTMLElement[] = [];

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}
const settle = () => vi.advanceTimersByTimeAsync(0);
async function boot(controlled = true) {
  if (controlled) container.controller = reg.active;
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg as unknown as ServiceWorkerRegistration);
  await settle();
}
function newVersionWaiting() {
  const w = new FakeWorker('installed');
  reg.waiting = w;
  return w;
}
/** A version is waiting AND the app has been told so (what the browser's "update found" does). */
function versionReady() {
  const w = newVersionWaiting();
  h.opts!.onNeedRefresh!();
  return w;
}
function add<T extends HTMLElement>(el: T): T {
  document.body.appendChild(el);
  extras.push(el);
  return el;
}
const state = () => useAppUpdate.getState();
const goTo = (path: string) => window.history.pushState({}, '', path);
/** The app goes to the background for `ms`, then comes back. */
async function awayFor(ms: number) {
  setVisibility('hidden');
  await vi.advanceTimersByTimeAsync(ms);
  setVisibility('visible');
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
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  goTo('/cases/abc123def456/photos');
  h.opts = null;
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  window.sessionStorage.clear();
  useAppUpdate.setState({ ready: false, readySince: 0, behind: false, serverBuild: null, applying: false, problem: null, chunkTrouble: false });
  useDrive.setState({ status: 'idle' });
  useEditor.setState({ c: null, save: 'idle' });
  resetBusy();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  extras.forEach((e) => e.remove());
  extras = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
  window.sessionStorage.clear();
  goTo('/');
});

describe('silent update: when it goes in', () => {
  it('nothing happens while the dentist is working: a waiting version just waits (no bar, no switch)', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/cases/abc123def456/photos');
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(state().ready).toBe(true);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('the page goes to the background: it goes in at once, switched on once, one reload', async () => {
    const w = newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(state().applying).toBe(true);
    container.dispatchEvent(new Event('controllerchange'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a version that becomes ready while the page is already in the background goes in at once', async () => {
    await boot();
    setVisibility('hidden');
    const w = versionReady();
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('the app comes back after more than 2 minutes away: it goes in on return (when it did not manage while hidden)', async () => {
    await boot();
    setVisibility('hidden');
    const dlg = add(document.createElement('div'));
    dlg.setAttribute('role', 'dialog');
    const w = versionReady();
    await vi.advanceTimersByTimeAsync(AWAY_PAUSE_MS + 5000);
    expect(w.postMessage).not.toHaveBeenCalled();
    dlg.remove();
    setVisibility('visible');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('coming back after LESS than 2 minutes is not a pause', async () => {
    await boot();
    const w = versionReady();
    // keep the hidden moment unsafe so only the return could switch it
    document.dispatchEvent(new Event('keydown'));
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(2000);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
    expect(w.postMessage).not.toHaveBeenCalled();
  });

  it('exactly 2 minutes away is not enough; just over is', async () => {
    await boot();
    const dlg = add(document.createElement('div'));
    dlg.setAttribute('role', 'dialog');
    const w = versionReady();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(AWAY_PAUSE_MS);
    dlg.remove();
    setVisibility('visible');
    await settle();
    expect(w.postMessage).not.toHaveBeenCalled();
    setVisibility('hidden');
    const dlg2 = add(document.createElement('div'));
    dlg2.setAttribute('role', 'dialog');
    await vi.advanceTimersByTimeAsync(AWAY_PAUSE_MS + 1);
    dlg2.remove();
    setVisibility('visible');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['/', '/cases', '/cases/'])('opening %s (Home / the list of cases) is a natural pause', async (path) => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/cases/abc123def456/photos');
    expect(w.postMessage).not.toHaveBeenCalled();
    setCurrentPath(path);
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['/settings', '/subscription', '/cases/templates', '/cases/abc123def456/photos', '/how-it-works', '/team'])('opening %s is NOT a pause', async (path) => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath(path);
    await vi.advanceTimersByTimeAsync(PAUSE_WINDOW_MS + 5000);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('the calm pages and the link pages are told apart by their address', () => {
    for (const p of ['/', '/cases', '/cases/']) expect(isCalmPage(p), p).toBe(true);
    for (const p of ['/settings', '/cases/templates', '/cases/abc', '/admin']) expect(isCalmPage(p), p).toBe(false);
    for (const p of ['/j/abc', '/s/abc', '/p/abc', '/dr/amira', '/j', '/dr']) expect(isLinkPage(p), p).toBe(true);
    for (const p of ['/', '/cases', '/jobs', '/settings', '/privacy', '/patients', '/drive']) expect(isLinkPage(p), p).toBe(false);
  });

  it('opening Home while a version is not waiting does nothing at all', async () => {
    await boot();
    setCurrentPath('/cases');
    await vi.advanceTimersByTimeAsync(PAUSE_WINDOW_MS * 2);
    expect(reload).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ ready: false, applying: false });
  });

  it('a version that arrives within 10 seconds of opening Home goes in; one that arrives later waits for the next pause', async () => {
    await boot();
    setCurrentPath('/cases');
    const w = versionReady();
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);

    stop?.();
    stop = undefined;
    reg = new FakeRegistration();
    container.registration = reg;
    window.sessionStorage.clear();
    useAppUpdate.setState({ ready: false, readySince: 0, applying: false });
    await boot();
    setCurrentPath('/cases');
    await vi.advanceTimersByTimeAsync(PAUSE_WINDOW_MS + 1000);
    const late = versionReady();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
    expect(late.postMessage).not.toHaveBeenCalled();
  });

  it('a page without a controlling worker still ends in one reload (the browser never hands the page over: the timeout reloads)', async () => {
    const w = newVersionWaiting();
    await boot(false);
    setVisibility('hidden');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('no banner state exists any more: the store has no "Later" or "Updating…" notice', () => {
    expect(Object.keys(state()).sort()).toEqual(['applying', 'behind', 'chunkTrouble', 'problem', 'ready', 'readySince', 'serverBuild']);
  });
});

describe('silent update: the 24-hour fallback', () => {
  it('a version that waited a day goes in at the first safe moment, with no pause needed', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/cases/abc123def456/photos');
    await vi.advanceTimersByTimeAsync(FALLBACK_MS - 60_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6 * 60 * 1000); // the 5-minute tick notices it
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('...but only when it is safe: a dialog still holds it back even after a day', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/cases/abc123def456/photos');
    const dlg = add(document.createElement('div'));
    dlg.setAttribute('role', 'dialog');
    await vi.advanceTimersByTimeAsync(FALLBACK_MS + 10 * 60 * 1000);
    expect(w.postMessage).not.toHaveBeenCalled();
    dlg.remove();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 2);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('after a day, any page the dentist opens is a pause (the next Home visit surely is)', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/cases/abc123def456/photos');
    // pretend the version has waited a day without waiting a real day of timers
    useAppUpdate.setState({ readySince: Date.now() - FALLBACK_MS - 1 });
    setCurrentPath('/settings');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });
});

describe('silent update: never lose anything (each reason blocks, and the update goes in once it is gone)', () => {
  /** A version is waiting, the page is in the background (a natural pause), so only the block decides. */
  async function hiddenWithVersion() {
    const w = newVersionWaiting();
    await boot();
    return w;
  }
  const hide = async () => {
    setVisibility('hidden');
    await settle();
  };

  it('something was typed less than 5 seconds ago', async () => {
    const w = await hiddenWithVersion();
    document.dispatchEvent(new Event('keydown'));
    await hide();
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS - 1000);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000 + AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a paste (the "input" event) counts as typing too', async () => {
    const w = await hiddenWithVersion();
    document.dispatchEvent(new Event('input'));
    await hide();
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS + AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('typing is watched at document level with passive listeners (they never slow typing down)', async () => {
    const spy = vi.spyOn(document, 'addEventListener');
    await boot();
    for (const type of ['keydown', 'input', 'pointerdown', 'pointerup']) {
      const call = spy.mock.calls.find((c) => c[0] === type);
      expect(call, type).toBeTruthy();
      expect(call![2]).toMatchObject({ passive: true });
    }
  });

  it('a pointer is down (a drag in progress) until it is released', async () => {
    const w = await hiddenWithVersion();
    document.dispatchEvent(new Event('pointerdown'));
    await hide();
    await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS * 3);
    expect(w.postMessage).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a cancelled pointer (the system took the touch) releases it too', async () => {
    const w = await hiddenWithVersion();
    document.dispatchEvent(new Event('pointerdown'));
    await hide();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('pointercancel'));
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a pointer whose release was never seen stops blocking after a minute', async () => {
    const w = await hiddenWithVersion();
    document.dispatchEvent(new Event('pointerdown'));
    await hide();
    await vi.advanceTimersByTimeAsync(POINTER_STALE_MS - 1000);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000 + AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a long job is running (exporting, making a video, importing photos...), for as long as it runs', async () => {
    const w = await hiddenWithVersion();
    const end = beginBusy('export');
    await hide();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    end();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('making a video counts as a long job', async () => {
    const w = await hiddenWithVersion();
    const end = beginBusy('video');
    await hide();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    end();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('the open case has a change waiting to be saved (the editor is "saving")', async () => {
    const w = await hiddenWithVersion();
    useEditor.setState({ c: { id: 'x' } as never, save: 'saving' });
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    useEditor.setState({ save: 'saved' });
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a failed save is still unsaved work: it blocks too', async () => {
    const w = await hiddenWithVersion();
    useEditor.setState({ c: { id: 'x' } as never, save: 'error' });
    await hide();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.postMessage).not.toHaveBeenCalled();
  });

  it('no case open: an old "saving" flag does not hold it back', async () => {
    const w = await hiddenWithVersion();
    useEditor.setState({ c: null, save: 'saving' });
    await hide();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['dialog', 'alertdialog', 'menu', 'listbox'])('an open %s blocks it, and closing it lets it go in', async (role) => {
    const w = await hiddenWithVersion();
    const el = add(document.createElement('div'));
    el.setAttribute('role', role);
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    el.remove();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a focused field with typed text blocks it; an EMPTY field does not', async () => {
    const w = await hiddenWithVersion();
    const input = add(document.createElement('input'));
    input.focus();
    input.value = 'Mrs. Amira';
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    input.value = '';
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a note being written (textarea with text) blocks it', async () => {
    const w = await hiddenWithVersion();
    const ta = add(document.createElement('textarea'));
    ta.focus();
    ta.value = 'plan: crown';
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
  });

  it('the browser is offline (a switch needs nothing from the network, but the page that comes back does)', async () => {
    const w = await hiddenWithVersion();
    online = false;
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['backing_up', 'restoring'] as const)('a Google Drive %s blocks it, and it goes in when Drive is idle again', async (status) => {
    const w = await hiddenWithVersion();
    useDrive.setState({ status });
    await hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).not.toHaveBeenCalled();
    useDrive.setState({ status: 'idle' });
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it.each(['/j/inviteid#key=abc', '/s/shareid#k=abc', '/p/patientpage', '/dr/amira'])('the link page %s is never reloaded, in the background or by any pause', async (path) => {
    goTo(path);
    const w = await hiddenWithVersion();
    setCurrentPath(path.split('#')[0]!);
    await hide();
    await awayFor(AWAY_PAUSE_MS * 2);
    useAppUpdate.setState({ readySince: Date.now() - FALLBACK_MS - 1 });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    // moving on to a normal page lets it go in
    goTo('/cases');
    setCurrentPath('/cases');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('applyNowIfSafe (used by the "getting the latest version" screen) obeys the same rules', async () => {
    await boot();
    const dlg = add(document.createElement('div'));
    dlg.setAttribute('role', 'dialog');
    expect(applyNowIfSafe()).toBe(false);
    dlg.remove();
    expect(applyNowIfSafe()).toBe(true);
    await settle();
    expect(window.sessionStorage.getItem(PLACE_KEY)).toBeTruthy();
  });
});

describe('silent update: no reload loops', () => {
  it('a second ready within 60 s after an automatic reload does not reload again', async () => {
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - 10_000, pending: false }));
    const w = newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a reload that left the version still waiting right after load: never reloads by itself again, even after 60 s', async () => {
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - AUTO_RELOAD_GAP_MS - 5_000, pending: true }));
    const w = newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(state().ready).toBe(true);
  });

  it('after a reload that worked (nothing waiting), a later new version is taken again once 60 s have passed', async () => {
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - 10_000, pending: true }));
    await boot();
    expect(JSON.parse(window.sessionStorage.getItem(AUTO_RELOAD_KEY)!).pending).toBe(false);
    setVisibility('hidden');
    const w = versionReady();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
    expect(w.postMessage).not.toHaveBeenCalled(); // still inside the 60 s
    await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('records the reload in sessionStorage before switching, and never tries the same waiting version twice', async () => {
    const w = newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await settle();
    const rec = JSON.parse(window.sessionStorage.getItem(AUTO_RELOAD_KEY)!);
    expect(rec).toMatchObject({ pending: true });
    await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS * 3);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('a switch that fails shows nothing, and is tried again at a later pause (after the 60-second gap)', async () => {
    await boot();
    reg.update.mockRejectedValue(new Error('boom'));
    useAppUpdate.setState({ ready: true, readySince: Date.now() }); // ready, but nothing is actually waiting to switch on
    setVisibility('hidden');
    await settle();
    expect(state()).toMatchObject({ problem: 'failed', applying: false });
    expect(reload).not.toHaveBeenCalled();
    const calls = reg.update.mock.calls.length;
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5);
    expect(reg.update.mock.calls.length).toBe(calls); // inside the gap
    await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS);
    expect(reg.update.mock.calls.length).toBeGreaterThan(calls);
  });

  it('still works when sessionStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const w = newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await settle();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('is inert until the updater has started (nothing registered, e.g. plain dev)', async () => {
    useAppUpdate.setState({ ready: true, readySince: Date.now() });
    setCurrentPath('/cases');
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).not.toHaveBeenCalled();
    setCurrentPath(null);
  });
});

describe('silent update: put the dentist back where they were', () => {
  it('writes down the page (with its search and fragment) and the scroll just before switching', async () => {
    goTo('/cases/abc123def456/photos?tab=2#top');
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 });
    newVersionWaiting();
    await boot();
    setVisibility('hidden');
    await settle();
    const place = JSON.parse(window.sessionStorage.getItem(PLACE_KEY)!);
    expect(place).toMatchObject({ path: '/cases/abc123def456/photos?tab=2#top', y: 640 });
    Reflect.deleteProperty(window, 'scrollY');
  });

  it('takeRememberedPlace gives it back once, and removes it', () => {
    rememberPlace();
    const first = takeRememberedPlace();
    expect(first?.path).toBe('/cases/abc123def456/photos');
    expect(takeRememberedPlace()).toBeNull();
  });

  it('a place older than 2 minutes, a damaged one, or a foreign address is ignored', () => {
    window.sessionStorage.setItem(PLACE_KEY, JSON.stringify({ path: '/cases', y: 10, at: Date.now() - PLACE_MAX_AGE_MS - 1 }));
    expect(takeRememberedPlace()).toBeNull();
    window.sessionStorage.setItem(PLACE_KEY, '{nope');
    expect(takeRememberedPlace()).toBeNull();
    window.sessionStorage.setItem(PLACE_KEY, JSON.stringify({ path: 'https://evil.example/', y: 10, at: Date.now() }));
    expect(takeRememberedPlace()).toBeNull();
    window.sessionStorage.setItem(PLACE_KEY, JSON.stringify({ path: '/cases', y: -5, at: Date.now() }));
    expect(takeRememberedPlace()).toEqual({ path: '/cases', y: 0 });
  });

  it('rememberPlace never throws when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => rememberPlace()).not.toThrow();
  });
});

describe('silent update: an old page that lost a part of the app', () => {
  it('noteChunkTrouble marks the page old and looks for the new version at once, ignoring the throttle', async () => {
    await boot();
    reg.update.mockClear();
    noteChunkTrouble();
    await settle();
    expect(state()).toMatchObject({ chunkTrouble: true, ready: true });
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('a page in trouble is not made "not ready" by a check that finds nothing waiting', async () => {
    await boot();
    noteChunkTrouble();
    await settle();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(state().ready).toBe(true);
  });
});

describe('looking for a new version sooner', () => {
  it('arriving on any page checks the server, at most once every 30 seconds', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    setCurrentPath('/');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS - 5_000);
    setCurrentPath('/cases');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1); // too soon
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(6_000);
    setCurrentPath('/settings');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('an arrival right after the check on start does not ask again', async () => {
    await boot();
    expect(reg.update).toHaveBeenCalledTimes(1);
    setCurrentPath('/');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('a page restored from the phone cache (pageshow persisted) checks; a normal pageshow does not', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('stop() removes the pageshow listener', async () => {
    await boot();
    reg.update.mockClear();
    stop?.();
    stop = undefined;
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
  });
});
